import * as crypto from 'crypto';
import * as path from 'path';
import * as vscode from 'vscode';
import {
  ActivityTracker,
  isIgnoredPath,
  ProjectScanner,
  RECENT_ACTIVITY_WINDOW_MS,
} from './scanner/projectScanner';
import { isPathInsideRoots } from './shared/pathSecurity';
import {
  ArchGraphPayload,
  ExtensionToWebviewMessage,
  WebviewToExtensionMessage,
} from './shared/types';

const VIEW_ID = 'liveArchLens.sidebarView';
const PANEL_VIEW_TYPE = 'liveArchLens.panelView';
const WATCHER_DEBOUNCE_MS = 400;

class ArchLensController implements vscode.Disposable {
  private readonly activityTracker = new ActivityTracker();
  private readonly scanner = new ProjectScanner(this.activityTracker);
  private readonly activeWebviews = new Set<vscode.Webview>();
  private readonly disposables: vscode.Disposable[] = [];

  private currentPanel: vscode.WebviewPanel | undefined;
  private latestGraph: ArchGraphPayload | undefined;
  private debounceTimer: NodeJS.Timeout | undefined;
  private pulseExpiryTimer: NodeJS.Timeout | undefined;
  private isScanning = false;
  private rescanQueued = false;

  constructor(private readonly extensionUri: vscode.Uri) {
    this.setupWatchers();
  }

  public registerWebview(webview: vscode.Webview): vscode.Disposable {
    webview.options = {
      enableScripts: true,
      localResourceRoots: [
        vscode.Uri.joinPath(this.extensionUri, 'dist', 'webview'),
      ],
    };

    webview.html = this.buildWebviewHtml(webview);
    this.activeWebviews.add(webview);

    const messageSub = webview.onDidReceiveMessage((msg: WebviewToExtensionMessage) => {
      void this.handleWebviewMessage(webview, msg);
    });

    return new vscode.Disposable(() => {
      this.activeWebviews.delete(webview);
      messageSub.dispose();
    });
  }

  public openEditorPanel(): void {
    if (this.currentPanel) {
      this.currentPanel.reveal(vscode.ViewColumn.Beside);
      return;
    }

    const panel = vscode.window.createWebviewPanel(
      PANEL_VIEW_TYPE,
      'Live Arch Lens',
      {
        viewColumn: vscode.ViewColumn.Beside,
        preserveFocus: false,
      },
      {
        enableScripts: true,
        retainContextWhenHidden: true,
        localResourceRoots: [
          vscode.Uri.joinPath(this.extensionUri, 'dist', 'webview'),
        ],
      }
    );

    panel.iconPath = vscode.Uri.joinPath(this.extensionUri, 'media', 'arch-lens-icon.svg');
    const webviewReg = this.registerWebview(panel.webview);

    panel.onDidDispose(() => {
      webviewReg.dispose();
      this.currentPanel = undefined;
    });

    this.currentPanel = panel;
  }

  public async triggerScan(): Promise<void> {
    if (this.isScanning) {
      this.rescanQueued = true;
      return;
    }

    const workspaceFolders = vscode.workspace.workspaceFolders;
    if (!workspaceFolders || workspaceFolders.length === 0) {
      const emptyPayload: ArchGraphPayload = {
        hasWorkspace: false,
        workspaceName: 'Sin Workspace Abierto',
        scannedAt: Date.now(),
        scanDurationMs: 0,
        totalFilesScanned: 0,
        nodes: [],
        edges: [],
      };
      this.latestGraph = emptyPayload;
      this.broadcast({ type: 'GRAPH_UPDATED', payload: emptyPayload });
      return;
    }

    this.isScanning = true;
    this.broadcast({ type: 'SCAN_STATUS', payload: { scanning: true } });

    let hadError = false;
    try {
      const roots = workspaceFolders.map((folder) => folder.uri.fsPath);
      const graph = await this.scanner.scanWorkspaces(roots);
      this.latestGraph = graph;
      this.broadcast({ type: 'GRAPH_UPDATED', payload: graph });
      this.schedulePulseExpiryIfNeeded(graph);
    } catch (error) {
      hadError = true;
      const message = error instanceof Error ? error.message : String(error);
      void vscode.window.showErrorMessage(`Live Arch Lens: Error escaneando workspace (${message})`);
    } finally {
      this.isScanning = false;
      const shouldRescan = this.rescanQueued && !hadError;
      this.rescanQueued = false;
      if (shouldRescan) {
        void this.triggerScan();
      } else {
        this.broadcast({ type: 'SCAN_STATUS', payload: { scanning: false } });
      }
    }
  }

  public scheduleDebouncedScan(): void {
    if (this.debounceTimer) {
      clearTimeout(this.debounceTimer);
    }
    this.debounceTimer = setTimeout(() => {
      this.debounceTimer = undefined;
      if (this.activeWebviews.size > 0) {
        void this.triggerScan();
      } else {
        // Invalidar caché para que al abrir el panel se escanee fresco
        this.latestGraph = undefined;
      }
    }, WATCHER_DEBOUNCE_MS);
  }

  private schedulePulseExpiryIfNeeded(graph: ArchGraphPayload): void {
    if (this.pulseExpiryTimer) {
      clearTimeout(this.pulseExpiryTimer);
      this.pulseExpiryTimer = undefined;
    }

    const recentNodes = graph.nodes.filter((n) => n.recentlyModified);
    if (recentNodes.length === 0) {
      return;
    }

    const now = Date.now();
    // Encontrar cuándo expira el próximo nodo modificado recientemente
    let nextExpiryMs = RECENT_ACTIVITY_WINDOW_MS + 500;
    for (const node of recentNodes) {
      const elapsed = now - node.lastModified;
      const remaining = Math.max(1_000, RECENT_ACTIVITY_WINDOW_MS - elapsed + 350);
      if (remaining < nextExpiryMs) {
        nextExpiryMs = remaining;
      }
    }

    this.pulseExpiryTimer = setTimeout(() => {
      this.pulseExpiryTimer = undefined;
      if (this.activeWebviews.size > 0) {
        void this.triggerScan();
      }
    }, nextExpiryMs);
  }

  private setupWatchers(): void {
    const watcher = vscode.workspace.createFileSystemWatcher('**/*');

    const onCreated = watcher.onDidCreate((uri) => {
      if (isIgnoredPath(uri.fsPath)) {
        return;
      }
      this.activityTracker.record(uri.fsPath, 'created');
      this.scheduleDebouncedScan();
    });

    const onChanged = watcher.onDidChange((uri) => {
      if (isIgnoredPath(uri.fsPath)) {
        return;
      }
      this.activityTracker.record(uri.fsPath, 'modified');
      this.scheduleDebouncedScan();
    });

    const onDeleted = watcher.onDidDelete((uri) => {
      if (isIgnoredPath(uri.fsPath)) {
        return;
      }
      this.activityTracker.remove(uri.fsPath);
      this.scheduleDebouncedScan();
    });

    const onSaved = vscode.workspace.onDidSaveTextDocument((doc) => {
      if (doc.uri.scheme !== 'file' || isIgnoredPath(doc.uri.fsPath)) {
        return;
      }
      this.activityTracker.record(doc.uri.fsPath, 'modified');
      this.scheduleDebouncedScan();
    });

    const onWorkspaceFolders = vscode.workspace.onDidChangeWorkspaceFolders(() => {
      this.scheduleDebouncedScan();
    });

    const onActiveEditor = vscode.window.onDidChangeActiveTextEditor((editor) => {
      const filePath =
        editor && editor.document.uri.scheme === 'file' ? editor.document.uri.fsPath : null;
      this.broadcast({
        type: 'ACTIVE_FILE_CHANGED',
        payload: { filePath },
      });
    });

    this.disposables.push(
      watcher,
      onCreated,
      onChanged,
      onDeleted,
      onSaved,
      onWorkspaceFolders,
      onActiveEditor
    );
  }

  private async handleWebviewMessage(
    webview: vscode.Webview,
    message: WebviewToExtensionMessage
  ): Promise<void> {
    if (!message || typeof message !== 'object' || typeof message.type !== 'string') {
      return;
    }

    switch (message.type) {
      case 'READY': {
        if (this.latestGraph) {
          void webview.postMessage({
            type: 'GRAPH_UPDATED',
            payload: this.latestGraph,
          } satisfies ExtensionToWebviewMessage);
        }
        await this.triggerScan();
        const activeEditor = vscode.window.activeTextEditor;
        if (activeEditor && activeEditor.document.uri.scheme === 'file') {
          void webview.postMessage({
            type: 'ACTIVE_FILE_CHANGED',
            payload: { filePath: activeEditor.document.uri.fsPath },
          } satisfies ExtensionToWebviewMessage);
        }
        break;
      }

      case 'REQUEST_RESCAN': {
        await this.triggerScan();
        break;
      }

      case 'OPEN_IN_PANEL': {
        this.openEditorPanel();
        break;
      }

      case 'OPEN_FILE': {
        const payload = (message as { payload?: { filePath?: unknown; lineNumber?: unknown } }).payload;
        if (
          !payload ||
          typeof payload.filePath !== 'string' ||
          payload.filePath.trim().length === 0 ||
          typeof payload.lineNumber !== 'number' ||
          !Number.isFinite(payload.lineNumber)
        ) {
          return;
        }
        await this.navigateToCode(payload.filePath, payload.lineNumber);
        break;
      }

      case 'EXPORT_DIAGRAM': {
        const payload = (
          message as {
            payload?: { format?: unknown; content?: unknown; suggestedName?: unknown };
          }
        ).payload;
        if (
          !payload ||
          (payload.format !== 'mermaid' &&
            payload.format !== 'svg' &&
            payload.format !== 'html') ||
          typeof payload.content !== 'string' ||
          payload.content.length === 0 ||
          payload.content.length > 4 * 1024 * 1024
        ) {
          return;
        }
        const safeName =
          typeof payload.suggestedName === 'string' && payload.suggestedName.trim().length > 0
            ? payload.suggestedName.replace(/[^A-Za-z0-9._-]/g, '-')
            : 'architecture';
        await this.exportDiagramToFile(payload.format, payload.content, safeName);
        break;
      }
    }
  }

  private async exportDiagramToFile(
    format: 'mermaid' | 'svg' | 'html',
    content: string,
    suggestedBaseName: string
  ): Promise<void> {
    const ext = format === 'mermaid' ? 'mmd' : format === 'html' ? 'html' : 'svg';
    const rootUri = vscode.workspace.workspaceFolders?.[0]?.uri;
    const defaultUri = rootUri
      ? vscode.Uri.joinPath(rootUri, `${suggestedBaseName}.${ext}`)
      : vscode.Uri.file(`${suggestedBaseName}.${ext}`);

    const filters: Record<string, string[]> =
      format === 'mermaid'
        ? { 'Mermaid Diagram': ['mmd', 'md'] }
        : format === 'html'
          ? { 'HTML Architecture Report': ['html'] }
          : { 'SVG Image': ['svg'] };

    const targetUri = await vscode.window.showSaveDialog({
      defaultUri,
      filters,
      saveLabel: 'Exportar diagrama',
    });

    if (!targetUri) {
      return;
    }

    try {
      await vscode.workspace.fs.writeFile(targetUri, Buffer.from(content, 'utf8'));
      void vscode.window.showInformationMessage(
        `Live Arch Lens: Diagrama exportado en ${path.basename(targetUri.fsPath)}`
      );
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      void vscode.window.showErrorMessage(`Live Arch Lens: Error al exportar (${msg})`);
    }
  }

  private isPathInsideWorkspace(targetPath: string): boolean {
    const folders = vscode.workspace.workspaceFolders;
    if (!folders || folders.length === 0) {
      return false;
    }
    return isPathInsideRoots(
      targetPath,
      folders.map((folder) => folder.uri.fsPath)
    );
  }

  private async navigateToCode(filePath: string, lineNumber: number): Promise<void> {
    if (!this.isPathInsideWorkspace(filePath)) {
      void vscode.window.showWarningMessage(
        'Live Arch Lens: Acceso denegado a ruta fuera del workspace actual.'
      );
      return;
    }

    try {
      const fileUri = vscode.Uri.file(path.resolve(filePath));
      const doc = await vscode.workspace.openTextDocument(fileUri);
      const safeLine = Math.max(0, Math.min(doc.lineCount - 1, (lineNumber || 1) - 1));
      const lineText = doc.lineAt(safeLine);
      const firstNonWhitespace = lineText.firstNonWhitespaceCharacterIndex;
      const targetPos = new vscode.Position(safeLine, firstNonWhitespace);
      const targetRange = new vscode.Range(targetPos, targetPos);

      // Si el panel de arquitectura está en Beside (columna 2), abrimos el código en ViewColumn.One
      const targetColumn =
        this.currentPanel?.viewColumn === vscode.ViewColumn.One
          ? vscode.ViewColumn.Beside
          : vscode.ViewColumn.One;

      const editor = await vscode.window.showTextDocument(doc, {
        viewColumn: targetColumn,
        selection: targetRange,
        preserveFocus: false,
      });

      editor.selection = new vscode.Selection(targetPos, targetPos);
      editor.revealRange(targetRange, vscode.TextEditorRevealType.InCenter);
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      void vscode.window.showWarningMessage(`No se pudo abrir ${filePath}: ${msg}`);
    }
  }

  private broadcast(message: ExtensionToWebviewMessage): void {
    for (const webview of this.activeWebviews) {
      void webview.postMessage(message);
    }
  }

  private buildWebviewHtml(webview: vscode.Webview): string {
    const scriptUri = webview.asWebviewUri(
      vscode.Uri.joinPath(this.extensionUri, 'dist', 'webview', 'webview.js')
    );
    const styleUri = webview.asWebviewUri(
      vscode.Uri.joinPath(this.extensionUri, 'dist', 'webview', 'webview.css')
    );

    const nonce = crypto.randomBytes(16).toString('base64');

    // CSP compatible con VS Code y Open VSX (Antigravity):
    // - script-src restringido estrictamente por nonce criptográfico
    // - style-src permite webview.cspSource + 'unsafe-inline' requerido por @xyflow/react para posicionar nodos vía transform inline
    const csp = [
      `default-src 'none'`,
      `img-src ${webview.cspSource} data:`,
      `font-src ${webview.cspSource}`,
      `style-src ${webview.cspSource} 'unsafe-inline'`,
      `script-src 'nonce-${nonce}'`,
    ].join('; ');

    return `<!DOCTYPE html>
<html lang="es">
<head>
  <meta charset="UTF-8" />
  <meta http-equiv="Content-Security-Policy" content="${csp}" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <link href="${styleUri}" rel="stylesheet" />
  <title>Live Arch Lens</title>
</head>
<body>
  <div id="root"></div>
  <script nonce="${nonce}" src="${scriptUri}"></script>
</body>
</html>`;
  }

  public dispose(): void {
    if (this.debounceTimer) {
      clearTimeout(this.debounceTimer);
    }
    if (this.pulseExpiryTimer) {
      clearTimeout(this.pulseExpiryTimer);
    }
    if (this.currentPanel) {
      this.currentPanel.dispose();
    }
    for (const d of this.disposables) {
      d.dispose();
    }
    this.activeWebviews.clear();
  }
}

class ArchLensSidebarProvider implements vscode.WebviewViewProvider {
  constructor(private readonly controller: ArchLensController) {}

  public resolveWebviewView(
    webviewView: vscode.WebviewView,
    _context: vscode.WebviewViewResolveContext,
    _token: vscode.CancellationToken
  ): void {
    const registration = this.controller.registerWebview(webviewView.webview);
    webviewView.onDidDispose(() => {
      registration.dispose();
    });
  }
}

export function activate(context: vscode.ExtensionContext): void {
  const controller = new ArchLensController(context.extensionUri);
  const sidebarProvider = new ArchLensSidebarProvider(controller);

  context.subscriptions.push(
    controller,
    vscode.window.registerWebviewViewProvider(VIEW_ID, sidebarProvider, {
      webviewOptions: {
        retainContextWhenHidden: true,
      },
    }),
    vscode.commands.registerCommand('liveArchLens.open', () => {
      controller.openEditorPanel();
    }),
    vscode.commands.registerCommand('liveArchLens.rescan', () => {
      void controller.triggerScan();
    })
  );
}

export function deactivate(): void {
  // Limpieza gestionada por context.subscriptions
}

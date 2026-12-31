import * as vscode from 'vscode';
import {
  ActivityTracker,
  ProjectScanner,
  RECENT_ACTIVITY_WINDOW_MS,
} from '../scanner/projectScanner';
import {
  ArchGraphPayload,
  ExtensionToWebviewMessage,
  WebviewToExtensionMessage,
} from '../shared/types';
import { CodeNavigator } from './codeNavigator';
import { buildWebviewHtml } from './webviewHtmlBuilder';
import { WorkspaceWatcher } from './workspaceWatcher';

const PANEL_VIEW_TYPE = 'liveArchLens.panelView';

/**
 * Facade del Extension Host que coordina Webviews activos (Activity Bar + Editor Tab),
 * el escáner incremental, el observador del workspace y el navegador de código.
 */
export class ArchLensController implements vscode.Disposable {
  private readonly activityTracker = new ActivityTracker();
  private readonly scanner = new ProjectScanner(this.activityTracker);
  private readonly navigator = new CodeNavigator();
  private readonly watcher: WorkspaceWatcher;
  private readonly activeWebviews = new Set<vscode.Webview>();

  private currentPanel: vscode.WebviewPanel | undefined;
  private latestGraph: ArchGraphPayload | undefined;
  private pulseExpiryTimer: NodeJS.Timeout | undefined;
  private isScanning = false;
  private rescanQueued = false;

  constructor(private readonly extensionUri: vscode.Uri) {
    this.watcher = new WorkspaceWatcher(this.activityTracker, {
      onDebouncedChange: () => {
        if (this.activeWebviews.size > 0) {
          void this.triggerScan();
        } else {
          this.latestGraph = undefined;
        }
      },
      onActiveFileChanged: (filePath) => {
        this.broadcast({
          type: 'ACTIVE_FILE_CHANGED',
          payload: { filePath },
        });
      },
    });
  }

  public registerWebview(webview: vscode.Webview): vscode.Disposable {
    webview.options = {
      enableScripts: true,
      localResourceRoots: [vscode.Uri.joinPath(this.extensionUri, 'dist', 'webview')],
    };

    webview.html = buildWebviewHtml(webview, this.extensionUri);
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
        localResourceRoots: [vscode.Uri.joinPath(this.extensionUri, 'dist', 'webview')],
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
        await this.navigator.navigateToCode(
          payload.filePath,
          payload.lineNumber,
          this.currentPanel?.viewColumn
        );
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
        await this.navigator.exportDiagramToFile(payload.format, payload.content, safeName);
        break;
      }
    }
  }

  private broadcast(message: ExtensionToWebviewMessage): void {
    for (const webview of this.activeWebviews) {
      void webview.postMessage(message);
    }
  }

  public dispose(): void {
    if (this.pulseExpiryTimer) {
      clearTimeout(this.pulseExpiryTimer);
    }
    if (this.currentPanel) {
      this.currentPanel.dispose();
    }
    this.watcher.dispose();
    this.activeWebviews.clear();
  }
}

import * as path from 'path';
import * as vscode from 'vscode';
import { isPathInsideRoots } from '../shared/pathSecurity';

/**
 * Gestiona la navegación segura hacia archivos del workspace (con protección anti-Path Traversal)
 * y la exportación nativa de diagramas (Mermaid, SVG y Reporte HTML) mediante `showSaveDialog`.
 */
export class CodeNavigator {
  public async navigateToCode(
    filePath: string,
    lineNumber: number,
    panelViewColumn?: vscode.ViewColumn
  ): Promise<void> {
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

      const targetColumn =
        panelViewColumn === vscode.ViewColumn.One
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

  public async exportDiagramToFile(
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
}

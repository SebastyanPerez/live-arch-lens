import * as vscode from 'vscode';
import { ArchLensController } from './host/archLensController';

const VIEW_ID = 'liveArchLens.sidebarView';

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

import * as vscode from 'vscode';
import { ActivityTracker, isIgnoredPath } from '../scanner/projectScanner';

const WATCHER_DEBOUNCE_MS = 400;

export interface WorkspaceWatcherCallbacks {
  onDebouncedChange: () => void;
  onActiveFileChanged: (filePath: string | null) => void;
}

/**
 * Encapsula la observación del sistema de archivos, guardados, cambios de carpetas raíz
 * y cambios de pestaña activa del editor, aplicando debounce de 400ms.
 */
export class WorkspaceWatcher implements vscode.Disposable {
  private readonly disposables: vscode.Disposable[] = [];
  private debounceTimer: NodeJS.Timeout | undefined;

  constructor(
    private readonly activityTracker: ActivityTracker,
    private readonly callbacks: WorkspaceWatcherCallbacks
  ) {
    this.setup();
  }

  private setup(): void {
    const watcher = vscode.workspace.createFileSystemWatcher('**/*');

    const onCreated = watcher.onDidCreate((uri) => {
      if (isIgnoredPath(uri.fsPath)) {
        return;
      }
      this.activityTracker.record(uri.fsPath, 'created');
      this.scheduleDebouncedChange();
    });

    const onChanged = watcher.onDidChange((uri) => {
      if (isIgnoredPath(uri.fsPath)) {
        return;
      }
      this.activityTracker.record(uri.fsPath, 'modified');
      this.scheduleDebouncedChange();
    });

    const onDeleted = watcher.onDidDelete((uri) => {
      if (isIgnoredPath(uri.fsPath)) {
        return;
      }
      this.activityTracker.remove(uri.fsPath);
      this.scheduleDebouncedChange();
    });

    const onSaved = vscode.workspace.onDidSaveTextDocument((doc) => {
      if (doc.uri.scheme !== 'file' || isIgnoredPath(doc.uri.fsPath)) {
        return;
      }
      this.activityTracker.record(doc.uri.fsPath, 'modified');
      this.scheduleDebouncedChange();
    });

    const onWorkspaceFolders = vscode.workspace.onDidChangeWorkspaceFolders(() => {
      this.scheduleDebouncedChange();
    });

    const onActiveEditor = vscode.window.onDidChangeActiveTextEditor((editor) => {
      const filePath =
        editor && editor.document.uri.scheme === 'file' ? editor.document.uri.fsPath : null;
      this.callbacks.onActiveFileChanged(filePath);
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

  private scheduleDebouncedChange(): void {
    if (this.debounceTimer) {
      clearTimeout(this.debounceTimer);
    }
    this.debounceTimer = setTimeout(() => {
      this.debounceTimer = undefined;
      this.callbacks.onDebouncedChange();
    }, WATCHER_DEBOUNCE_MS);
  }

  public dispose(): void {
    if (this.debounceTimer) {
      clearTimeout(this.debounceTimer);
      this.debounceTimer = undefined;
    }
    for (const d of this.disposables) {
      d.dispose();
    }
  }
}

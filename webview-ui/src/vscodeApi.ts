import { WebviewToExtensionMessage } from '../../src/shared/types';

interface VsCodeWebviewApi<TState = unknown> {
  postMessage(message: WebviewToExtensionMessage): void;
  getState(): TState | undefined;
  setState(newState: TState): TState;
}

declare function acquireVsCodeApi<TState = unknown>(): VsCodeWebviewApi<TState>;

class VsCodeBridge {
  private readonly api: VsCodeWebviewApi | undefined;

  constructor() {
    if (typeof acquireVsCodeApi === 'function') {
      this.api = acquireVsCodeApi();
    }
  }

  public postMessage(message: WebviewToExtensionMessage): void {
    if (this.api) {
      this.api.postMessage(message);
    } else {
      console.debug('[Webview -> Extension]', message);
    }
  }
}

export const vscodeBridge = new VsCodeBridge();

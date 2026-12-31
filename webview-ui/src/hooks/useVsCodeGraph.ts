import { useCallback, useEffect, useRef, useState } from 'react';
import { ArchGraphPayload, ExtensionToWebviewMessage } from '../../../src/shared/types';
import { vscodeBridge } from '../vscodeApi';

export function useVsCodeGraph(onFirstLargeGraph?: () => void) {
  const [graph, setGraph] = useState<ArchGraphPayload | null>(null);
  const [isScanning, setIsScanning] = useState<boolean>(true);
  const [activeFilePath, setActiveFilePath] = useState<string | null>(null);
  const hasAutoPickedMode = useRef<boolean>(false);
  const onFirstLargeGraphRef = useRef(onFirstLargeGraph);
  onFirstLargeGraphRef.current = onFirstLargeGraph;

  useEffect(() => {
    const handleMessage = (event: MessageEvent<ExtensionToWebviewMessage>) => {
      const msg = event.data;
      if (!msg || typeof msg !== 'object') {
        return;
      }
      if (msg.type === 'GRAPH_UPDATED') {
        setGraph(msg.payload);
        setIsScanning(false);
        if (!hasAutoPickedMode.current && msg.payload.nodes.length > 0) {
          hasAutoPickedMode.current = true;
          const uniqueMods = new Set(msg.payload.nodes.map((n) => n.moduleName));
          if (msg.payload.nodes.length >= 25 && uniqueMods.size >= 2) {
            onFirstLargeGraphRef.current?.();
          }
        }
      } else if (msg.type === 'SCAN_STATUS') {
        setIsScanning(msg.payload.scanning);
      } else if (msg.type === 'ACTIVE_FILE_CHANGED') {
        setActiveFilePath(msg.payload.filePath);
      }
    };

    window.addEventListener('message', handleMessage);
    vscodeBridge.postMessage({ type: 'READY' });

    return () => {
      window.removeEventListener('message', handleMessage);
    };
  }, []);

  const requestRescan = useCallback(() => {
    setIsScanning(true);
    vscodeBridge.postMessage({ type: 'REQUEST_RESCAN' });
  }, []);

  const openFile = useCallback((filePath: string, lineNumber: number) => {
    vscodeBridge.postMessage({
      type: 'OPEN_FILE',
      payload: { filePath, lineNumber },
    });
  }, []);

  const openInPanel = useCallback(() => {
    vscodeBridge.postMessage({ type: 'OPEN_IN_PANEL' });
  }, []);

  return {
    graph,
    isScanning,
    activeFilePath,
    requestRescan,
    openFile,
    openInPanel,
  };
}

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Background,
  BackgroundVariant,
  Controls,
  Edge,
  MiniMap,
  Node,
  NodeTypes,
  ReactFlow,
  ReactFlowProvider,
  useEdgesState,
  useNodesState,
  useReactFlow,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import {
  ArchGraphPayload,
  ArchLayer,
  ArchNodeData,
  ExtensionToWebviewMessage,
  LayerFilterPreset,
} from '../../src/shared/types';
import { ArchNode, LAYER_META } from './components/ArchNode';
import { buildLayoutedElements, computeConnectedChain } from './layout/dagreLayout';
import { vscodeBridge } from './vscodeApi';

const ALL_LAYERS: ArchLayer[] = ['FRONTEND', 'ENDPOINT', 'SERVICE', 'MODEL'];

const nodeTypes: NodeTypes = {
  archNode: ArchNode,
};

function ArchFlowCanvas() {
  const [graph, setGraph] = useState<ArchGraphPayload | null>(null);
  const [isScanning, setIsScanning] = useState<boolean>(true);
  const [preset, setPreset] = useState<LayerFilterPreset>('ALL');
  const [enabledLayers, setEnabledLayers] = useState<Set<ArchLayer>>(() => new Set(ALL_LAYERS));
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [lockedFocusId, setLockedFocusId] = useState<string | null>(null);
  const [hoveredNodeId, setHoveredNodeId] = useState<string | null>(null);

  const [nodes, setNodes, onNodesChange] = useNodesState<Node<ArchNodeData>>([]);
  const [edges, setEdges, onEdgesChange] = useEdgesState<Edge>([]);
  const { fitView } = useReactFlow();

  // Escuchar mensajes entrantes desde el Extension Host
  useEffect(() => {
    const handleMessage = (event: MessageEvent<ExtensionToWebviewMessage>) => {
      const msg = event.data;
      if (!msg || typeof msg !== 'object') {
        return;
      }
      if (msg.type === 'GRAPH_UPDATED') {
        setGraph(msg.payload);
        setIsScanning(false);
      } else if (msg.type === 'SCAN_STATUS') {
        setIsScanning(msg.payload.scanning);
      }
    };

    window.addEventListener('message', handleMessage);
    vscodeBridge.postMessage({ type: 'READY' });

    return () => {
      window.removeEventListener('message', handleMessage);
    };
  }, []);

  // Permitir salir del modo Focus con tecla Escape
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setLockedFocusId(null);
        setHoveredNodeId(null);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  // Aplicar filtros rápidos por capa
  const applyPreset = useCallback((nextPreset: LayerFilterPreset) => {
    setPreset(nextPreset);
    if (nextPreset === 'ALL') {
      setEnabledLayers(new Set(ALL_LAYERS));
    } else if (nextPreset === 'FRONTEND_API') {
      setEnabledLayers(new Set<ArchLayer>(['FRONTEND', 'ENDPOINT']));
    } else if (nextPreset === 'BACKEND_ONLY') {
      setEnabledLayers(new Set<ArchLayer>(['ENDPOINT', 'SERVICE', 'MODEL']));
    }
  }, []);

  const toggleSingleLayer = useCallback((layer: ArchLayer) => {
    setEnabledLayers((prev) => {
      const next = new Set(prev);
      if (next.has(layer)) {
        if (next.size === 1) {
          return prev;
        }
        next.delete(layer);
      } else {
        next.add(layer);
      }
      setPreset(next.size === ALL_LAYERS.length ? 'ALL' : preset);
      return next;
    });
  }, [preset]);

  // Filtrar nodos por capa + buscador semántico
  const filteredGraph = useMemo(() => {
    if (!graph) {
      return { nodes: [], edges: [] };
    }
    const q = searchQuery.trim().toLowerCase();

    const visibleNodes = graph.nodes.filter((node) => {
      const isHttpBridgeService =
        preset === 'FRONTEND_API' &&
        node.layer === 'SERVICE' &&
        Boolean(node.httpCalls && node.httpCalls.length > 0);
      if (!enabledLayers.has(node.layer) && !isHttpBridgeService) {
        return false;
      }
      if (!q) {
        return true;
      }
      const inLabel = node.label.toLowerCase().includes(q);
      const inPath = node.relativePath.toLowerCase().includes(q);
      const inSummary = node.summary?.toLowerCase().includes(q) ?? false;
      const inSymbols = node.symbols?.some((s) => s.toLowerCase().includes(q)) ?? false;
      const inRoutes = node.routes?.some((r) => r.rawPath.toLowerCase().includes(q)) ?? false;
      return inLabel || inPath || inSummary || inSymbols || inRoutes;
    });

    const visibleIds = new Set(visibleNodes.map((n) => n.id));
    const visibleEdges = graph.edges.filter(
      (e) => visibleIds.has(e.source) && visibleIds.has(e.target)
    );

    return { nodes: visibleNodes, edges: visibleEdges };
  }, [graph, enabledLayers, searchQuery]);

  // Limpiar foco si el nodo fijado dejó de existir tras filtrar o re-escanear
  useEffect(() => {
    if (lockedFocusId && !filteredGraph.nodes.some((n) => n.id === lockedFocusId)) {
      setLockedFocusId(null);
    }
  }, [filteredGraph.nodes, lockedFocusId]);

  // Recalcular layout Dagre cada vez que cambia el subgrafo filtrado
  useEffect(() => {
    const layouted = buildLayoutedElements(filteredGraph.nodes, filteredGraph.edges);
    setNodes(layouted.nodes);
    setEdges(layouted.edges);

    if (layouted.nodes.length > 0) {
      const timer = window.setTimeout(() => {
        void fitView({ padding: 0.18, duration: 240, maxZoom: 1.15 });
      }, 40);
      return () => window.clearTimeout(timer);
    }
    return undefined;
  }, [filteredGraph, setNodes, setEdges, fitView]);

  const activeFocusId = lockedFocusId ?? hoveredNodeId;

  const focusedChain = useMemo(() => {
    if (!activeFocusId) {
      return null;
    }
    return computeConnectedChain(activeFocusId, filteredGraph.edges);
  }, [activeFocusId, filteredGraph.edges]);

  const displayNodes = useMemo(() => {
    if (!focusedChain || !activeFocusId) {
      return nodes;
    }
    return nodes.map((node) => {
      const isRoot = node.id === activeFocusId;
      const inChain = focusedChain.nodeIds.has(node.id);
      return {
        ...node,
        className: isRoot ? 'is-focused-root' : inChain ? 'is-focused-chain' : 'is-dimmed',
      };
    });
  }, [nodes, focusedChain, activeFocusId]);

  const displayEdges = useMemo(() => {
    if (!focusedChain) {
      return edges;
    }
    return edges.map((edge) => {
      const inChain = focusedChain.edgeIds.has(edge.id);
      const edgeMeta = edge.data as { rawLabel?: string } | undefined;
      return {
        ...edge,
        animated: inChain,
        label: inChain ? edgeMeta?.rawLabel : undefined,
        style: {
          ...edge.style,
          strokeWidth: inChain ? 2.4 : 1.1,
          opacity: inChain ? 1 : 0.04,
        },
        zIndex: inChain ? 20 : 0,
      };
    });
  }, [edges, focusedChain]);

  const lockedFocusNode = useMemo(
    () => (lockedFocusId ? filteredGraph.nodes.find((n) => n.id === lockedFocusId) ?? null : null),
    [lockedFocusId, filteredGraph.nodes]
  );

  const handleNodeClick = useCallback((_event: React.MouseEvent, node: Node<ArchNodeData>) => {
    setLockedFocusId(node.id);
    vscodeBridge.postMessage({
      type: 'OPEN_FILE',
      payload: {
        filePath: node.data.filePath,
        lineNumber: node.data.lineNumber,
      },
    });
  }, []);

  const handleNodeMouseEnter = useCallback((_event: React.MouseEvent, node: Node<ArchNodeData>) => {
    setHoveredNodeId(node.id);
  }, []);

  const handleNodeMouseLeave = useCallback((_event: React.MouseEvent, node: Node<ArchNodeData>) => {
    setHoveredNodeId((prev) => (prev === node.id ? null : prev));
  }, []);

  const handlePaneClick = useCallback(() => {
    setLockedFocusId(null);
  }, []);

  const handleRescan = useCallback(() => {
    setIsScanning(true);
    vscodeBridge.postMessage({ type: 'REQUEST_RESCAN' });
  }, []);

  const handleOpenInPanel = useCallback(() => {
    vscodeBridge.postMessage({ type: 'OPEN_IN_PANEL' });
  }, []);

  const handleResetFilters = useCallback(() => {
    setSearchQuery('');
    applyPreset('ALL');
  }, [applyPreset]);

  const layerCounts = useMemo(() => {
    const counts: Record<ArchLayer, number> = {
      FRONTEND: 0,
      ENDPOINT: 0,
      SERVICE: 0,
      MODEL: 0,
    };
    if (graph) {
      for (const n of graph.nodes) {
        counts[n.layer]++;
      }
    }
    return counts;
  }, [graph]);

  const recentActivityCount = useMemo(
    () => (graph ? graph.nodes.filter((n) => n.recentlyModified).length : 0),
    [graph]
  );

  return (
    <div className="arch-shell">
      <header className="arch-toolbar">
        <div className="toolbar-top">
          <div className="brand-group">
            <div className="brand-mark" aria-hidden="true">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none">
                <rect x="2.5" y="4" width="5" height="5" rx="1.2" stroke="currentColor" strokeWidth="2" />
                <rect x="2.5" y="15" width="5" height="5" rx="1.2" stroke="currentColor" strokeWidth="2" />
                <rect x="10" y="9.5" width="5" height="5" rx="1.2" stroke="currentColor" strokeWidth="2" />
                <circle cx="19.5" cy="12" r="2.5" stroke="currentColor" strokeWidth="2" />
                <path d="M7.5 6.5H10V11M7.5 17.5H10V13M15 12H17" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
              </svg>
            </div>
            <div className="brand-copy">
              <div className="brand-title-row">
                <h1 className="brand-title">Live Arch Lens</h1>
                {graph && <span className="workspace-pill">{graph.workspaceName}</span>}
              </div>
              <div className="brand-stats">
                {graph ? (
                  <>
                    <span>{filteredGraph.nodes.length} nodos</span>
                    <span className="stat-sep">·</span>
                    <span>{filteredGraph.edges.length} flujos</span>
                    <span className="stat-sep">·</span>
                    <span>{graph.scanDurationMs}ms</span>
                  </>
                ) : (
                  <span>Escaneando arquitectura...</span>
                )}
              </div>
            </div>
          </div>

          <div className="toolbar-actions">
            {lockedFocusNode && focusedChain && (
              <div className="focus-pill" title="Haz clic en el fondo o presiona Esc para salir del modo Focus">
                <span className="focus-pill-label">
                  Foco: <strong>{lockedFocusNode.label}</strong> ({focusedChain.nodeIds.size})
                </span>
                <button
                  type="button"
                  className="focus-pill-clear"
                  onClick={() => setLockedFocusId(null)}
                  aria-label="Salir del modo Focus"
                >
                  ×
                </button>
              </div>
            )}

            {recentActivityCount > 0 && (
              <div className="agent-pulse-indicator" title="Archivos creados o editados en los últimos 30 segundos">
                <span className="pulse-dot" />
                <span>{recentActivityCount} activo{recentActivityCount > 1 ? 's' : ''} (30s)</span>
              </div>
            )}

            <button
              type="button"
              className="action-btn"
              onClick={handleRescan}
              disabled={isScanning}
              title="Re-escanear workspace ahora"
            >
              <svg
                className={isScanning ? 'spin-icon' : ''}
                width="13"
                height="13"
                viewBox="0 0 16 16"
                fill="none"
                aria-hidden="true"
              >
                <path
                  d="M13.5 8A5.5 5.5 0 1 1 11.9 4.1M13.5 2.5V5.5H10.5"
                  stroke="currentColor"
                  strokeWidth="1.5"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
              <span>Re-escanear</span>
            </button>

            <button
              type="button"
              className="action-btn icon-only"
              onClick={handleOpenInPanel}
              title="Abrir diagrama en pestaña del editor"
              aria-label="Abrir diagrama en pestaña del editor"
            >
              <svg width="13" height="13" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                <path
                  d="M9.5 2.5H13.5V6.5M13.2 2.8L8.5 7.5M6.5 3.5H3.5C2.95 3.5 2.5 3.95 2.5 4.5V12.5C2.5 13.05 2.95 13.5 3.5 13.5H11.5C12.05 13.5 12.5 13.05 12.5 12.5V9.5"
                  stroke="currentColor"
                  strokeWidth="1.5"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
            </button>
          </div>
        </div>

        <div className="toolbar-controls">
          <div className="search-box">
            <svg width="13" height="13" viewBox="0 0 16 16" fill="none" aria-hidden="true">
              <circle cx="7" cy="7" r="4.5" stroke="currentColor" strokeWidth="1.5" />
              <path d="M10.5 10.5L13.5 13.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
            </svg>
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Buscar archivo, clase o ruta (/api/...)..."
              aria-label="Buscar nodos en la arquitectura"
            />
            {searchQuery && (
              <button
                type="button"
                className="clear-search-btn"
                onClick={() => setSearchQuery('')}
                aria-label="Limpiar búsqueda"
              >
                ×
              </button>
            )}
          </div>

          <div className="preset-group" role="group" aria-label="Filtros rápidos de arquitectura">
            <button
              type="button"
              className={`filter-chip ${preset === 'ALL' && enabledLayers.size === 4 ? 'is-active' : ''}`}
              onClick={() => applyPreset('ALL')}
            >
              Ver todo
            </button>
            <button
              type="button"
              className={`filter-chip ${preset === 'FRONTEND_API' ? 'is-active' : ''}`}
              onClick={() => applyPreset('FRONTEND_API')}
            >
              Frontend → API
            </button>
            <button
              type="button"
              className={`filter-chip ${preset === 'BACKEND_ONLY' ? 'is-active' : ''}`}
              onClick={() => applyPreset('BACKEND_ONLY')}
            >
              Solo Backend
            </button>
          </div>

          <div className="layer-toggles" role="group" aria-label="Capas arquitectónicas">
            {ALL_LAYERS.map((layer) => {
              const active = enabledLayers.has(layer);
              const meta = LAYER_META[layer];
              return (
                <button
                  key={layer}
                  type="button"
                  onClick={() => toggleSingleLayer(layer)}
                  className={`layer-toggle ${meta.className} ${active ? 'is-active' : 'is-muted'}`}
                  title={`Alternar capa ${meta.title}`}
                >
                  <span className="layer-swatch" />
                  <span>{meta.title}</span>
                  <span className="layer-count">{layerCounts[layer]}</span>
                </button>
              );
            })}
          </div>
        </div>
      </header>

      <main className="arch-canvas">
        {graph && filteredGraph.nodes.length === 0 ? (
          <div className="empty-state">
            <div className="empty-title">
              {graph.nodes.length === 0
                ? 'No se detectaron módulos arquitectónicos en este workspace'
                : 'Ningún nodo coincide con el filtro actual'}
            </div>
            <p className="empty-desc">
              {graph.nodes.length === 0
                ? 'Abre un proyecto en Flutter/Dart, Java (Spring Boot), Python (FastAPI/Django/Flask) o React/TS para visualizar sus capas y flujo de datos en tiempo real.'
                : 'Prueba limpiando el término de búsqueda o habilitando todas las capas arquitectónicas.'}
            </p>
            {graph.nodes.length > 0 && (
              <button type="button" className="action-btn" onClick={handleResetFilters}>
                Restablecer filtros
              </button>
            )}
          </div>
        ) : (
          <ReactFlow
            nodes={displayNodes}
            edges={displayEdges}
            onNodesChange={onNodesChange}
            onEdgesChange={onEdgesChange}
            onNodeClick={handleNodeClick}
            onNodeMouseEnter={handleNodeMouseEnter}
            onNodeMouseLeave={handleNodeMouseLeave}
            onPaneClick={handlePaneClick}
            nodeTypes={nodeTypes}
            fitView
            minZoom={0.15}
            maxZoom={1.75}
            proOptions={{ hideAttribution: true }}
          >
            <Background
              variant={BackgroundVariant.Dots}
              gap={22}
              size={1.2}
              color="#243042"
            />
            <Controls showInteractive={false} position="bottom-left" />
            <MiniMap
              position="bottom-right"
              pannable
              zoomable
              nodeColor={(node) => {
                const d = node.data as ArchNodeData | undefined;
                return d ? LAYER_META[d.layer].accent : '#64748B';
              }}
              maskColor="rgba(9, 12, 17, 0.76)"
            />
          </ReactFlow>
        )}
      </main>
    </div>
  );
}

export function App() {
  return (
    <ReactFlowProvider>
      <ArchFlowCanvas />
    </ReactFlowProvider>
  );
}

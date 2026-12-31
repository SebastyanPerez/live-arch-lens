import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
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
  useOnViewportChange,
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
import { LaneBoundaryNode, LaneBoundaryNodeData } from './components/LaneBoundaryNode';
import { ModuleNode, ModuleNodeData } from './components/ModuleNode';
import {
  buildLayoutedElements,
  buildModuleClusterElements,
  computeConnectedChain,
  MODULE_NODE_HEIGHT,
  MODULE_NODE_WIDTH,
  NODE_HEIGHT,
  NODE_WIDTH,
} from './layout/dagreLayout';
import {
  generateHtmlReportFromElements,
  generateMermaidFromElements,
  generateSvgFromElements,
} from './utils/exportDiagram';
import { vscodeBridge } from './vscodeApi';

type ViewMode = 'MODULES' | 'FILES';
type AnyCanvasNodeData = ArchNodeData | ModuleNodeData | LaneBoundaryNodeData;

const ALL_LAYERS: ArchLayer[] = ['FRONTEND', 'ENDPOINT', 'SERVICE', 'MODEL'];

const nodeTypes: NodeTypes = {
  archNode: ArchNode,
  moduleNode: ModuleNode,
  laneBoundary: LaneBoundaryNode,
};

function ArchFlowCanvas() {
  const [graph, setGraph] = useState<ArchGraphPayload | null>(null);
  const [isScanning, setIsScanning] = useState<boolean>(true);
  const [preset, setPreset] = useState<LayerFilterPreset>('ALL');
  const [enabledLayers, setEnabledLayers] = useState<Set<ArchLayer>>(() => new Set(ALL_LAYERS));
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [viewMode, setViewMode] = useState<ViewMode>('FILES');
  const [selectedModule, setSelectedModule] = useState<string | null>(null);
  const [hideIsolated, setHideIsolated] = useState<boolean>(false);
  const [hideHubEdges, setHideHubEdges] = useState<boolean>(true);
  const [followActiveFile, setFollowActiveFile] = useState<boolean>(true);
  const [activeFilePath, setActiveFilePath] = useState<string | null>(null);
  const [isCompactZoom, setIsCompactZoom] = useState<boolean>(false);
  const [lockedFocusId, setLockedFocusId] = useState<string | null>(null);
  const [hoveredNodeId, setHoveredNodeId] = useState<string | null>(null);
  const hasAutoPickedMode = useRef<boolean>(false);
  const hoverTimerRef = useRef<number | null>(null);
  const isInteractingRef = useRef<boolean>(false);
  const manualPositionsRef = useRef<Map<string, { x: number; y: number }>>(new Map());
  const lastLayoutScopeKeyRef = useRef<string>('');

  const [nodes, setNodes, onNodesChange] = useNodesState<Node<AnyCanvasNodeData>>([]);
  const [edges, setEdges, onEdgesChange] = useEdgesState<Edge>([]);
  const { fitView, setCenter, getZoom } = useReactFlow();

  // Zoom Semántico (LOD): cambiar a tarjetas compactas solo al cruzar el umbral 0.52
  useOnViewportChange({
    onChange: ({ zoom }) => {
      const compact = zoom < 0.52;
      setIsCompactZoom((prev) => (prev === compact ? prev : compact));
    },
  });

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
        if (!hasAutoPickedMode.current && msg.payload.nodes.length > 0) {
          hasAutoPickedMode.current = true;
          const uniqueMods = new Set(msg.payload.nodes.map((n) => n.moduleName));
          if (msg.payload.nodes.length >= 25 && uniqueMods.size >= 2) {
            setViewMode('MODULES');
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

  // Permitir salir del modo Focus o Drill-down con tecla Escape
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setHoveredNodeId(null);
        setLockedFocusId((prev) => {
          if (prev !== null) {
            return null;
          }
          setSelectedModule(null);
          return null;
        });
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      if (hoverTimerRef.current !== null) {
        window.clearTimeout(hoverTimerRef.current);
      }
    };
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
      return { nodes: [], edges: [], isolatedCount: 0 };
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
      const inModule = node.moduleName.toLowerCase().includes(q);
      const inSummary = node.summary?.toLowerCase().includes(q) ?? false;
      const inSymbols = node.symbols?.some((s) => s.toLowerCase().includes(q)) ?? false;
      const inRoutes = node.routes?.some((r) => r.rawPath.toLowerCase().includes(q)) ?? false;
      return inLabel || inPath || inModule || inSummary || inSymbols || inRoutes;
    });

    const scopedNodes =
      viewMode === 'MODULES' && selectedModule
        ? visibleNodes.filter((n) => n.moduleName === selectedModule)
        : visibleNodes;

    const scopedIds = new Set(scopedNodes.map((n) => n.id));
    const scopedEdges = graph.edges.filter(
      (e) => scopedIds.has(e.source) && scopedIds.has(e.target)
    );

    const connectedIds = new Set<string>();
    for (const e of scopedEdges) {
      connectedIds.add(e.source);
      connectedIds.add(e.target);
    }

    const isolatedCount = scopedNodes.filter(
      (n) => !connectedIds.has(n.id) && !n.recentlyModified
    ).length;

    const finalNodes =
      hideIsolated && !(viewMode === 'MODULES' && selectedModule === null)
        ? scopedNodes.filter((n) => connectedIds.has(n.id) || n.recentlyModified)
        : scopedNodes;

    const finalIds = new Set(finalNodes.map((n) => n.id));
    const finalEdges = scopedEdges.filter(
      (e) => finalIds.has(e.source) && finalIds.has(e.target)
    );

    return { nodes: finalNodes, edges: finalEdges, isolatedCount };
  }, [graph, enabledLayers, searchQuery, preset, viewMode, selectedModule, hideIsolated]);

  const isMacroModuleView = viewMode === 'MODULES' && selectedModule === null;

  // Limpiar foco o drill-down si el elemento dejó de existir tras filtrar o re-escanear
  useEffect(() => {
    if (selectedModule && graph && !graph.nodes.some((n) => n.moduleName === selectedModule)) {
      setSelectedModule(null);
    }
  }, [graph, selectedModule]);

  const layoutScopeKey = useMemo(() => {
    const layersKey = Array.from(enabledLayers).sort().join(',');
    return `${graph?.workspaceName ?? ''}|${viewMode}|${selectedModule ?? ''}|${preset}|${layersKey}|${hideIsolated}|${searchQuery.trim()}`;
  }, [graph?.workspaceName, viewMode, selectedModule, preset, enabledLayers, hideIsolated, searchQuery]);

  // Recalcular layout Dagre conservando posiciones arrastradas y evitando reiniciar cámara en guardados en vivo
  useEffect(() => {
    const layouted = isMacroModuleView
      ? buildModuleClusterElements(filteredGraph.nodes, filteredGraph.edges)
      : buildLayoutedElements(filteredGraph.nodes, filteredGraph.edges);

    const nodesWithManualPos = layouted.nodes.map((node) => {
      const saved = manualPositionsRef.current.get(node.id);
      return saved ? { ...node, position: saved } : node;
    });

    setNodes(nodesWithManualPos);
    setEdges(layouted.edges);

    const scopeChanged = layoutScopeKey !== lastLayoutScopeKeyRef.current;
    if (scopeChanged && nodesWithManualPos.length > 0) {
      lastLayoutScopeKeyRef.current = layoutScopeKey;
      const timer = window.setTimeout(() => {
        void fitView({ padding: 0.18, duration: 240, maxZoom: 1.15 });
      }, 40);
      return () => window.clearTimeout(timer);
    }
    if (nodesWithManualPos.length > 0) {
      lastLayoutScopeKeyRef.current = layoutScopeKey;
    }
    return undefined;
  }, [filteredGraph, isMacroModuleView, layoutScopeKey, setNodes, setEdges, fitView]);

  // Sincronización Editor -> Grafo (Follow Active File)
  useEffect(() => {
    if (!followActiveFile || !activeFilePath || !graph || nodes.length === 0) {
      return;
    }
    const normActive = activeFilePath.replace(/\\/g, '/').toLowerCase();
    const matchedArch = graph.nodes.find(
      (n) => n.filePath.replace(/\\/g, '/').toLowerCase() === normActive
    );
    if (!matchedArch) {
      return;
    }

    const targetNodeId = isMacroModuleView ? `mod:${matchedArch.moduleName}` : matchedArch.id;
    const targetFlowNode = nodes.find((n) => n.id === targetNodeId);
    if (!targetFlowNode) {
      return;
    }

    setLockedFocusId((prev) => (prev === targetNodeId ? prev : targetNodeId));
    const w = targetFlowNode.type === 'moduleNode' ? MODULE_NODE_WIDTH : NODE_WIDTH;
    const h = targetFlowNode.type === 'moduleNode' ? MODULE_NODE_HEIGHT : NODE_HEIGHT;
    const currentZoom = Math.max(0.45, getZoom());
    void setCenter(targetFlowNode.position.x + w / 2, targetFlowNode.position.y + h / 2, {
      zoom: currentZoom,
      duration: 240,
    });
  }, [followActiveFile, activeFilePath, graph, nodes, isMacroModuleView, setCenter, getZoom]);

  // En grafos densos (> 80 nodos), el hover solo muestra el tooltip sin recalcular Focus Mode
  const isDenseNodeGraph = filteredGraph.nodes.length > 80;
  const activeFocusId = isDenseNodeGraph ? lockedFocusId : (lockedFocusId ?? hoveredNodeId);

  useEffect(() => {
    if (lockedFocusId && !nodes.some((n) => n.id === lockedFocusId)) {
      setLockedFocusId(null);
    }
  }, [nodes, lockedFocusId]);

  const focusedChain = useMemo(() => {
    if (!activeFocusId) {
      return null;
    }
    return computeConnectedChain(
      activeFocusId,
      edges.map((e) => ({ id: e.id, source: e.source, target: e.target }))
    );
  }, [activeFocusId, edges]);

  const displayNodes = useMemo(() => {
    if (!focusedChain || !activeFocusId) {
      return nodes;
    }
    return nodes.map((node) => {
      if (node.type === 'laneBoundary') {
        return {
          ...node,
          className: 'is-lane-subtle',
        };
      }
      const isRoot = node.id === activeFocusId;
      const inChain = focusedChain.nodeIds.has(node.id);
      return {
        ...node,
        className: isRoot ? 'is-focused-root' : inChain ? 'is-focused-chain' : 'is-dimmed',
      };
    });
  }, [nodes, focusedChain, activeFocusId]);

  const hubCount = useMemo(
    () =>
      nodes.filter(
        (n) =>
          n.type === 'archNode' &&
          Boolean((n.data as { isHub?: boolean } | undefined)?.isHub)
      ).length,
    [nodes]
  );

  const displayEdges = useMemo(() => {
    if (!focusedChain) {
      if (!hideHubEdges || isMacroModuleView) {
        return edges;
      }
      // En reposo, ocultar aristas hacia nodos Hub (ej. modelos compartidos por 8+ servicios)
      return edges.map((edge) => {
        const meta = edge.data as { isHubEdge?: boolean; isHot?: boolean } | undefined;
        if (meta?.isHubEdge && !meta.isHot) {
          return {
            ...edge,
            hidden: true,
          };
        }
        return edge;
      });
    }
    return edges.map((edge) => {
      const inChain = focusedChain.edgeIds.has(edge.id);
      const edgeMeta = edge.data as { rawLabel?: string } | undefined;
      return {
        ...edge,
        hidden: false,
        animated: inChain,
        label: inChain ? edgeMeta?.rawLabel : undefined,
        style: {
          ...edge.style,
          strokeWidth: inChain ? 2.4 : 1.1,
          opacity: inChain ? 1 : 0.04,
        },
        zIndex: 0,
      };
    });
  }, [edges, focusedChain, hideHubEdges, isMacroModuleView]);

  const lockedFocusNode = useMemo(
    () => (lockedFocusId ? filteredGraph.nodes.find((n) => n.id === lockedFocusId) ?? null : null),
    [lockedFocusId, filteredGraph.nodes]
  );

  const hoveredArchNode = useMemo(
    () =>
      hoveredNodeId && hoveredNodeId !== lockedFocusId
        ? filteredGraph.nodes.find((n) => n.id === hoveredNodeId) ?? null
        : null,
    [hoveredNodeId, lockedFocusId, filteredGraph.nodes]
  );

  const handleNodeClick = useCallback((_event: React.MouseEvent, node: Node<AnyCanvasNodeData>) => {
    if (node.type === 'laneBoundary') {
      return;
    }
    if (node.type === 'moduleNode') {
      const modData = node.data as ModuleNodeData;
      setLockedFocusId(null);
      setHoveredNodeId(null);
      setSelectedModule(modData.moduleName);
      return;
    }

    const archData = node.data as ArchNodeData;
    setLockedFocusId(node.id);
    vscodeBridge.postMessage({
      type: 'OPEN_FILE',
      payload: {
        filePath: archData.filePath,
        lineNumber: archData.lineNumber,
      },
    });
  }, []);

  const clearHoverTimer = useCallback(() => {
    if (hoverTimerRef.current !== null) {
      window.clearTimeout(hoverTimerRef.current);
      hoverTimerRef.current = null;
    }
  }, []);

  const handleNodeMouseEnter = useCallback(
    (_event: React.MouseEvent, node: Node<AnyCanvasNodeData>) => {
      if (isInteractingRef.current || node.type === 'laneBoundary') {
        return;
      }
      clearHoverTimer();
      hoverTimerRef.current = window.setTimeout(() => {
        hoverTimerRef.current = null;
        if (!isInteractingRef.current) {
          setHoveredNodeId(node.id);
        }
      }, 180);
    },
    [clearHoverTimer]
  );

  const handleNodeMouseLeave = useCallback(
    (_event: React.MouseEvent, node: Node<AnyCanvasNodeData>) => {
      clearHoverTimer();
      setHoveredNodeId((prev) => (prev === node.id ? null : prev));
    },
    [clearHoverTimer]
  );

  const handleInteractionStart = useCallback(() => {
    isInteractingRef.current = true;
    clearHoverTimer();
    setHoveredNodeId(null);
  }, [clearHoverTimer]);

  const handleInteractionEnd = useCallback(() => {
    isInteractingRef.current = false;
  }, []);

  const handleNodeDragStop = useCallback(
    (_event: unknown, node: Node<AnyCanvasNodeData>) => {
      isInteractingRef.current = false;
      manualPositionsRef.current.set(node.id, {
        x: node.position.x,
        y: node.position.y,
      });
    },
    []
  );

  const handlePaneClick = useCallback(() => {
    setLockedFocusId(null);
  }, []);

  const handleSwitchViewMode = useCallback((nextMode: ViewMode) => {
    setViewMode(nextMode);
    setSelectedModule(null);
    setLockedFocusId(null);
    setHoveredNodeId(null);
  }, []);

  const handleRescan = useCallback(() => {
    setIsScanning(true);
    vscodeBridge.postMessage({ type: 'REQUEST_RESCAN' });
  }, []);

  const handleOpenInPanel = useCallback(() => {
    vscodeBridge.postMessage({ type: 'OPEN_IN_PANEL' });
  }, []);

  const handleExport = useCallback(
    (format: 'mermaid' | 'svg' | 'html') => {
      if (displayNodes.length === 0) {
        return;
      }
      const title = selectedModule
        ? `${graph?.workspaceName ?? 'workspace'} (${selectedModule})`
        : graph?.workspaceName ?? 'Live Arch Lens';
      const content =
        format === 'mermaid'
          ? generateMermaidFromElements(displayNodes, displayEdges, title)
          : format === 'html'
            ? generateHtmlReportFromElements(displayNodes, displayEdges, title)
            : generateSvgFromElements(displayNodes, displayEdges, title);
      const baseSlug = (selectedModule ?? graph?.workspaceName ?? 'arch-lens')
        .toLowerCase()
        .replace(/[^a-z0-9_-]+/g, '-');
      vscodeBridge.postMessage({
        type: 'EXPORT_DIAGRAM',
        payload: {
          format,
          content,
          suggestedName: `${baseSlug}-arch`,
        },
      });
    },
    [displayNodes, displayEdges, graph?.workspaceName, selectedModule]
  );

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
    <div className={`arch-shell ${isCompactZoom ? 'is-compact-zoom' : ''}`}>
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
                    <span>
                      {isMacroModuleView
                        ? `${nodes.length} módulos (${filteredGraph.nodes.length} archivos)`
                        : `${filteredGraph.nodes.length} nodos`}
                    </span>
                    <span className="stat-sep">·</span>
                    <span>{edges.length} flujos</span>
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
              className={`action-btn ${followActiveFile ? 'is-toggled' : ''}`}
              onClick={() => setFollowActiveFile((v) => !v)}
              title="Resaltar automáticamente en el grafo el archivo abierto en el editor"
              aria-pressed={followActiveFile}
            >
              <svg width="13" height="13" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                <circle cx="8" cy="8" r="5" stroke="currentColor" strokeWidth="1.5" />
                <circle cx="8" cy="8" r="1.8" fill="currentColor" />
              </svg>
              <span className="btn-label">Seguir</span>
            </button>

            <div className="preset-group export-group" role="group" aria-label="Exportar diagrama">
              <button
                type="button"
                className="filter-chip"
                onClick={() => handleExport('mermaid')}
                disabled={displayNodes.length === 0}
                title="Exportar vista actual como diagrama Mermaid (.mmd)"
              >
                MMD
              </button>
              <button
                type="button"
                className="filter-chip"
                onClick={() => handleExport('svg')}
                disabled={displayNodes.length === 0}
                title="Exportar vista actual como imagen vectorial (.svg)"
              >
                SVG
              </button>
              <button
                type="button"
                className="filter-chip"
                onClick={() => handleExport('html')}
                disabled={displayNodes.length === 0}
                title="Exportar reporte ejecutivo HTML autónomo con tarjetas de resumen (.html)"
              >
                HTML
              </button>
            </div>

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
              <span>
                <span className="btn-label">Re-escanear</span>
              </span>
            </button>

            <button
              type="button"
              className="action-btn icon-only"
              onClick={() => void fitView({ padding: 0.18, duration: 240, maxZoom: 1.15 })}
              title="Centrar y ajustar diagrama a la pantalla"
              aria-label="Centrar diagrama"
            >
              <svg width="13" height="13" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                <path
                  d="M2.5 5.5V2.5H5.5M10.5 2.5H13.5V5.5M13.5 10.5V13.5H10.5M5.5 13.5H2.5V10.5"
                  stroke="currentColor"
                  strokeWidth="1.5"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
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

          <div className="preset-group" role="group" aria-label="Nivel de agrupación">
            <button
              type="button"
              className={`filter-chip ${viewMode === 'MODULES' ? 'is-active' : ''}`}
              onClick={() => handleSwitchViewMode('MODULES')}
              title="Agrupar archivos por módulo/dominio de negocio"
            >
              Módulos
            </button>
            <button
              type="button"
              className={`filter-chip ${viewMode === 'FILES' ? 'is-active' : ''}`}
              onClick={() => handleSwitchViewMode('FILES')}
              title="Mostrar todos los archivos individuales"
            >
              Archivos
            </button>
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

          {!isMacroModuleView && (
            <div className="preset-group" role="group" aria-label="Limpieza visual del grafo">
              <button
                type="button"
                className={`filter-chip ${hideIsolated ? 'is-active' : ''}`}
                onClick={() => setHideIsolated((v) => !v)}
                title="Ocultar archivos sin conexiones en el diagrama"
              >
                Solo conectados{filteredGraph.isolatedCount > 0 ? ` (-${filteredGraph.isolatedCount})` : ''}
              </button>
              {hubCount > 0 && (
                <button
                  type="button"
                  className={`filter-chip ${hideHubEdges ? 'is-active' : ''}`}
                  onClick={() => setHideHubEdges((v) => !v)}
                  title="Ocultar cables hacia modelos/servicios muy compartidos (se muestran al hacer Focus)"
                >
                  Ocultar Hubs ({hubCount})
                </button>
              )}
            </div>
          )}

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

        {selectedModule && (
          <div className="drilldown-bar">
            <button
              type="button"
              className="drilldown-back-btn"
              onClick={() => {
                setSelectedModule(null);
                setLockedFocusId(null);
              }}
            >
              <span aria-hidden="true">←</span>
              <span>Volver a módulos</span>
            </button>
            <span className="drilldown-sep">/</span>
            <span className="drilldown-current">
              Módulo <strong>{selectedModule}</strong> ({filteredGraph.nodes.length} archivos)
            </span>
          </div>
        )}
      </header>

      <main className="arch-canvas">
        {graph && filteredGraph.nodes.length === 0 ? (
          <div className="empty-state">
            <div className="empty-title">
              {graph.hasWorkspace === false
                ? 'Ningún workspace o carpeta abierta'
                : graph.nodes.length === 0
                  ? 'No se detectaron módulos arquitectónicos en este workspace'
                  : 'Ningún nodo coincide con el filtro actual'}
            </div>
            <p className="empty-desc">
              {graph.hasWorkspace === false
                ? 'Abre una carpeta o proyecto en VS Code / Antigravity para visualizar sus capas y flujo de datos en tiempo real.'
                : graph.nodes.length === 0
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
            onMoveStart={handleInteractionStart}
            onMoveEnd={handleInteractionEnd}
            onNodeDragStart={handleInteractionStart}
            onNodeDragStop={handleNodeDragStop}
            onPaneClick={handlePaneClick}
            nodeTypes={nodeTypes}
            elevateEdgesOnSelect={false}
            edgesFocusable={false}
            fitView
            minZoom={0.15}
            maxZoom={1.75}
            proOptions={{ hideAttribution: true }}
          >
            <Background
              variant={BackgroundVariant.Lines}
              gap={40}
              lineWidth={0.6}
              color="#152238"
            />
            <Controls showInteractive={false} position="bottom-left" />
            <MiniMap
              position="bottom-right"
              pannable
              zoomable
              nodeColor={(node) => {
                if (node.type === 'laneBoundary') {
                  return 'transparent';
                }
                if (node.type === 'moduleNode') {
                  return '#22D3EE';
                }
                const d = node.data as ArchNodeData | undefined;
                if (d?.semanticRole === 'AUTH') {
                  return '#FB7185';
                }
                if (d?.semanticRole === 'EVENT_BUS') {
                  return '#FB923C';
                }
                return d?.layer ? LAYER_META[d.layer].accent : '#64748B';
              }}
              maskColor="rgba(2, 6, 23, 0.78)"
            />
          </ReactFlow>
        )}

        {lockedFocusNode && focusedChain && (
          <aside className="focus-inspector" aria-label="Inspector de nodo enfocado">
            <div className="inspector-header">
              <span className={`layer-badge ${LAYER_META[lockedFocusNode.layer].className}`}>
                {LAYER_META[lockedFocusNode.layer].title}
              </span>
              <span className="inspector-module">{lockedFocusNode.moduleName}</span>
              <button
                type="button"
                className="inspector-close"
                onClick={() => setLockedFocusId(null)}
                aria-label="Cerrar inspector y salir de foco"
              >
                ×
              </button>
            </div>

            <div className="inspector-title">{lockedFocusNode.label}</div>
            <div className="inspector-path">{lockedFocusNode.relativePath}</div>

            {lockedFocusNode.description && (
              <p className="inspector-desc">{lockedFocusNode.description}</p>
            )}

            {lockedFocusNode.fields && lockedFocusNode.fields.length > 0 && (
              <div className="schema-fields">
                {lockedFocusNode.fields.slice(0, 6).map((f) => (
                  <div key={f.name} className="schema-field-row">
                    <span className="schema-field-name">{f.name}</span>
                    {f.relation && (
                      <span className={`schema-rel-badge is-${f.relation.toLowerCase()}`}>
                        {f.relation}
                      </span>
                    )}
                    {f.type && <span className="schema-field-type">{f.type}</span>}
                  </div>
                ))}
              </div>
            )}

            {lockedFocusNode.methods && lockedFocusNode.methods.length > 0 && (
              <div className="inspector-symbols">
                {lockedFocusNode.methods.slice(0, 5).map((m) => (
                  <span key={m} className="inspector-symbol">
                    {m}()
                  </span>
                ))}
              </div>
            )}

            {lockedFocusNode.routes && lockedFocusNode.routes.length > 0 && (
              <div className="inspector-list">
                {lockedFocusNode.routes.slice(0, 4).map((r, i) => (
                  <span key={i} className="inspector-chip is-route">
                    {r.method} {r.rawPath}
                  </span>
                ))}
              </div>
            )}

            {lockedFocusNode.httpCalls && lockedFocusNode.httpCalls.length > 0 && (
              <div className="inspector-list">
                {lockedFocusNode.httpCalls.slice(0, 3).map((c, i) => (
                  <span key={i} className="inspector-chip is-http">
                    {c.method} {c.normalizedPath}
                  </span>
                ))}
              </div>
            )}

            {lockedFocusNode.symbols && lockedFocusNode.symbols.length > 0 && (
              <div className="inspector-symbols">
                {lockedFocusNode.symbols.slice(0, 4).map((sym) => (
                  <span key={sym} className="inspector-symbol">
                    {sym}
                  </span>
                ))}
              </div>
            )}

            <div className="inspector-footer">
              <span className="inspector-chain-count">
                {focusedChain.nodeIds.size} nodos en cadena
              </span>
              <button
                type="button"
                className="inspector-open-btn"
                onClick={() =>
                  vscodeBridge.postMessage({
                    type: 'OPEN_FILE',
                    payload: {
                      filePath: lockedFocusNode.filePath,
                      lineNumber: lockedFocusNode.lineNumber,
                    },
                  })
                }
              >
                Ir a L{lockedFocusNode.lineNumber} →
              </button>
            </div>
          </aside>
        )}

        {hoveredArchNode && (
          <aside className="hover-tooltip" aria-live="polite">
            <div className="hover-tooltip-header">
              <span className={`layer-badge ${LAYER_META[hoveredArchNode.layer].className}`}>
                {LAYER_META[hoveredArchNode.layer].title}
              </span>
              <span className="hover-source-badge">
                {hoveredArchNode.descriptionSource === 'docstring' ? 'Docstring' : 'Inferido'}
              </span>
              <span className="line-pill">L{hoveredArchNode.lineNumber}</span>
            </div>

            <div className="hover-tooltip-title">{hoveredArchNode.label}</div>
            <div className="hover-tooltip-path">{hoveredArchNode.relativePath}</div>

            {hoveredArchNode.description && (
              <p className="hover-tooltip-desc">{hoveredArchNode.description}</p>
            )}

            {hoveredArchNode.fields && hoveredArchNode.fields.length > 0 && (
              <div className="schema-fields">
                {hoveredArchNode.fields.slice(0, 5).map((f) => (
                  <div key={f.name} className="schema-field-row">
                    <span className="schema-field-name">{f.name}</span>
                    {f.relation && (
                      <span className={`schema-rel-badge is-${f.relation.toLowerCase()}`}>
                        {f.relation}
                      </span>
                    )}
                    {f.type && <span className="schema-field-type">{f.type}</span>}
                  </div>
                ))}
              </div>
            )}

            {hoveredArchNode.methods && hoveredArchNode.methods.length > 0 && (
              <div className="inspector-symbols">
                {hoveredArchNode.methods.slice(0, 4).map((m) => (
                  <span key={m} className="inspector-symbol">
                    {m}()
                  </span>
                ))}
              </div>
            )}

            <div className="hover-tooltip-hint">Arrastra para mover · Clic para abrir código</div>
          </aside>
        )}

        {graph && graph.nodes.length > 0 && (
          <div className="canvas-legend" aria-label="Leyenda de conexiones">
            <span className="legend-item">
              <span className="legend-line is-http" />
              HTTP
            </span>
            <span className="legend-item">
              <span className="legend-line is-import" />
              Import
            </span>
            <span className="legend-item">
              <span className="legend-line is-injection" />
              Inyección
            </span>
            <span className="legend-item">
              <span className="legend-line is-reference" />
              Referencia
            </span>
            <span className="legend-item">
              <span className="legend-line is-auth" />
              Auth
            </span>
            <span className="legend-sep">·</span>
            <span className="legend-hint">Clic: abrir código · Esc: limpiar foco</span>
          </div>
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

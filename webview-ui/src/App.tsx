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
import { ArchLayer, ArchNodeData, LayerFilterPreset } from '../../src/shared/types';
import { ArchNode, LAYER_META } from './components/ArchNode';
import { CanvasLegend } from './components/CanvasLegend';
import { FocusInspector } from './components/FocusInspector';
import { HoverTooltip } from './components/HoverTooltip';
import { LaneBoundaryNode, LaneBoundaryNodeData } from './components/LaneBoundaryNode';
import { ModuleNode, ModuleNodeData } from './components/ModuleNode';
import { Toolbar, ViewMode } from './components/Toolbar';
import { useVsCodeGraph } from './hooks/useVsCodeGraph';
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

type AnyCanvasNodeData = ArchNodeData | ModuleNodeData | LaneBoundaryNodeData;

const ALL_LAYERS: ArchLayer[] = ['FRONTEND', 'ENDPOINT', 'SERVICE', 'MODEL'];

const nodeTypes: NodeTypes = {
  archNode: ArchNode,
  moduleNode: ModuleNode,
  laneBoundary: LaneBoundaryNode,
};

function ArchFlowCanvas() {
  const [preset, setPreset] = useState<LayerFilterPreset>('ALL');
  const [enabledLayers, setEnabledLayers] = useState<Set<ArchLayer>>(() => new Set(ALL_LAYERS));
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [viewMode, setViewMode] = useState<ViewMode>('FILES');
  const [selectedModule, setSelectedModule] = useState<string | null>(null);
  const [hideIsolated, setHideIsolated] = useState<boolean>(false);
  const [hideHubEdges, setHideHubEdges] = useState<boolean>(true);
  const [followActiveFile, setFollowActiveFile] = useState<boolean>(true);
  const [isCompactZoom, setIsCompactZoom] = useState<boolean>(false);
  const [lockedFocusId, setLockedFocusId] = useState<string | null>(null);
  const [hoveredNodeId, setHoveredNodeId] = useState<string | null>(null);

  const hoverTimerRef = useRef<number | null>(null);
  const isInteractingRef = useRef<boolean>(false);
  const manualPositionsRef = useRef<Map<string, { x: number; y: number }>>(new Map());
  const lastLayoutScopeKeyRef = useRef<string>('');

  const { graph, isScanning, activeFilePath, requestRescan, openFile, openInPanel } =
    useVsCodeGraph(() => setViewMode('MODULES'));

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

  // Salir del modo Focus o Drill-down con tecla Escape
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

  const toggleSingleLayer = useCallback(
    (layer: ArchLayer) => {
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
    },
    [preset]
  );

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

  useEffect(() => {
    if (selectedModule && graph && !graph.nodes.some((n) => n.moduleName === selectedModule)) {
      setSelectedModule(null);
    }
  }, [graph, selectedModule]);

  const layoutScopeKey = useMemo(() => {
    const layersKey = Array.from(enabledLayers).sort().join(',');
    return `${graph?.workspaceName ?? ''}|${viewMode}|${selectedModule ?? ''}|${preset}|${layersKey}|${hideIsolated}|${searchQuery.trim()}`;
  }, [graph?.workspaceName, viewMode, selectedModule, preset, enabledLayers, hideIsolated, searchQuery]);

  // Recalcular layout conservando posiciones arrastradas y cámara en guardados en vivo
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
        return { ...node, className: 'is-lane-subtle' };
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
      return edges.map((edge) => {
        const meta = edge.data as { isHubEdge?: boolean; isHot?: boolean } | undefined;
        return meta?.isHubEdge && !meta.isHot ? { ...edge, hidden: true } : edge;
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

  const clearHoverTimer = useCallback(() => {
    if (hoverTimerRef.current !== null) {
      window.clearTimeout(hoverTimerRef.current);
      hoverTimerRef.current = null;
    }
  }, []);

  const handleNodeClick = useCallback(
    (_event: React.MouseEvent, node: Node<AnyCanvasNodeData>) => {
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
      openFile(archData.filePath, archData.lineNumber);
    },
    [openFile]
  );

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

  const handlePaneClick = useCallback(() => setLockedFocusId(null), []);

  const handleSwitchViewMode = useCallback((nextMode: ViewMode) => {
    setViewMode(nextMode);
    setSelectedModule(null);
    setLockedFocusId(null);
    setHoveredNodeId(null);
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
        payload: { format, content, suggestedName: `${baseSlug}-arch` },
      });
    },
    [displayNodes, displayEdges, graph?.workspaceName, selectedModule]
  );

  const handleResetFilters = useCallback(() => {
    setSearchQuery('');
    applyPreset('ALL');
  }, [applyPreset]);

  const handleFitView = useCallback(() => {
    void fitView({ padding: 0.18, duration: 240, maxZoom: 1.15 });
  }, [fitView]);

  const handleExitDrilldown = useCallback(() => {
    setSelectedModule(null);
    setLockedFocusId(null);
  }, []);

  const layerCounts = useMemo(() => {
    const counts: Record<ArchLayer, number> = { FRONTEND: 0, ENDPOINT: 0, SERVICE: 0, MODEL: 0 };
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
      <Toolbar
        graph={graph}
        isScanning={isScanning}
        isMacroModuleView={isMacroModuleView}
        viewMode={viewMode}
        selectedModule={selectedModule}
        visibleNodeCount={filteredGraph.nodes.length}
        visibleModuleCount={nodes.length}
        visibleEdgeCount={edges.length}
        isolatedCount={filteredGraph.isolatedCount}
        hubCount={hubCount}
        recentActivityCount={recentActivityCount}
        layerCounts={layerCounts}
        preset={preset}
        enabledLayers={enabledLayers}
        searchQuery={searchQuery}
        hideIsolated={hideIsolated}
        hideHubEdges={hideHubEdges}
        followActiveFile={followActiveFile}
        lockedFocusNode={lockedFocusNode}
        focusedChainSize={focusedChain?.nodeIds.size ?? 0}
        canExport={displayNodes.length > 0}
        onSearchChange={setSearchQuery}
        onSwitchViewMode={handleSwitchViewMode}
        onApplyPreset={applyPreset}
        onToggleLayer={toggleSingleLayer}
        onToggleHideIsolated={() => setHideIsolated((v) => !v)}
        onToggleHideHubEdges={() => setHideHubEdges((v) => !v)}
        onToggleFollowActiveFile={() => setFollowActiveFile((v) => !v)}
        onExport={handleExport}
        onRescan={requestRescan}
        onFitView={handleFitView}
        onOpenInPanel={openInPanel}
        onClearFocus={handlePaneClick}
        onExitDrilldown={handleExitDrilldown}
      />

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
          <FocusInspector
            node={lockedFocusNode}
            chainSize={focusedChain.nodeIds.size}
            onClose={handlePaneClick}
            onOpenFile={openFile}
          />
        )}

        {hoveredArchNode && <HoverTooltip node={hoveredArchNode} />}

        {graph && graph.nodes.length > 0 && <CanvasLegend />}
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

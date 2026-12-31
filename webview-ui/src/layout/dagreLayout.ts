import dagre from '@dagrejs/dagre';
import { Edge, MarkerType, Node, Position } from '@xyflow/react';
import { ArchEdgeData, ArchLayer, ArchNodeData } from '../../../src/shared/types';
import { LaneBoundaryNodeData } from '../components/LaneBoundaryNode';
import { ModuleNodeData } from '../components/ModuleNode';

export const NODE_WIDTH = 264;
export const NODE_HEIGHT = 108;
export const MODULE_NODE_WIDTH = 256;
export const MODULE_NODE_HEIGHT = 122;
export const HUB_INDEGREE_THRESHOLD = 8;

export interface FlowArchNodeData extends ArchNodeData {
  inboundCount?: number;
  isHub?: boolean;
}

const LAYER_ORDER: Record<ArchLayer, number> = {
  FRONTEND: 0,
  ENDPOINT: 1,
  SERVICE: 2,
  MODEL: 3,
};

const EDGE_COLORS: Record<ArchEdgeData['kind'], string> = {
  HTTP: '#22D3EE',
  IMPORT: '#64748B',
  INJECTION: '#A78BFA',
  REFERENCE: '#34D399',
};

const LANE_TITLES: Record<ArchLayer, string> = {
  FRONTEND: 'FRONTEND / CLIENT',
  ENDPOINT: 'API GATEWAY / ENDPOINTS',
  SERVICE: 'BUSINESS SERVICES',
  MODEL: 'DATA MODELS / STORAGE',
};

/**
 * Calcula toda la cadena arquitectónica conectada (upstream + downstream)
 * a partir de un nodo seleccionado o bajo el cursor.
 */
export function computeConnectedChain(
  focusNodeId: string,
  edges: Pick<ArchEdgeData, 'id' | 'source' | 'target'>[]
): { nodeIds: Set<string>; edgeIds: Set<string> } {
  const nodeIds = new Set<string>([focusNodeId]);
  const edgeIds = new Set<string>();

  const outgoing = new Map<string, typeof edges>();
  const incoming = new Map<string, typeof edges>();

  for (const edge of edges) {
    const outList = outgoing.get(edge.source) ?? [];
    outList.push(edge);
    outgoing.set(edge.source, outList);

    const inList = incoming.get(edge.target) ?? [];
    inList.push(edge);
    incoming.set(edge.target, inList);
  }

  // BFS hacia abajo (Service -> Model)
  const downQueue: string[] = [focusNodeId];
  const downVisited = new Set<string>([focusNodeId]);
  while (downQueue.length > 0) {
    const current = downQueue.shift()!;
    for (const edge of outgoing.get(current) ?? []) {
      edgeIds.add(edge.id);
      nodeIds.add(edge.target);
      if (!downVisited.has(edge.target)) {
        downVisited.add(edge.target);
        downQueue.push(edge.target);
      }
    }
  }

  // BFS hacia arriba (Endpoint -> Frontend)
  const upQueue: string[] = [focusNodeId];
  const upVisited = new Set<string>([focusNodeId]);
  while (upQueue.length > 0) {
    const current = upQueue.shift()!;
    for (const edge of incoming.get(current) ?? []) {
      edgeIds.add(edge.id);
      nodeIds.add(edge.source);
      if (!upVisited.has(edge.source)) {
        upVisited.add(edge.source);
        upQueue.push(edge.source);
      }
    }
  }

  return { nodeIds, edgeIds };
}

/**
 * Construye nodos y aristas de React Flow aplicando:
 * - Dagre LR clásico en grafos pequeños/medianos (<= 20 nodos y <= 8 por capa)
 * - Sub-grilla multi-columna por capa en grafos grandes para evitar torres verticales
 */
export function buildLayoutedElements(
  rawNodes: ArchNodeData[],
  rawEdges: ArchEdgeData[]
): {
  nodes: Node<FlowArchNodeData | LaneBoundaryNodeData>[];
  edges: Edge[];
} {
  // Ordenar por capa arquitectónica y módulo para disposición determinista
  const sortedNodes = [...rawNodes].sort((a, b) => {
    const rankDiff = LAYER_ORDER[a.layer] - LAYER_ORDER[b.layer];
    if (rankDiff !== 0) {
      return rankDiff;
    }
    const modDiff = a.moduleName.localeCompare(b.moduleName);
    if (modDiff !== 0) {
      return modDiff;
    }
    return a.relativePath.localeCompare(b.relativePath);
  });

  const visibleIds = new Set(sortedNodes.map((n) => n.id));
  const validEdges = rawEdges.filter(
    (edge) => visibleIds.has(edge.source) && visibleIds.has(edge.target)
  );

  const inboundCounts = new Map<string, number>();
  const totalDegree = new Map<string, number>();
  for (const edge of validEdges) {
    inboundCounts.set(edge.target, (inboundCounts.get(edge.target) ?? 0) + 1);
    totalDegree.set(edge.source, (totalDegree.get(edge.source) ?? 0) + 1);
    totalDegree.set(edge.target, (totalDegree.get(edge.target) ?? 0) + 1);
  }

  const byLayer: Record<ArchLayer, ArchNodeData[]> = {
    FRONTEND: [],
    ENDPOINT: [],
    SERVICE: [],
    MODEL: [],
  };
  for (const node of sortedNodes) {
    byLayer[node.layer].push(node);
  }

  const maxPerLayer = Math.max(
    byLayer.FRONTEND.length,
    byLayer.ENDPOINT.length,
    byLayer.SERVICE.length,
    byLayer.MODEL.length
  );
  const useMultiColGrid = sortedNodes.length > 20 || maxPerLayer > 8;

  const positions = new Map<string, { x: number; y: number }>();

  if (useMultiColGrid) {
    const ORDERED_LAYERS: ArchLayer[] = ['FRONTEND', 'ENDPOINT', 'SERVICE', 'MODEL'];
    const COL_GAP = 32;
    const ROW_GAP = 26;
    const LAYER_GAP = 128;

    const layerConfigs = ORDERED_LAYERS.map((layer) => {
      const items = [...byLayer[layer]].sort((a, b) => {
        // Nodos recientes primero, luego más conectados, luego por módulo
        if (a.recentlyModified !== b.recentlyModified) {
          return a.recentlyModified ? -1 : 1;
        }
        const degDiff = (totalDegree.get(b.id) ?? 0) - (totalDegree.get(a.id) ?? 0);
        if (degDiff !== 0) {
          return degDiff;
        }
        return a.moduleName.localeCompare(b.moduleName) || a.relativePath.localeCompare(b.relativePath);
      });

      const cols = items.length <= 8 ? 1 : items.length <= 24 ? 2 : 3;
      const rows = Math.ceil(items.length / cols);
      return { layer, items, cols, rows };
    }).filter((cfg) => cfg.items.length > 0);

    const maxRows = Math.max(...layerConfigs.map((c) => c.rows), 1);
    const maxHeight = maxRows * (NODE_HEIGHT + ROW_GAP);

    let cursorX = 36;
    for (const cfg of layerConfigs) {
      const layerHeight = cfg.rows * (NODE_HEIGHT + ROW_GAP);
      const offsetY = Math.max(36, (maxHeight - layerHeight) / 2 + 36);

      cfg.items.forEach((item, idx) => {
        const col = idx % cfg.cols;
        const row = Math.floor(idx / cfg.cols);
        positions.set(item.id, {
          x: cursorX + col * (NODE_WIDTH + COL_GAP),
          y: offsetY + row * (NODE_HEIGHT + ROW_GAP),
        });
      });

      cursorX += cfg.cols * NODE_WIDTH + (cfg.cols - 1) * COL_GAP + LAYER_GAP;
    }
  } else {
    const dagreGraph = new dagre.graphlib.Graph();
    dagreGraph.setDefaultEdgeLabel(() => ({}));
    dagreGraph.setGraph({
      rankdir: 'LR',
      align: 'UL',
      nodesep: 34,
      ranksep: 96,
      marginx: 32,
      marginy: 32,
    });

    for (const node of sortedNodes) {
      dagreGraph.setNode(node.id, { width: NODE_WIDTH, height: NODE_HEIGHT });
    }
    for (const edge of validEdges) {
      dagreGraph.setEdge(edge.source, edge.target);
    }

    dagre.layout(dagreGraph);

    for (const node of sortedNodes) {
      const pos = dagreGraph.node(node.id);
      positions.set(node.id, {
        x: (pos?.x ?? 0) - NODE_WIDTH / 2,
        y: (pos?.y ?? 0) - NODE_HEIGHT / 2,
      });
    }
  }

  const archFlowNodes: Node<FlowArchNodeData>[] = sortedNodes.map((nodeData) => {
    const pos = positions.get(nodeData.id) ?? { x: 0, y: 0 };
    const inboundCount = inboundCounts.get(nodeData.id) ?? 0;
    return {
      id: nodeData.id,
      type: 'archNode',
      zIndex: 2,
      targetPosition: Position.Left,
      sourcePosition: Position.Right,
      position: pos,
      data: {
        ...nodeData,
        inboundCount,
        isHub: inboundCount >= HUB_INDEGREE_THRESHOLD,
      },
    };
  });

  const boundaryNodes = buildLaneBoundaries(archFlowNodes, useMultiColGrid);
  const flowNodes: Node<FlowArchNodeData | LaneBoundaryNodeData>[] = [
    ...boundaryNodes,
    ...archFlowNodes,
  ];

  const nodeMap = new Map(sortedNodes.map((n) => [n.id, n]));
  const isDenseGraph = validEdges.length > 40;

  const flowEdges: Edge[] = validEdges.map((edge) => {
    const sourceNode = nodeMap.get(edge.source);
    const targetNode = nodeMap.get(edge.target);
    const isHot = Boolean(sourceNode?.recentlyModified || targetNode?.recentlyModified);
    const isAuthFlow = Boolean(
      sourceNode?.semanticRole === 'AUTH' || targetNode?.semanticRole === 'AUTH'
    );
    const isBusFlow = Boolean(
      sourceNode?.semanticRole === 'EVENT_BUS' || targetNode?.semanticRole === 'EVENT_BUS'
    );
    const isHubEdge = (inboundCounts.get(edge.target) ?? 0) >= HUB_INDEGREE_THRESHOLD;
    const strokeColor = isHot
      ? '#FBBF24'
      : isAuthFlow
        ? '#FB7185'
        : isBusFlow
          ? '#FB923C'
          : EDGE_COLORS[edge.kind];

    return {
      id: edge.id,
      source: edge.source,
      target: edge.target,
      type: 'default',
      interactionWidth: 0,
      focusable: false,
      selectable: false,
      animated: Boolean(edge.animated || isHot || isBusFlow),
      label: isDenseGraph && !isHot ? undefined : edge.label,
      markerEnd: {
        type: MarkerType.ArrowClosed,
        width: 15,
        height: 15,
        color: strokeColor,
      },
      data: {
        kind: edge.kind,
        rawLabel: edge.label,
        isHot,
        isAuthFlow,
        isHubEdge,
        baseAnimated: Boolean(edge.animated || isHot || isBusFlow),
      },
      style: {
        stroke: strokeColor,
        strokeWidth: isHot ? 2.2 : edge.kind === 'HTTP' || isAuthFlow ? 1.8 : 1.4,
        strokeDasharray: isAuthFlow && !isHot ? '5 4' : undefined,
        opacity: isHot ? 0.95 : isDenseGraph ? 0.28 : 0.78,
      },
      labelStyle: {
        fill: '#E2E8F0',
        fontSize: 10,
        fontWeight: 600,
        fontFamily: "'JetBrains Mono', ui-monospace, SFMono-Regular, Menlo, Consolas, monospace",
      },
      labelBgStyle: {
        fill: '#020617',
        stroke: '#1E293B',
        strokeWidth: 1,
      },
      labelBgPadding: [6, 3] as [number, number],
      labelBgBorderRadius: 6,
    };
  });

  return { nodes: flowNodes, edges: flowEdges };
}

/**
 * Agrupa nodos por `moduleName` y agrega las aristas inter-módulo para una vista macro limpia.
 */
export function buildModuleClusterElements(
  rawNodes: ArchNodeData[],
  rawEdges: ArchEdgeData[]
): {
  nodes: Node<ModuleNodeData>[];
  edges: Edge[];
  moduleCount: number;
} {
  const groups = new Map<string, ArchNodeData[]>();
  const nodeToModule = new Map<string, string>();

  for (const node of rawNodes) {
    const mod = node.moduleName || 'core';
    nodeToModule.set(node.id, mod);
    const list = groups.get(mod) ?? [];
    list.push(node);
    groups.set(mod, list);
  }

  const moduleEntries: ModuleNodeData[] = Array.from(groups.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([moduleName, members]) => {
      const layerCounts: Record<ArchLayer, number> = {
        FRONTEND: 0,
        ENDPOINT: 0,
        SERVICE: 0,
        MODEL: 0,
      };
      let recentlyModified = false;
      let hasCreated = false;

      for (const m of members) {
        layerCounts[m.layer]++;
        if (m.recentlyModified) {
          recentlyModified = true;
          if (m.changeKind === 'created') {
            hasCreated = true;
          }
        }
      }

      return {
        id: `mod:${moduleName}`,
        moduleName,
        totalFiles: members.length,
        layerCounts,
        recentlyModified,
        changeKind: !recentlyModified ? 'idle' : hasCreated ? 'created' : 'modified',
      };
    });

  // Agregar aristas entre módulos distintos
  const edgeAgg = new Map<
    string,
    { sourceMod: string; targetMod: string; count: number; hasHttp: boolean }
  >();

  for (const edge of rawEdges) {
    const sourceMod = nodeToModule.get(edge.source);
    const targetMod = nodeToModule.get(edge.target);
    if (!sourceMod || !targetMod || sourceMod === targetMod) {
      continue;
    }
    const key = `${sourceMod}->${targetMod}`;
    const existing = edgeAgg.get(key);
    if (existing) {
      existing.count++;
      if (edge.kind === 'HTTP') {
        existing.hasHttp = true;
      }
    } else {
      edgeAgg.set(key, {
        sourceMod,
        targetMod,
        count: 1,
        hasHttp: edge.kind === 'HTTP',
      });
    }
  }

  const dagreGraph = new dagre.graphlib.Graph();
  dagreGraph.setDefaultEdgeLabel(() => ({}));
  dagreGraph.setGraph({
    rankdir: 'LR',
    align: 'UL',
    nodesep: 42,
    ranksep: 110,
    marginx: 36,
    marginy: 36,
  });

  for (const mod of moduleEntries) {
    dagreGraph.setNode(mod.id, { width: MODULE_NODE_WIDTH, height: MODULE_NODE_HEIGHT });
  }

  for (const agg of edgeAgg.values()) {
    dagreGraph.setEdge(`mod:${agg.sourceMod}`, `mod:${agg.targetMod}`);
  }

  dagre.layout(dagreGraph);

  const modMap = new Map(moduleEntries.map((m) => [m.id, m]));

  const flowNodes: Node<ModuleNodeData>[] = moduleEntries.map((modData) => {
    const pos = dagreGraph.node(modData.id);
    return {
      id: modData.id,
      type: 'moduleNode',
      zIndex: 2,
      targetPosition: Position.Left,
      sourcePosition: Position.Right,
      position: {
        x: (pos?.x ?? 0) - MODULE_NODE_WIDTH / 2,
        y: (pos?.y ?? 0) - MODULE_NODE_HEIGHT / 2,
      },
      data: modData,
    };
  });

  const flowEdges: Edge[] = Array.from(edgeAgg.values()).map((agg) => {
    const sourceId = `mod:${agg.sourceMod}`;
    const targetId = `mod:${agg.targetMod}`;
    const isHot = Boolean(
      modMap.get(sourceId)?.recentlyModified || modMap.get(targetId)?.recentlyModified
    );
    const label = `${agg.hasHttp ? 'HTTP · ' : ''}${agg.count} flujo${agg.count > 1 ? 's' : ''}`;
    const strokeColor = isHot ? '#FBBF24' : agg.hasHttp ? '#22D3EE' : '#64748B';

    return {
      id: `e:${sourceId}->${targetId}`,
      source: sourceId,
      target: targetId,
      type: 'default',
      interactionWidth: 0,
      focusable: false,
      selectable: false,
      animated: agg.hasHttp || isHot,
      label,
      markerEnd: {
        type: MarkerType.ArrowClosed,
        width: 15,
        height: 15,
        color: strokeColor,
      },
      data: {
        rawLabel: label,
      },
      style: {
        stroke: strokeColor,
        strokeWidth: isHot ? 2.4 : agg.hasHttp ? 2 : 1.5,
        opacity: isHot ? 0.95 : 0.75,
      },
      labelStyle: {
        fill: '#E2E8F0',
        fontSize: 10,
        fontWeight: 600,
        fontFamily: "'JetBrains Mono', ui-monospace, SFMono-Regular, Menlo, Consolas, monospace",
      },
      labelBgStyle: {
        fill: '#020617',
        stroke: '#1E293B',
        strokeWidth: 1,
      },
      labelBgPadding: [6, 3] as [number, number],
      labelBgBorderRadius: 6,
    };
  });

  return { nodes: flowNodes, edges: flowEdges, moduleCount: moduleEntries.length };
}

/**
 * Genera contenedores punteados de contexto (Bounded Contexts / Swimlanes) por capa
 * garantizando matemáticamente que ningún contenedor envuelva nodos de otra capa.
 */
function buildLaneBoundaries(
  archNodes: Node<FlowArchNodeData>[],
  isMultiColGrid: boolean
): Node<LaneBoundaryNodeData>[] {
  if (archNodes.length < 2) {
    return [];
  }

  const distinctLayers = new Set(archNodes.map((n) => n.data.layer));
  if (distinctLayers.size < 2) {
    return [];
  }

  const PAD_X = 18;
  const PAD_TOP = 34;
  const PAD_BOTTOM = 18;

  // En modo sub-grilla cada capa ya ocupa su propia banda X; en modo Dagre agrupamos por (capa, columna X aproximada)
  const clusters = new Map<string, Node<FlowArchNodeData>[]>();
  for (const node of archNodes) {
    const bandKey = isMultiColGrid
      ? node.data.layer
      : `${node.data.layer}:${Math.round(node.position.x / (NODE_WIDTH + 40))}`;
    const list = clusters.get(bandKey) ?? [];
    list.push(node);
    clusters.set(bandKey, list);
  }

  const boundaries: Node<LaneBoundaryNodeData>[] = [];
  let clusterIdx = 0;

  for (const members of clusters.values()) {
    if (!isMultiColGrid && members.length < 2) {
      continue;
    }

    const layer = members[0].data.layer;
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;

    for (const m of members) {
      minX = Math.min(minX, m.position.x);
      minY = Math.min(minY, m.position.y);
      maxX = Math.max(maxX, m.position.x + NODE_WIDTH);
      maxY = Math.max(maxY, m.position.y + NODE_HEIGHT);
    }

    const bx = minX - PAD_X;
    const by = minY - PAD_TOP;
    const bw = maxX - minX + PAD_X * 2;
    const bh = maxY - minY + PAD_TOP + PAD_BOTTOM;

    // Verificar que ningún nodo de otra capa caiga dentro de este rectángulo
    const overlapsForeignNode = archNodes.some((other) => {
      if (other.data.layer === layer) {
        return false;
      }
      const ox = other.position.x;
      const oy = other.position.y;
      return (
        ox + NODE_WIDTH > bx &&
        ox < bx + bw &&
        oy + NODE_HEIGHT > by &&
        oy < by + bh
      );
    });

    if (overlapsForeignNode) {
      continue;
    }

    const boundaryId = `lane:${layer}:${clusterIdx++}`;
    boundaries.push({
      id: boundaryId,
      type: 'laneBoundary',
      position: { x: bx, y: by },
      zIndex: 0,
      selectable: false,
      draggable: false,
      focusable: false,
      data: {
        id: boundaryId,
        layer,
        title: LANE_TITLES[layer],
        count: members.length,
        width: bw,
        height: bh,
      },
    });
  }

  return boundaries;
}

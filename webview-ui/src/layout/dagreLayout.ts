import dagre from '@dagrejs/dagre';
import { Edge, Node, Position } from '@xyflow/react';
import { ArchEdgeData, ArchLayer, ArchNodeData } from '../../../src/shared/types';
import { ModuleNodeData } from '../components/ModuleNode';

export const NODE_WIDTH = 264;
export const NODE_HEIGHT = 108;
export const MODULE_NODE_WIDTH = 256;
export const MODULE_NODE_HEIGHT = 122;

const LAYER_ORDER: Record<ArchLayer, number> = {
  FRONTEND: 0,
  ENDPOINT: 1,
  SERVICE: 2,
  MODEL: 3,
};

const EDGE_COLORS: Record<ArchEdgeData['kind'], string> = {
  HTTP: '#38BDF8',
  IMPORT: '#64748B',
  INJECTION: '#A78BFA',
  REFERENCE: '#34D399',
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
 * Construye nodos y aristas de React Flow aplicando auto-layout jerárquico Dagre (LR).
 */
export function buildLayoutedElements(
  rawNodes: ArchNodeData[],
  rawEdges: ArchEdgeData[]
): {
  nodes: Node<ArchNodeData>[];
  edges: Edge[];
} {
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

  // Ordenar por capa arquitectónica para una disposición determinista y limpia
  const sortedNodes = [...rawNodes].sort((a, b) => {
    const rankDiff = LAYER_ORDER[a.layer] - LAYER_ORDER[b.layer];
    if (rankDiff !== 0) {
      return rankDiff;
    }
    return a.relativePath.localeCompare(b.relativePath);
  });

  const visibleIds = new Set(sortedNodes.map((n) => n.id));

  for (const node of sortedNodes) {
    dagreGraph.setNode(node.id, { width: NODE_WIDTH, height: NODE_HEIGHT });
  }

  const validEdges = rawEdges.filter(
    (edge) => visibleIds.has(edge.source) && visibleIds.has(edge.target)
  );

  for (const edge of validEdges) {
    dagreGraph.setEdge(edge.source, edge.target);
  }

  dagre.layout(dagreGraph);

  const flowNodes: Node<ArchNodeData>[] = sortedNodes.map((nodeData) => {
    const pos = dagreGraph.node(nodeData.id);
    return {
      id: nodeData.id,
      type: 'archNode',
      targetPosition: Position.Left,
      sourcePosition: Position.Right,
      position: {
        x: (pos?.x ?? 0) - NODE_WIDTH / 2,
        y: (pos?.y ?? 0) - NODE_HEIGHT / 2,
      },
      data: nodeData,
    };
  });

  const nodeMap = new Map(sortedNodes.map((n) => [n.id, n]));
  const isDenseGraph = validEdges.length > 40;

  const flowEdges: Edge[] = validEdges.map((edge) => {
    const sourceNode = nodeMap.get(edge.source);
    const targetNode = nodeMap.get(edge.target);
    const isHot = Boolean(sourceNode?.recentlyModified || targetNode?.recentlyModified);
    const strokeColor = isHot ? '#FBBF24' : EDGE_COLORS[edge.kind];

    return {
      id: edge.id,
      source: edge.source,
      target: edge.target,
      type: 'default',
      animated: Boolean(edge.animated || isHot),
      label: isDenseGraph && !isHot ? undefined : edge.label,
      data: {
        kind: edge.kind,
        rawLabel: edge.label,
        isHot,
        baseAnimated: Boolean(edge.animated || isHot),
      },
      style: {
        stroke: strokeColor,
        strokeWidth: isHot ? 2.2 : edge.kind === 'HTTP' ? 1.8 : 1.35,
        opacity: isHot ? 0.95 : isDenseGraph ? 0.24 : 0.72,
      },
      labelStyle: {
        fill: '#E2E8F0',
        fontSize: 10,
        fontWeight: 600,
        fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
      },
      labelBgStyle: {
        fill: '#0F141C',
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

    return {
      id: `e:${sourceId}->${targetId}`,
      source: sourceId,
      target: targetId,
      type: 'default',
      animated: agg.hasHttp || isHot,
      label,
      data: {
        rawLabel: label,
      },
      style: {
        stroke: isHot ? '#FBBF24' : agg.hasHttp ? '#38BDF8' : '#64748B',
        strokeWidth: isHot ? 2.4 : agg.hasHttp ? 2 : 1.5,
        opacity: isHot ? 0.95 : 0.72,
      },
      labelStyle: {
        fill: '#E2E8F0',
        fontSize: 10,
        fontWeight: 600,
        fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
      },
      labelBgStyle: {
        fill: '#0F141C',
        stroke: '#1E293B',
        strokeWidth: 1,
      },
      labelBgPadding: [6, 3] as [number, number],
      labelBgBorderRadius: 6,
    };
  });

  return { nodes: flowNodes, edges: flowEdges, moduleCount: moduleEntries.length };
}

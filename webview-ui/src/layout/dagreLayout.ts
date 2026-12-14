import dagre from '@dagrejs/dagre';
import { Edge, Node, Position } from '@xyflow/react';
import { ArchEdgeData, ArchLayer, ArchNodeData } from '../../../src/shared/types';

export const NODE_WIDTH = 264;
export const NODE_HEIGHT = 108;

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

  const flowEdges: Edge[] = validEdges.map((edge) => {
    const sourceNode = nodeMap.get(edge.source);
    const targetNode = nodeMap.get(edge.target);
    const isHot = Boolean(sourceNode?.recentlyModified || targetNode?.recentlyModified);
    const strokeColor = isHot ? '#FBBF24' : EDGE_COLORS[edge.kind];

    return {
      id: edge.id,
      source: edge.source,
      target: edge.target,
      type: 'smoothstep',
      animated: Boolean(edge.animated || isHot),
      label: edge.label,
      style: {
        stroke: strokeColor,
        strokeWidth: isHot ? 2.2 : edge.kind === 'HTTP' ? 1.9 : 1.5,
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

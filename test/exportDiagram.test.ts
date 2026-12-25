import assert from 'node:assert/strict';
import test from 'node:test';
import { Edge, Node } from '@xyflow/react';
import { ArchNodeData } from '../src/shared/types';
import {
  generateMermaidFromElements,
  generateSvgFromElements,
} from '../webview-ui/src/utils/exportDiagram';

const sampleNodes: Node<ArchNodeData>[] = [
  {
    id: 'src/frontend/OrdersDashboard.tsx',
    type: 'archNode',
    position: { x: 40, y: 60 },
    data: {
      id: 'src/frontend/OrdersDashboard.tsx',
      label: 'OrdersDashboard.tsx',
      layer: 'FRONTEND',
      moduleName: 'core',
      filePath: '/repo/src/frontend/OrdersDashboard.tsx',
      relativePath: 'src/frontend/OrdersDashboard.tsx',
      lineNumber: 16,
      lastModified: 0,
      recentlyModified: false,
      changeKind: 'idle',
    },
  },
  {
    id: 'src/api/ordersRouter.ts',
    type: 'archNode',
    position: { x: 420, y: 60 },
    data: {
      id: 'src/api/ordersRouter.ts',
      label: 'ordersRouter.ts',
      layer: 'ENDPOINT',
      moduleName: 'core',
      filePath: '/repo/src/api/ordersRouter.ts',
      relativePath: 'src/api/ordersRouter.ts',
      lineNumber: 11,
      lastModified: 0,
      recentlyModified: false,
      changeKind: 'idle',
    },
  },
];

const sampleEdges: Edge[] = [
  {
    id: 'e:orders',
    source: 'src/frontend/OrdersDashboard.tsx',
    target: 'src/api/ordersRouter.ts',
    label: 'GET /api/orders',
  },
];

test('generateMermaidFromElements genera flowchart LR con subgrafos y aristas', () => {
  const mmd = generateMermaidFromElements(sampleNodes, sampleEdges, 'demo-workspace');
  assert.ok(mmd.includes('flowchart LR'));
  assert.ok(mmd.includes('subgraph FRONTEND'));
  assert.ok(mmd.includes('subgraph ENDPOINT'));
  assert.ok(mmd.includes('N0 -->|GET /api/orders| N1'));
});

test('generateSvgFromElements genera un SVG válido con nodos, aristas y título escapado', () => {
  const svg = generateSvgFromElements(sampleNodes, sampleEdges, 'demo <workspace>');
  assert.ok(svg.startsWith('<svg xmlns="http://www.w3.org/2000/svg"'));
  assert.ok(svg.includes('demo &lt;workspace&gt; — Live Arch Lens'));
  assert.ok(svg.includes('<path d="M '));
  assert.ok(svg.includes('OrdersDashboard.tsx'));
  assert.ok(svg.endsWith('</svg>'));
});

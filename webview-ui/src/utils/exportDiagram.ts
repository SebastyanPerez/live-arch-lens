import { Edge, Node } from '@xyflow/react';
import { ArchLayer, ArchNodeData } from '../../../src/shared/types';
import { MODULE_NODE_HEIGHT, MODULE_NODE_WIDTH, NODE_HEIGHT, NODE_WIDTH } from '../layout/dagreLayout';
import { ModuleNodeData } from '../components/ModuleNode';

const LAYER_COLORS: Record<ArchLayer, { stroke: string; fill: string; text: string }> = {
  FRONTEND: { stroke: '#38BDF8', fill: 'rgba(56,189,248,0.14)', text: '#BAE6FD' },
  ENDPOINT: { stroke: '#F59E0B', fill: 'rgba(245,158,11,0.14)', text: '#FDE68A' },
  SERVICE: { stroke: '#A78BFA', fill: 'rgba(167,139,250,0.14)', text: '#DDD6FE' },
  MODEL: { stroke: '#34D399', fill: 'rgba(52,211,153,0.14)', text: '#A7F3D0' },
};

function sanitizeMermaidLabel(raw: string): string {
  return raw.replace(/["`<>]/g, "'").replace(/\s+/g, ' ').trim();
}

function escapeXml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

export function generateMermaidFromElements(
  nodes: Node<ArchNodeData | ModuleNodeData>[],
  edges: Edge[],
  title: string
): string {
  const lines: string[] = [`%% Live Arch Lens — ${sanitizeMermaidLabel(title)}`, 'flowchart LR'];
  const idMap = new Map<string, string>();
  nodes.forEach((n, idx) => idMap.set(n.id, `N${idx}`));

  const byGroup = new Map<string, Node<ArchNodeData | ModuleNodeData>[]>();
  for (const node of nodes) {
    const groupKey =
      node.type === 'moduleNode'
        ? 'MODULES'
        : (node.data as ArchNodeData).layer;
    const list = byGroup.get(groupKey) ?? [];
    list.push(node);
    byGroup.set(groupKey, list);
  }

  const orderedGroups = ['FRONTEND', 'ENDPOINT', 'SERVICE', 'MODEL', 'MODULES'];
  for (const group of orderedGroups) {
    const members = byGroup.get(group);
    if (!members || members.length === 0) {
      continue;
    }
    lines.push(`  subgraph ${group}`);
    for (const node of members) {
      const mId = idMap.get(node.id)!;
      const label =
        node.type === 'moduleNode'
          ? `${(node.data as ModuleNodeData).moduleName} (${(node.data as ModuleNodeData).totalFiles} arch.)`
          : (node.data as ArchNodeData).label;
      lines.push(`    ${mId}["${sanitizeMermaidLabel(label)}"]`);
    }
    lines.push('  end');
  }

  for (const edge of edges) {
    if (edge.hidden) {
      continue;
    }
    const src = idMap.get(edge.source);
    const dst = idMap.get(edge.target);
    if (!src || !dst) {
      continue;
    }
    const edgeMeta = edge.data as { rawLabel?: string } | undefined;
    const rawLabel = (typeof edge.label === 'string' ? edge.label : edgeMeta?.rawLabel) ?? '';
    if (rawLabel.trim().length > 0) {
      lines.push(`  ${src} -->|${sanitizeMermaidLabel(rawLabel)}| ${dst}`);
    } else {
      lines.push(`  ${src} --> ${dst}`);
    }
  }

  return lines.join('\n') + '\n';
}

export function generateSvgFromElements(
  nodes: Node<ArchNodeData | ModuleNodeData>[],
  edges: Edge[],
  title: string
): string {
  if (nodes.length === 0) {
    return `<svg xmlns="http://www.w3.org/2000/svg" width="600" height="160"><rect width="600" height="160" fill="#0B0E14"/><text x="300" y="85" text-anchor="middle" fill="#9FB0C7" font-family="sans-serif" font-size="14">Sin nodos visibles</text></svg>`;
  }

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;

  const boxById = new Map<string, { x: number; y: number; w: number; h: number }>();
  for (const node of nodes) {
    const w = node.type === 'moduleNode' ? MODULE_NODE_WIDTH : NODE_WIDTH;
    const h = node.type === 'moduleNode' ? MODULE_NODE_HEIGHT : NODE_HEIGHT;
    const x = node.position.x;
    const y = node.position.y;
    boxById.set(node.id, { x, y, w, h });
    minX = Math.min(minX, x);
    minY = Math.min(minY, y);
    maxX = Math.max(maxX, x + w);
    maxY = Math.max(maxY, y + h);
  }

  const pad = 48;
  const headerH = 40;
  const viewWidth = Math.max(400, Math.ceil(maxX - minX + pad * 2));
  const viewHeight = Math.max(240, Math.ceil(maxY - minY + pad * 2 + headerH));
  const offsetX = pad - minX;
  const offsetY = pad + headerH - minY;

  const svgParts: string[] = [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${viewWidth}" height="${viewHeight}" viewBox="0 0 ${viewWidth} ${viewHeight}">`,
    `<rect width="${viewWidth}" height="${viewHeight}" fill="#0B0E14"/>`,
    `<text x="24" y="28" fill="#EEF2F8" font-family="-apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif" font-size="14" font-weight="700">${escapeXml(title)} — Live Arch Lens</text>`,
  ];

  // 1. Edges detrás de los nodos
  svgParts.push('<g id="edges">');
  for (const edge of edges) {
    if (edge.hidden) {
      continue;
    }
    const src = boxById.get(edge.source);
    const dst = boxById.get(edge.target);
    if (!src || !dst) {
      continue;
    }
    const sx = src.x + offsetX + src.w;
    const sy = src.y + offsetY + src.h / 2;
    const tx = dst.x + offsetX;
    const ty = dst.y + offsetY + dst.h / 2;
    const dx = Math.max(36, Math.abs(tx - sx) * 0.45);
    const stroke = (edge.style?.stroke as string) || '#64748B';
    const opacity = typeof edge.style?.opacity === 'number' ? edge.style.opacity : 0.65;
    svgParts.push(
      `<path d="M ${sx} ${sy} C ${sx + dx} ${sy}, ${tx - dx} ${ty}, ${tx} ${ty}" fill="none" stroke="${escapeXml(stroke)}" stroke-width="1.6" stroke-opacity="${opacity}"/>`
    );
  }
  svgParts.push('</g>');

  // 2. Nodos encima de los edges
  svgParts.push('<g id="nodes">');
  for (const node of nodes) {
    const box = boxById.get(node.id)!;
    const x = box.x + offsetX;
    const y = box.y + offsetY;
    const isMod = node.type === 'moduleNode';
    const layer: ArchLayer = isMod ? 'FRONTEND' : (node.data as ArchNodeData).layer;
    const colors = isMod
      ? { stroke: '#475569', fill: 'rgba(148,163,184,0.14)', text: '#CBD5E1' }
      : LAYER_COLORS[layer];
    const badgeText = isMod ? 'MÓDULO' : layer;
    const titleText = isMod
      ? (node.data as ModuleNodeData).moduleName
      : (node.data as ArchNodeData).label;
    const subText = isMod
      ? `${(node.data as ModuleNodeData).totalFiles} archivos`
      : (node.data as ArchNodeData).relativePath;

    const clippedTitle = titleText.length > 28 ? `${titleText.slice(0, 27)}…` : titleText;
    const clippedSub = subText.length > 36 ? `…${subText.slice(-35)}` : subText;

    svgParts.push(
      `<g transform="translate(${x}, ${y})">`,
      `  <rect width="${box.w}" height="${box.h}" rx="12" fill="#141A26" stroke="${colors.stroke}" stroke-opacity="0.55" stroke-width="1.2"/>`,
      `  <rect x="12" y="10" width="76" height="18" rx="9" fill="${colors.fill}"/>`,
      `  <text x="20" y="22.5" fill="${colors.text}" font-family="ui-monospace, monospace" font-size="9.5" font-weight="700">${escapeXml(badgeText)}</text>`,
      `  <text x="12" y="48" fill="#EEF2F8" font-family="-apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif" font-size="13" font-weight="700">${escapeXml(clippedTitle)}</text>`,
      `  <text x="12" y="66" fill="#9FB0C7" font-family="ui-monospace, monospace" font-size="10">${escapeXml(clippedSub)}</text>`,
      `</g>`
    );
  }
  svgParts.push('</g>', '</svg>');

  return svgParts.join('\n');
}

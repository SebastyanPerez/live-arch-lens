import { Edge, Node } from '@xyflow/react';
import { ArchLayer, ArchNodeData } from '../../../src/shared/types';
import { LaneBoundaryNodeData } from '../components/LaneBoundaryNode';
import { ModuleNodeData } from '../components/ModuleNode';
import {
  MODULE_NODE_HEIGHT,
  MODULE_NODE_WIDTH,
  NODE_HEIGHT,
  NODE_WIDTH,
} from '../layout/dagreLayout';

type ExportableNode = Node<ArchNodeData | ModuleNodeData | LaneBoundaryNodeData>;

const LAYER_COLORS: Record<
  ArchLayer,
  { stroke: string; fill: string; badgeFill: string; text: string }
> = {
  FRONTEND: {
    stroke: '#22D3EE',
    fill: 'rgba(8, 51, 68, 0.45)',
    badgeFill: 'rgba(34, 211, 238, 0.16)',
    text: '#A5F3FC',
  },
  ENDPOINT: {
    stroke: '#FBBF24',
    fill: 'rgba(120, 53, 15, 0.38)',
    badgeFill: 'rgba(251, 191, 36, 0.16)',
    text: '#FDE68A',
  },
  SERVICE: {
    stroke: '#A78BFA',
    fill: 'rgba(76, 29, 149, 0.40)',
    badgeFill: 'rgba(167, 139, 250, 0.16)',
    text: '#DDD6FE',
  },
  MODEL: {
    stroke: '#34D399',
    fill: 'rgba(6, 78, 59, 0.44)',
    badgeFill: 'rgba(52, 211, 153, 0.16)',
    text: '#A7F3D0',
  },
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
  nodes: ExportableNode[],
  edges: Edge[],
  title: string
): string {
  const contentNodes = nodes.filter((n) => n.type !== 'laneBoundary');
  const lines: string[] = [`%% Live Arch Lens — ${sanitizeMermaidLabel(title)}`, 'flowchart LR'];
  const idMap = new Map<string, string>();
  contentNodes.forEach((n, idx) => idMap.set(n.id, `N${idx}`));

  const byGroup = new Map<string, ExportableNode[]>();
  for (const node of contentNodes) {
    const groupKey =
      node.type === 'moduleNode' ? 'MODULES' : (node.data as ArchNodeData).layer;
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
  nodes: ExportableNode[],
  edges: Edge[],
  title: string
): string {
  const contentNodes = nodes.filter((n) => n.type !== 'laneBoundary');
  const laneNodes = nodes.filter(
    (n): n is Node<LaneBoundaryNodeData> => n.type === 'laneBoundary'
  );

  if (contentNodes.length === 0) {
    return `<svg xmlns="http://www.w3.org/2000/svg" width="600" height="160"><rect width="600" height="160" fill="#020617"/><text x="300" y="85" text-anchor="middle" fill="#94A3B8" font-family="monospace" font-size="13">Sin nodos visibles</text></svg>`;
  }

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;

  const boxById = new Map<string, { x: number; y: number; w: number; h: number }>();
  for (const node of contentNodes) {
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

  for (const lane of laneNodes) {
    minX = Math.min(minX, lane.position.x);
    minY = Math.min(minY, lane.position.y);
    maxX = Math.max(maxX, lane.position.x + lane.data.width);
    maxY = Math.max(maxY, lane.position.y + lane.data.height);
  }

  const pad = 48;
  const headerH = 44;
  const viewWidth = Math.max(480, Math.ceil(maxX - minX + pad * 2));
  const viewHeight = Math.max(260, Math.ceil(maxY - minY + pad * 2 + headerH));
  const offsetX = pad - minX;
  const offsetY = pad + headerH - minY;

  const svgParts: string[] = [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${viewWidth}" height="${viewHeight}" viewBox="0 0 ${viewWidth} ${viewHeight}">`,
    `<defs>`,
    `  <pattern id="arch-grid" width="40" height="40" patternUnits="userSpaceOnUse">`,
    `    <path d="M 40 0 L 0 0 0 40" fill="none" stroke="#1E293B" stroke-width="0.6"/>`,
    `  </pattern>`,
    `  <marker id="arrow-default" markerWidth="10" markerHeight="7" refX="9" refY="3.5" orient="auto">`,
    `    <polygon points="0 0, 10 3.5, 0 7" fill="#64748B"/>`,
    `  </marker>`,
    `  <marker id="arrow-cyan" markerWidth="10" markerHeight="7" refX="9" refY="3.5" orient="auto">`,
    `    <polygon points="0 0, 10 3.5, 0 7" fill="#22D3EE"/>`,
    `  </marker>`,
    `  <marker id="arrow-rose" markerWidth="10" markerHeight="7" refX="9" refY="3.5" orient="auto">`,
    `    <polygon points="0 0, 10 3.5, 0 7" fill="#FB7185"/>`,
    `  </marker>`,
    `</defs>`,
    `<rect width="${viewWidth}" height="${viewHeight}" fill="#020617"/>`,
    `<rect width="${viewWidth}" height="${viewHeight}" fill="url(#arch-grid)"/>`,
    `<text x="24" y="30" fill="#F8FAFC" font-family="'JetBrains Mono', ui-monospace, monospace" font-size="14" font-weight="700">${escapeXml(title)} — Live Arch Lens</text>`,
  ];

  // 1. Bounded Context / Swimlane dashed containers
  if (laneNodes.length > 0) {
    svgParts.push('<g id="boundaries">');
    for (const lane of laneNodes) {
      const lx = lane.position.x + offsetX;
      const ly = lane.position.y + offsetY;
      const colors = LAYER_COLORS[lane.data.layer];
      svgParts.push(
        `<rect x="${lx}" y="${ly}" width="${lane.data.width}" height="${lane.data.height}" rx="12" fill="${colors.stroke}" fill-opacity="0.035" stroke="${colors.stroke}" stroke-opacity="0.42" stroke-width="1" stroke-dasharray="8,4"/>`,
        `<text x="${lx + 14}" y="${ly + 20}" fill="${colors.text}" font-family="'JetBrains Mono', ui-monospace, monospace" font-size="9.5" font-weight="700">${escapeXml(lane.data.title)} (${lane.data.count})</text>`
      );
    }
    svgParts.push('</g>');
  }

  // 2. Edges detrás de las tarjetas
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
    const opacity = typeof edge.style?.opacity === 'number' ? edge.style.opacity : 0.72;
    const dash = edge.style?.strokeDasharray ? ` stroke-dasharray="${escapeXml(String(edge.style.strokeDasharray))}"` : '';
    const markerId =
      stroke.toUpperCase() === '#22D3EE' || stroke.toUpperCase() === '#38BDF8'
        ? 'arrow-cyan'
        : stroke.toUpperCase() === '#FB7185'
          ? 'arrow-rose'
          : 'arrow-default';
    svgParts.push(
      `<path d="M ${sx} ${sy} C ${sx + dx} ${sy}, ${tx - dx} ${ty}, ${tx} ${ty}" fill="none" stroke="${escapeXml(stroke)}" stroke-width="1.6" stroke-opacity="${opacity}"${dash} marker-end="url(#${markerId})"/>`
    );
  }
  svgParts.push('</g>');

  // 3. Nodos con máscara opaca #0F172A + relleno translúcido Jewel-Tone encima
  svgParts.push('<g id="nodes">');
  for (const node of contentNodes) {
    const box = boxById.get(node.id)!;
    const x = box.x + offsetX;
    const y = box.y + offsetY;
    const isMod = node.type === 'moduleNode';
    const arch = node.data as ArchNodeData;
    const layer: ArchLayer = isMod ? 'FRONTEND' : arch.layer;

    let colors = isMod
      ? {
          stroke: '#64748B',
          fill: 'rgba(30, 41, 59, 0.55)',
          badgeFill: 'rgba(148, 163, 184, 0.16)',
          text: '#CBD5E1',
        }
      : LAYER_COLORS[layer];

    if (!isMod && arch.semanticRole === 'AUTH') {
      colors = {
        stroke: '#FB7185',
        fill: 'rgba(136, 19, 55, 0.42)',
        badgeFill: 'rgba(251, 113, 133, 0.18)',
        text: '#FECDD3',
      };
    } else if (!isMod && arch.semanticRole === 'EVENT_BUS') {
      colors = {
        stroke: '#FB923C',
        fill: 'rgba(154, 52, 18, 0.38)',
        badgeFill: 'rgba(251, 146, 60, 0.18)',
        text: '#FED7AA',
      };
    }

    const badgeText = isMod ? 'MÓDULO' : layer;
    const titleText = isMod ? (node.data as ModuleNodeData).moduleName : arch.label;
    const subText = isMod
      ? `${(node.data as ModuleNodeData).totalFiles} archivos`
      : arch.relativePath;
    const techText = !isMod && arch.techStack ? arch.techStack : '';

    const clippedTitle = titleText.length > 26 ? `${titleText.slice(0, 25)}…` : titleText;
    const clippedSub = subText.length > 35 ? `…${subText.slice(-34)}` : subText;

    svgParts.push(
      `<g transform="translate(${x}, ${y})">`,
      `  <rect width="${box.w}" height="${box.h}" rx="10" fill="#0F172A"/>`,
      `  <rect width="${box.w}" height="${box.h}" rx="10" fill="${colors.fill}" stroke="${colors.stroke}" stroke-width="1.5"/>`,
      `  <rect x="12" y="10" width="76" height="18" rx="9" fill="${colors.badgeFill}"/>`,
      `  <text x="20" y="22.5" fill="${colors.text}" font-family="'JetBrains Mono', ui-monospace, monospace" font-size="9.5" font-weight="700">${escapeXml(badgeText)}</text>`,
      techText
        ? `  <text x="${box.w - 12}" y="22" text-anchor="end" fill="#94A3B8" font-family="'JetBrains Mono', ui-monospace, monospace" font-size="9">${escapeXml(techText)}</text>`
        : '',
      `  <text x="12" y="50" fill="#F8FAFC" font-family="-apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif" font-size="13" font-weight="700">${escapeXml(clippedTitle)}</text>`,
      `  <text x="12" y="68" fill="#94A3B8" font-family="'JetBrains Mono', ui-monospace, monospace" font-size="10">${escapeXml(clippedSub)}</text>`,
      `</g>`
    );
  }
  svgParts.push('</g>', '</svg>');

  return svgParts.filter(Boolean).join('\n');
}

/**
 * Genera un Reporte Ejecutivo HTML autónomo (1 solo archivo oscuro con SVG embebido,
 * 3 tarjetas de resumen del código escaneado y exportación directa a SVG/PDF).
 */
export function generateHtmlReportFromElements(
  nodes: ExportableNode[],
  edges: Edge[],
  title: string
): string {
  const svgMarkup = generateSvgFromElements(nodes, edges, title);
  const contentNodes = nodes.filter((n) => n.type !== 'laneBoundary');
  const archNodes = contentNodes
    .filter((n) => n.type === 'archNode')
    .map((n) => n.data as ArchNodeData);

  const detectedStacks = Array.from(
    new Set(archNodes.map((n) => n.techStack).filter(Boolean))
  ).slice(0, 6);
  const subtitle =
    detectedStacks.length > 0
      ? `${detectedStacks.join(' · ')} — ${contentNodes.length} componentes · ${edges.filter((e) => !e.hidden).length} conexiones`
      : `${contentNodes.length} componentes visualizados · ${edges.filter((e) => !e.hidden).length} flujos activos`;

  const entryItems = archNodes
    .filter((n) => n.layer === 'FRONTEND' || n.layer === 'ENDPOINT')
    .slice(0, 5)
    .map((n) =>
      n.routes && n.routes.length > 0
        ? `${n.label} (${n.routes[0].method} ${n.routes[0].rawPath})`
        : `${n.label} [${n.techStack ?? n.layer}]`
    );

  const serviceItems = archNodes
    .filter((n) => n.layer === 'SERVICE')
    .slice(0, 5)
    .map((n) => {
      const role = n.semanticRole === 'AUTH' ? ' · AUTH' : n.semanticRole === 'EVENT_BUS' ? ' · BUS' : '';
      return `${n.label} (${n.moduleName}${role})`;
    });

  const modelItems = archNodes
    .filter((n) => n.layer === 'MODEL')
    .slice(0, 5)
    .map((n) =>
      n.fields && n.fields.length > 0
        ? `${n.label} — ${n.fields
            .slice(0, 3)
            .map((f) => f.name)
            .join(', ')}`
        : `${n.label} [${n.techStack ?? 'Model'}]`
    );

  const renderList = (items: string[], fallback: string) =>
    (items.length > 0 ? items : [fallback])
      .map((item) => `<li>• ${escapeXml(item)}</li>`)
      .join('\n          ');

  const timestamp = new Date().toISOString().slice(0, 16).replace('T', ' ');

  return `<!DOCTYPE html>
<html lang="es">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escapeXml(title)} — Architecture Report</title>
  <style>
    * { margin: 0; padding: 0; box-sizing: border-box; }
    body {
      font-family: 'JetBrains Mono', ui-monospace, SFMono-Regular, 'Cascadia Code', Consolas, monospace;
      background: #020617;
      color: #F8FAFC;
      min-height: 100vh;
      padding: 2rem;
    }
    .container { max-width: 1280px; margin: 0 auto; }
    .header { margin-bottom: 1.5rem; }
    .header-row { display: flex; align-items: center; gap: 0.85rem; margin-bottom: 0.4rem; }
    .pulse-dot {
      width: 11px; height: 11px; border-radius: 50%;
      background: #22D3EE;
      box-shadow: 0 0 12px rgba(34, 211, 238, 0.7);
      animation: pulse 2s infinite;
    }
    @keyframes pulse { 0%, 100% { opacity: 1; } 50% { opacity: 0.45; } }
    h1 { font-size: 1.45rem; font-weight: 700; letter-spacing: -0.025em; }
    .subtitle { color: #94A3B8; font-size: 0.82rem; margin-left: 1.55rem; }
    .toolbar { display: flex; gap: 0.5rem; margin-left: auto; align-items: center; }
    .toolbar button {
      background: rgba(30, 41, 59, 0.85);
      border: 1px solid #334155;
      color: #CBD5E1;
      padding: 0.38rem 0.75rem;
      border-radius: 0.4rem;
      font-family: inherit;
      font-size: 0.75rem;
      cursor: pointer;
    }
    .toolbar button:hover { background: rgba(51, 65, 85, 0.9); color: #FFFFFF; border-color: #22D3EE; }
    .diagram-container {
      background: rgba(15, 23, 42, 0.55);
      border-radius: 1rem;
      border: 1px solid #1E293B;
      padding: 1.25rem;
      overflow-x: auto;
    }
    .diagram-container svg { width: 100%; height: auto; min-width: 780px; display: block; border-radius: 0.65rem; }
    .cards {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(280px, 1fr));
      gap: 1rem;
      margin-top: 1.5rem;
    }
    .card {
      background: rgba(15, 23, 42, 0.55);
      border-radius: 0.75rem;
      border: 1px solid #1E293B;
      padding: 1.15rem;
    }
    .card-header { display: flex; align-items: center; gap: 0.5rem; margin-bottom: 0.7rem; }
    .card-dot { width: 8px; height: 8px; border-radius: 50%; }
    .card-dot.cyan { background: #22D3EE; }
    .card-dot.violet { background: #A78BFA; }
    .card-dot.emerald { background: #34D399; }
    .card h3 { font-size: 0.85rem; font-weight: 600; color: #F1F5F9; }
    .card ul { list-style: none; color: #94A3B8; font-size: 0.75rem; line-height: 1.55; }
    .card li { margin-bottom: 0.3rem; word-break: break-word; }
    .footer { text-align: center; margin-top: 1.5rem; color: #475569; font-size: 0.73rem; }
    @media print {
      body { background: #020617; -webkit-print-color-adjust: exact; print-color-adjust: exact; padding: 0.5rem; }
      .toolbar { display: none !important; }
    }
  </style>
</head>
<body>
  <div class="container">
    <header class="header">
      <div class="header-row">
        <div class="pulse-dot"></div>
        <h1>${escapeXml(title)} — Architecture</h1>
        <div class="toolbar">
          <button type="button" onclick="downloadInlineSvg()">SVG</button>
          <button type="button" onclick="window.print()">PDF / Print</button>
        </div>
      </div>
      <p class="subtitle">${escapeXml(subtitle)}</p>
    </header>

    <section class="diagram-container" id="svg-host">
      ${svgMarkup}
    </section>

    <section class="cards">
      <div class="card">
        <div class="card-header">
          <div class="card-dot cyan"></div>
          <h3>Frontend &amp; API Entrypoints</h3>
        </div>
        <ul>
          ${renderList(entryItems, 'Vista enfocada en capas internas o módulos agrupados')}
        </ul>
      </div>

      <div class="card">
        <div class="card-header">
          <div class="card-dot violet"></div>
          <h3>Business Services &amp; Security</h3>
        </div>
        <ul>
          ${renderList(serviceItems, 'Sin servicios individuales en el filtro actual')}
        </ul>
      </div>

      <div class="card">
        <div class="card-header">
          <div class="card-dot emerald"></div>
          <h3>Data Models &amp; Storage</h3>
        </div>
        <ul>
          ${renderList(modelItems, 'Sin modelos de datos en el filtro actual')}
        </ul>
      </div>
    </section>

    <p class="footer">
      Generated by Live Arch Lens • ${escapeXml(timestamp)} UTC
    </p>
  </div>
  <script>
    function downloadInlineSvg() {
      var svg = document.querySelector('#svg-host svg');
      if (!svg) return;
      var blob = new Blob([svg.outerHTML], { type: 'image/svg+xml;charset=utf-8' });
      var url = URL.createObjectURL(blob);
      var a = document.createElement('a');
      a.href = url;
      a.download = 'architecture.svg';
      a.click();
      URL.revokeObjectURL(url);
    }
  </script>
</body>
</html>`;
}

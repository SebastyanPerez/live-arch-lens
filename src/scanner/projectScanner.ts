import * as fs from 'fs/promises';
import * as path from 'path';
import {
  ArchEdgeData,
  ArchGraphPayload,
  ArchLayer,
  ArchNodeData,
  ChangeKind,
  EndpointRouteRef,
  HttpCallRef,
} from '../shared/types';

/** Ventana de tiempo (30s) para el "Agent Activity Pulse" */
export const RECENT_ACTIVITY_WINDOW_MS = 30_000;

const IGNORED_DIRS = new Set([
  'node_modules',
  '.git',
  'dist',
  'build',
  '.venv',
  'venv',
  '__pycache__',
  'target',
  '.next',
  'out',
  'coverage',
  '.turbo',
  '.idea',
  '.vscode',
]);

const SUPPORTED_EXTENSIONS = new Set([
  '.ts',
  '.tsx',
  '.js',
  '.jsx',
  '.py',
  '.java',
  '.prisma',
  '.sql',
]);

const IGNORED_FILE_SUFFIXES = ['.d.ts', '.min.js', '.bundle.js', '.spec.ts', '.test.ts', '.spec.tsx', '.test.tsx'];

interface ParsedFileRecord {
  node: ArchNodeData;
  content: string;
  ext: string;
  baseNameNoExt: string;
  importSpecifiers: string[];
  referencedTokens: Set<string>;
}

/**
 * Expresiones regulares estructuradas por dominio semántico
 */
const REGEX_PATTERNS = {
  // Llamadas HTTP en Frontend (fetch, axios, apiClient)
  fetchCall: /\bfetch\s*\(\s*[`'"]([^`'"]+)[`'"]\s*(?:,\s*\{[\s\S]{0,180}?method\s*:\s*['"]([A-Za-z]+)['"])?/g,
  axiosMethodCall: /\b(?:axios|api|http|client)\s*\.\s*(get|post|put|delete|patch)\s*(?:<[^>]+>)?\s*\(\s*[`'"]([^`'"]+)[`'"]/gi,
  axiosConfigCall: /\baxios\s*\(\s*\{[\s\S]{0,200}?url\s*:\s*[`'"]([^`'"]+)[`'"][\s\S]{0,200}?(?:method\s*:\s*['"]([A-Za-z]+)['"])?/gi,

  // Endpoints Backend: Express / Fastify / Koa / Hono
  expressRoute: /\b(?:router|app|server|api)\s*\.\s*(get|post|put|delete|patch)\s*\(\s*[`'"]([^`'"]+)[`'"]/gi,
  // Next.js App Router (route.ts)
  nextRouteHandler: /\bexport\s+(?:async\s+)?function\s+(GET|POST|PUT|DELETE|PATCH)\s*\(/g,
  // NestJS Controllers & Decorators
  nestController: /@Controller\s*\(\s*(?:[`'"]([^`'"]*)[`'"])?\s*\)/,
  nestMethod: /@(Get|Post|Put|Delete|Patch)\s*\(\s*(?:[`'"]([^`'"]*)[`'"])?\s*\)/g,
  // Spring Boot (Java)
  springRequestMapping: /@(?:RestController|Controller|RequestMapping)\b(?:[\s\S]{0,80}?@RequestMapping\s*\(\s*(?:value\s*=\s*)?"([^"]+)")?/,
  springMethodMapping: /@(Get|Post|Put|Delete|Patch)Mapping\s*(?:\(\s*(?:value\s*=\s*|path\s*=\s*)?"([^"]*)"\s*\))?/g,
  // FastAPI / Flask (Python)
  pythonFastApiRoute: /@(?:app|router|api|bp)\s*\.\s*(get|post|put|delete|patch)\s*\(\s*['"]([^'"]+)['"]/gi,
  pythonFlaskRoute: /@(?:app|bp|blueprint)\s*\.\s*route\s*\(\s*['"]([^'"]+)['"](?:[\s\S]{0,80}?methods\s*=\s*\[\s*['"]([A-Za-z]+)['"])?/gi,

  // Servicios / Lógica de Negocio
  serviceDecorators: /@(?:Service|Injectable|Component)\b/,
  classOrFunctionDecl:
    /(?:export\s+(?:default\s+)?)?(?:abstract\s+)?(?:class|function|interface)\s+([A-Za-z0-9_]+)|(?:export\s+)?const\s+([A-Za-z0-9_]+)\s*=\s*(?:async\s*)?\(|^\s*(?:async\s+)?def\s+([A-Za-z0-9_]+)\s*\(|^\s*class\s+([A-Za-z0-9_]+)/gm,

  // Modelos / Base de datos
  ormEntityDecorators: /@(?:Entity|Table|Document|Schema)\b/,
  typeormColumn: /@(?:PrimaryGeneratedColumn|PrimaryColumn|Column|ManyToOne|OneToMany)\b/,
  pythonOrmModel: /\bclass\s+([A-Za-z0-9_]+)\s*\(\s*(?:Base|BaseModel|SQLModel|db\.Model|Model|Document)\s*\)/,
  pythonSqlAlchemyTable: /__tablename__\s*=\s*['"]([^'"]+)['"]/,
  prismaModel: /^\s*model\s+([A-Za-z0-9_]+)\s*\{/gm,
  sqlCreateTable: /\bCREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?[`"']?([A-Za-z0-9_]+)[`"']?/gi,
  drizzleOrMongooseSchema: /\b(?:pgTable|mysqlTable|sqliteTable|new\s+(?:mongoose\.)?Schema)\s*\(\s*['"]([^'"]+)['"]/,

  // React / Frontend signals
  reactImportOrHook: /\bfrom\s+['"]react['"]|\buse(?:State|Effect|Memo|Callback|Ref|Context|Reducer|Query|Mutation)\s*\(/,
  jsxTag: /<[A-Z][A-Za-z0-9_.]*\b|<div\b|<section\b|<main\b|<button\b|<form\b/,

  // Imports y dependencias entre módulos
  esImport: /\bimport\s+(?:type\s+)?(?:[\s\S]*?\s+from\s+)?['"]([^'"]+)['"]|\brequire\s*\(\s*['"]([^'"]+)['"]\s*\)/g,
  pythonFromImport: /^\s*from\s+([A-Za-z0-9_.]+)\s+import\s+([^\n#]+)/gm,
  pythonDirectImport: /^\s*import\s+([A-Za-z0-9_.]+)/gm,
  javaImport: /^\s*import\s+(?:static\s+)?([A-Za-z0-9_.]+)\s*;/gm,
  javaFieldInjection: /\b(?:private|protected|public)\s+(?:final\s+)?([A-Z][A-Za-z0-9_]+)\s+[a-z][A-Za-z0-9_]*\s*;/g,
  tsConstructorInjection: /\b(?:private|public|protected|readonly)\s+[a-z][A-Za-z0-9_]*\s*:\s*([A-Z][A-Za-z0-9_]+)/g,
};

/**
 * Registro en memoria de eventos recientes del FileSystemWatcher
 * para distinguir entre "Nuevo" (created) y "Editado" (modified).
 */
export class ActivityTracker {
  private readonly events = new Map<string, { timestamp: number; kind: 'created' | 'modified' }>();

  public record(filePath: string, kind: 'created' | 'modified', timestamp = Date.now()): void {
    const normalized = path.normalize(filePath);
    const existing = this.events.get(normalized);
    // Si fue creado recientemente (<30s), preservar 'created' aunque luego se guarde contenido
    if (existing && existing.kind === 'created' && timestamp - existing.timestamp <= RECENT_ACTIVITY_WINDOW_MS) {
      this.events.set(normalized, { timestamp, kind: 'created' });
      return;
    }
    this.events.set(normalized, { timestamp, kind });
  }

  public remove(filePath: string): void {
    this.events.delete(path.normalize(filePath));
  }

  public resolveState(filePath: string, statMtimeMs: number, now = Date.now()): {
    lastModified: number;
    recentlyModified: boolean;
    changeKind: ChangeKind;
  } {
    const normalized = path.normalize(filePath);
    const tracked = this.events.get(normalized);
    const effectiveTimestamp = tracked ? Math.max(tracked.timestamp, statMtimeMs) : statMtimeMs;
    const isRecent = now - effectiveTimestamp <= RECENT_ACTIVITY_WINDOW_MS;

    if (!isRecent) {
      if (tracked) {
        this.events.delete(normalized);
      }
      return {
        lastModified: effectiveTimestamp,
        recentlyModified: false,
        changeKind: 'idle',
      };
    }

    return {
      lastModified: effectiveTimestamp,
      recentlyModified: true,
      changeKind: tracked?.kind ?? 'modified',
    };
  }

  public hasActiveRecentNodes(now = Date.now()): boolean {
    for (const [key, entry] of this.events.entries()) {
      if (now - entry.timestamp <= RECENT_ACTIVITY_WINDOW_MS) {
        return true;
      }
      this.events.delete(key);
    }
    return false;
  }
}

export function isIgnoredPath(filePath: string): boolean {
  const parts = filePath.split(/[\\/]/);
  if (parts.some((segment) => IGNORED_DIRS.has(segment))) {
    return true;
  }
  const lower = filePath.toLowerCase();
  if (IGNORED_FILE_SUFFIXES.some((suffix) => lower.endsWith(suffix))) {
    return true;
  }
  const ext = path.extname(lower);
  return ext !== '' && !SUPPORTED_EXTENSIONS.has(ext);
}

/**
 * Calcula el número de línea (1-based) para un índice de carácter dentro del archivo.
 */
function getLineNumberAt(content: string, index: number): number {
  if (index <= 0) {
    return 1;
  }
  let line = 1;
  const limit = Math.min(index, content.length);
  for (let i = 0; i < limit; i++) {
    if (content.charCodeAt(i) === 10) {
      line++;
    }
  }
  return line;
}

/**
 * Normaliza rutas HTTP para emparejar llamadas Frontend con Endpoints Backend:
 * Ej: "https://localhost:3000/api/orders/${orderId}?full=true" -> "/api/orders/:param"
 *     "/api/orders/{id}" -> "/api/orders/:param"
 *     "/orders/<int:id>/" -> "/orders/:param"
 */
export function normalizeHttpRoute(rawRoute: string): string {
  let clean = rawRoute.trim();
  // Remover protocolo y host si existe
  clean = clean.replace(/^https?:\/\/[^/]+/i, '');
  // Remover variables de entorno al inicio tipo ${API_URL}/orders
  clean = clean.replace(/^\$\{[^}]+\}/, '');
  // Remover query string y hash
  clean = clean.split('?')[0].split('#')[0];

  if (!clean.startsWith('/')) {
    clean = '/' + clean;
  }

  const segments = clean
    .split('/')
    .filter((seg) => seg.length > 0)
    .map((seg) => {
      if (
        seg.startsWith(':') ||
        /^\$\{.+\}$/.test(seg) ||
        /^\{.+\}$/.test(seg) ||
        /^<.+>$/.test(seg) ||
        /^\[.+\]$/.test(seg) ||
        /^\d+$/.test(seg)
      ) {
        return ':param';
      }
      return seg.toLowerCase();
    });

  return '/' + segments.join('/');
}

function joinRoutePaths(prefix: string, subPath: string): string {
  const a = prefix.trim().replace(/\/+$/, '');
  const b = subPath.trim().replace(/^\/+/, '');
  const combined = [a, b].filter(Boolean).join('/');
  return combined.startsWith('/') ? combined : '/' + combined;
}

export class ProjectScanner {
  constructor(private readonly activityTracker: ActivityTracker) {}

  public async scanWorkspace(rawWorkspaceRoot: string): Promise<ArchGraphPayload> {
    const workspaceRoot = path.resolve(rawWorkspaceRoot);
    const startedAt = Date.now();
    const candidateFiles: string[] = [];

    await this.collectFiles(workspaceRoot, candidateFiles);

    const parsedRecords: ParsedFileRecord[] = [];
    const now = Date.now();

    await Promise.all(
      candidateFiles.map(async (absPath) => {
        try {
          const [stat, content] = await Promise.all([
            fs.stat(absPath),
            fs.readFile(absPath, 'utf8'),
          ]);
          // Ignorar archivos excesivamente grandes (> 512 KB) para mantener latencia sub-50ms
          if (stat.size > 512 * 1024) {
            return;
          }

          const record = this.analyzeFile(workspaceRoot, absPath, content, stat.mtimeMs, now);
          if (record) {
            parsedRecords.push(record);
          }
        } catch {
          // Ignorar archivos bloqueados o borrados durante el escaneo concurrente
        }
      })
    );

    // Orden determinista por capa y ruta relativa
    parsedRecords.sort((a, b) => a.node.relativePath.localeCompare(b.node.relativePath));

    // Reclasificación contextual: si un archivo neutro/utilitario es importado directamente por un ENDPOINT
    // y no fue clasificado previamente, ya se habrá filtrado; si un módulo está conectado, resolvemos las aristas.
    const edges = this.extractEdges(workspaceRoot, parsedRecords);

    const nodes = parsedRecords.map((r) => r.node);
    const scanDurationMs = Date.now() - startedAt;

    return {
      workspaceName: path.basename(workspaceRoot),
      scannedAt: Date.now(),
      scanDurationMs,
      totalFilesScanned: candidateFiles.length,
      nodes,
      edges,
    };
  }

  private async collectFiles(dirPath: string, results: string[]): Promise<void> {
    let entries;
    try {
      entries = await fs.readdir(dirPath, { withFileTypes: true });
    } catch {
      return;
    }

    for (const entry of entries) {
      if (entry.name.startsWith('.') && entry.name !== '.env') {
        if (IGNORED_DIRS.has(entry.name) || entry.isDirectory()) {
          continue;
        }
      }
      if (IGNORED_DIRS.has(entry.name)) {
        continue;
      }

      const fullPath = path.join(dirPath, entry.name);

      if (entry.isDirectory()) {
        await this.collectFiles(fullPath, results);
      } else if (entry.isFile()) {
        const lowerName = entry.name.toLowerCase();
        if (IGNORED_FILE_SUFFIXES.some((s) => lowerName.endsWith(s))) {
          continue;
        }
        const ext = path.extname(lowerName);
        if (SUPPORTED_EXTENSIONS.has(ext)) {
          results.push(fullPath);
        }
      }
    }
  }

  private analyzeFile(
    workspaceRoot: string,
    absPath: string,
    content: string,
    mtimeMs: number,
    now: number
  ): ParsedFileRecord | null {
    const ext = path.extname(absPath).toLowerCase();
    const relativePath = path.relative(workspaceRoot, absPath).split(path.sep).join('/');
    const lowerRel = relativePath.toLowerCase();
    const baseName = path.basename(absPath);
    const baseNameNoExt = path.basename(absPath, ext);

    // Extraer llamadas HTTP salientes (Frontend / Clientes)
    const httpCalls = this.extractHttpCalls(content);

    // Extraer rutas de API declaradas (Endpoints)
    const routes = this.extractEndpointRoutes(content, relativePath, ext);

    // Extraer símbolos declarados (clases, funciones, modelos, tablas)
    const { symbols, primaryLine } = this.extractSymbols(content, ext);

    // Clasificar capa arquitectónica
    const classification = this.classifyLayer({
      ext,
      lowerRel,
      baseNameNoExt,
      content,
      httpCalls,
      routes,
    });

    if (!classification) {
      return null;
    }

    const { layer, lineNumber: layerLine, summary } = classification;
    const effectiveLine = layerLine ?? primaryLine ?? 1;

    const activity = this.activityTracker.resolveState(absPath, mtimeMs, now);
    const label = this.buildNodeLabel(baseName, baseNameNoExt, ext, symbols, layer);

    const importSpecifiers = this.extractImports(content, ext);
    const referencedTokens = this.extractIdentifierTokens(content);

    const node: ArchNodeData = {
      id: relativePath,
      label,
      layer,
      filePath: absPath,
      relativePath,
      lineNumber: effectiveLine,
      lastModified: activity.lastModified,
      recentlyModified: activity.recentlyModified,
      changeKind: activity.changeKind,
      summary,
      routes: routes.length > 0 ? routes : undefined,
      httpCalls: httpCalls.length > 0 ? httpCalls : undefined,
      symbols: symbols.length > 0 ? symbols.slice(0, 6) : undefined,
    };

    return {
      node,
      content,
      ext,
      baseNameNoExt,
      importSpecifiers,
      referencedTokens,
    };
  }

  private extractHttpCalls(content: string): HttpCallRef[] {
    const calls: HttpCallRef[] = [];
    const seen = new Set<string>();

    const pushCall = (method: string, rawPath: string, index: number) => {
      if (!rawPath || (!rawPath.includes('/') && !rawPath.startsWith('http'))) {
        return;
      }
      const upperMethod = (method || 'GET').toUpperCase();
      const normalizedPath = normalizeHttpRoute(rawPath);
      const key = `${upperMethod}:${normalizedPath}`;
      if (seen.has(key)) {
        return;
      }
      seen.add(key);
      calls.push({
        method: upperMethod,
        rawPath,
        normalizedPath,
        lineNumber: getLineNumberAt(content, index),
      });
    };

    let match: RegExpExecArray | null;

    const fetchRe = new RegExp(REGEX_PATTERNS.fetchCall.source, 'g');
    while ((match = fetchRe.exec(content)) !== null) {
      pushCall(match[2] || 'GET', match[1], match.index);
    }

    const axiosMethodRe = new RegExp(REGEX_PATTERNS.axiosMethodCall.source, 'gi');
    while ((match = axiosMethodRe.exec(content)) !== null) {
      pushCall(match[1], match[2], match.index);
    }

    const axiosCfgRe = new RegExp(REGEX_PATTERNS.axiosConfigCall.source, 'gi');
    while ((match = axiosCfgRe.exec(content)) !== null) {
      pushCall(match[2] || 'GET', match[1], match.index);
    }

    return calls;
  }

  private extractEndpointRoutes(content: string, relativePath: string, ext: string): EndpointRouteRef[] {
    const routes: EndpointRouteRef[] = [];
    const seen = new Set<string>();

    const addRoute = (method: string, rawPath: string, index: number) => {
      const upper = method.toUpperCase();
      const normalizedPath = normalizeHttpRoute(rawPath || '/');
      const key = `${upper}:${normalizedPath}`;
      if (seen.has(key)) {
        return;
      }
      seen.add(key);
      routes.push({
        method: upper,
        rawPath: rawPath || '/',
        normalizedPath,
        lineNumber: getLineNumberAt(content, index),
      });
    };

    let match: RegExpExecArray | null;

    // 1. Express / Router (JS/TS)
    if (ext === '.ts' || ext === '.js') {
      const expressRe = new RegExp(REGEX_PATTERNS.expressRoute.source, 'gi');
      while ((match = expressRe.exec(content)) !== null) {
        addRoute(match[1], match[2], match.index);
      }

      // Next.js App Router: app/api/.../route.ts
      if (/\/route\.(ts|js)$/.test(relativePath)) {
        const routeFromPath = this.inferNextJsRouteFromPath(relativePath);
        const nextRe = new RegExp(REGEX_PATTERNS.nextRouteHandler.source, 'g');
        while ((match = nextRe.exec(content)) !== null) {
          addRoute(match[1], routeFromPath, match.index);
        }
      }

      // NestJS Controllers
      const nestCtrl = REGEX_PATTERNS.nestController.exec(content);
      if (nestCtrl) {
        const prefix = nestCtrl[1] ? `/${nestCtrl[1]}` : '';
        const nestMethodRe = new RegExp(REGEX_PATTERNS.nestMethod.source, 'g');
        while ((match = nestMethodRe.exec(content)) !== null) {
          const full = joinRoutePaths(prefix, match[2] || '');
          addRoute(match[1], full, match.index);
        }
      }
    }

    // 2. Spring Boot (Java)
    if (ext === '.java') {
      const springCtrl = REGEX_PATTERNS.springRequestMapping.exec(content);
      if (springCtrl || /@(?:Get|Post|Put|Delete|Patch)Mapping\b/.test(content)) {
        const basePrefix = springCtrl?.[1] || '';
        const springMethodRe = new RegExp(REGEX_PATTERNS.springMethodMapping.source, 'g');
        while ((match = springMethodRe.exec(content)) !== null) {
          const full = joinRoutePaths(basePrefix, match[2] || '');
          addRoute(match[1], full, match.index);
        }
      }
    }

    // 3. FastAPI / Flask (Python)
    if (ext === '.py') {
      const fastApiRe = new RegExp(REGEX_PATTERNS.pythonFastApiRoute.source, 'gi');
      while ((match = fastApiRe.exec(content)) !== null) {
        addRoute(match[1], match[2], match.index);
      }

      const flaskRe = new RegExp(REGEX_PATTERNS.pythonFlaskRoute.source, 'gi');
      while ((match = flaskRe.exec(content)) !== null) {
        addRoute(match[2] || 'GET', match[1], match.index);
      }
    }

    return routes;
  }

  private inferNextJsRouteFromPath(relativePath: string): string {
    const normalized = relativePath.replace(/^src\//, '').replace(/^app\//, '');
    const withoutFile = normalized.replace(/\/route\.(ts|js)$/, '');
    return '/' + withoutFile;
  }

  private extractSymbols(content: string, ext: string): { symbols: string[]; primaryLine: number | null } {
    const symbols: string[] = [];
    let primaryLine: number | null = null;
    let match: RegExpExecArray | null;

    if (ext === '.prisma') {
      const prismaRe = new RegExp(REGEX_PATTERNS.prismaModel.source, 'gm');
      while ((match = prismaRe.exec(content)) !== null) {
        symbols.push(match[1]);
        if (primaryLine === null) {
          primaryLine = getLineNumberAt(content, match.index);
        }
      }
      return { symbols, primaryLine };
    }

    if (ext === '.sql') {
      const sqlRe = new RegExp(REGEX_PATTERNS.sqlCreateTable.source, 'gi');
      while ((match = sqlRe.exec(content)) !== null) {
        symbols.push(match[1]);
        if (primaryLine === null) {
          primaryLine = getLineNumberAt(content, match.index);
        }
      }
      return { symbols, primaryLine };
    }

    const declRe = new RegExp(REGEX_PATTERNS.classOrFunctionDecl.source, 'gm');
    while ((match = declRe.exec(content)) !== null) {
      const sym = match[1] || match[2] || match[3] || match[4];
      if (sym && !symbols.includes(sym)) {
        symbols.push(sym);
        if (primaryLine === null) {
          primaryLine = getLineNumberAt(content, match.index);
        }
      }
    }

    return { symbols, primaryLine };
  }

  private classifyLayer(params: {
    ext: string;
    lowerRel: string;
    baseNameNoExt: string;
    content: string;
    httpCalls: HttpCallRef[];
    routes: EndpointRouteRef[];
  }): { layer: ArchLayer; lineNumber?: number; summary: string } | null {
    const { ext, lowerRel, baseNameNoExt, content, httpCalls, routes } = params;
    const lowerBase = baseNameNoExt.toLowerCase();

    // 1. MODEL: SQL, Prisma, Entidades ORM, Schemas Pydantic / SQLAlchemy / TypeORM / Mongoose
    if (ext === '.sql' || ext === '.prisma') {
      const sqlMatch = new RegExp(REGEX_PATTERNS.sqlCreateTable.source, 'i').exec(content);
      const prismaMatch = new RegExp(REGEX_PATTERNS.prismaModel.source, 'm').exec(content);
      const idx = sqlMatch?.index ?? prismaMatch?.index ?? 0;
      return {
        layer: 'MODEL',
        lineNumber: getLineNumberAt(content, idx),
        summary: ext === '.prisma' ? 'Prisma Schema' : 'SQL Schema',
      };
    }

    const entityMatch =
      REGEX_PATTERNS.ormEntityDecorators.exec(content) ??
      REGEX_PATTERNS.typeormColumn.exec(content) ??
      REGEX_PATTERNS.pythonOrmModel.exec(content) ??
      REGEX_PATTERNS.pythonSqlAlchemyTable.exec(content) ??
      REGEX_PATTERNS.drizzleOrMongooseSchema.exec(content);

    if (
      entityMatch ||
      /(?:^|\/)(?:models|entities|schemas|domain|db|database)\//.test(lowerRel) ||
      /(?:model|entity|schema|table)$/i.test(baseNameNoExt)
    ) {
      return {
        layer: 'MODEL',
        lineNumber: entityMatch ? getLineNumberAt(content, entityMatch.index) : undefined,
        summary: 'Data Model / Entity',
      };
    }

    // 2. ENDPOINT: Rutas HTTP declaradas o controladores API
    if (
      routes.length > 0 ||
      /(?:controller|router|routes|endpoint|handler)$/i.test(baseNameNoExt) ||
      /(?:^|\/)(?:controllers|routes|routers|endpoints|api)\//.test(lowerRel)
    ) {
      // Excluir clientes HTTP de frontend ubicados en `src/api/client.ts` que solo hacen fetch/axios
      const looksLikeFrontendApiClient =
        routes.length === 0 &&
        httpCalls.length > 0 &&
        !/@(?:RestController|Controller)\b/.test(content);

      if (!looksLikeFrontendApiClient) {
        const routeSummary =
          routes.length > 0
            ? routes
                .slice(0, 2)
                .map((r) => `${r.method} ${r.rawPath}`)
                .join(' · ')
            : 'API Controller';
        return {
          layer: 'ENDPOINT',
          lineNumber: routes[0]?.lineNumber,
          summary: routeSummary,
        };
      }
    }

    // 3. SERVICE: Clases *Service, *_service.py, repositorios, casos de uso, lógica de negocio (prioridad sobre clientes genéricos .ts)
    const serviceDecoratorMatch = REGEX_PATTERNS.serviceDecorators.exec(content);
    if (
      ext !== '.tsx' &&
      ext !== '.jsx' &&
      (serviceDecoratorMatch ||
        /(?:service|usecase|repository|manager|provider|processor|engine|worker)$/i.test(baseNameNoExt) ||
        /_(?:service|usecase|repo|repository|manager|engine)$/.test(lowerBase) ||
        /(?:^|\/)(?:services|usecases|repositories|business|core|logic)\//.test(lowerRel))
    ) {
      return {
        layer: 'SERVICE',
        lineNumber: serviceDecoratorMatch ? getLineNumberAt(content, serviceDecoratorMatch.index) : undefined,
        summary: 'Business Logic / Service',
      };
    }

    // 4. FRONTEND: Componentes React (.tsx/.jsx), hooks, vistas, o módulos cliente con fetch/axios
    if (
      ext === '.tsx' ||
      ext === '.jsx' ||
      REGEX_PATTERNS.reactImportOrHook.test(content) ||
      (ext === '.js' && REGEX_PATTERNS.jsxTag.test(content)) ||
      /(?:^|\/)(?:components|pages|views|screens|hooks|frontend|client|ui)\//.test(lowerRel) ||
      httpCalls.length > 0
    ) {
      const callSummary =
        httpCalls.length > 0
          ? `${httpCalls.length} HTTP call${httpCalls.length > 1 ? 's' : ''} (${httpCalls[0].method} ${httpCalls[0].normalizedPath})`
          : ext === '.tsx' || ext === '.jsx'
            ? 'React Component'
            : 'Frontend Client';

      return {
        layer: 'FRONTEND',
        lineNumber: httpCalls[0]?.lineNumber,
        summary: callSummary,
      };
    }

    return null;
  }

  private buildNodeLabel(
    baseName: string,
    baseNameNoExt: string,
    ext: string,
    symbols: string[],
    layer: ArchLayer
  ): string {
    if ((ext === '.prisma' || ext === '.sql') && symbols.length > 0) {
      return symbols.length === 1 ? `${symbols[0]} (${baseName})` : `${baseName} (${symbols.length} models)`;
    }
    if (baseNameNoExt === 'index' || baseNameNoExt === 'route' || baseNameNoExt === '__init__') {
      return symbols[0] ? `${symbols[0]} (${baseName})` : baseName;
    }
    if (layer === 'SERVICE' || layer === 'MODEL' || layer === 'ENDPOINT') {
      const primaryClass = symbols.find((s) => /^[A-Z]/.test(s));
      if (primaryClass && primaryClass.toLowerCase() === baseNameNoExt.replace(/[_-]/g, '').toLowerCase()) {
        return primaryClass;
      }
    }
    return baseName;
  }

  private extractImports(content: string, ext: string): string[] {
    const specs: string[] = [];
    let match: RegExpExecArray | null;

    if (ext === '.ts' || ext === '.tsx' || ext === '.js' || ext === '.jsx') {
      const esRe = new RegExp(REGEX_PATTERNS.esImport.source, 'g');
      while ((match = esRe.exec(content)) !== null) {
        const target = match[1] || match[2];
        if (target) {
          specs.push(target);
        }
      }
    } else if (ext === '.py') {
      const pyFromRe = new RegExp(REGEX_PATTERNS.pythonFromImport.source, 'gm');
      while ((match = pyFromRe.exec(content)) !== null) {
        specs.push(match[1]);
        const importedNames = match[2]
          .split(',')
          .map((part) => part.trim().split(/\s+as\s+/)[0].trim())
          .filter(Boolean);
        for (const item of importedNames) {
          specs.push(`${match[1]}.${item}`);
        }
      }
      const pyImpRe = new RegExp(REGEX_PATTERNS.pythonDirectImport.source, 'gm');
      while ((match = pyImpRe.exec(content)) !== null) {
        specs.push(match[1]);
      }
    } else if (ext === '.java') {
      const javaRe = new RegExp(REGEX_PATTERNS.javaImport.source, 'gm');
      while ((match = javaRe.exec(content)) !== null) {
        specs.push(match[1]);
      }
    }

    return specs;
  }

  private extractIdentifierTokens(content: string): Set<string> {
    const tokens = new Set<string>();
    const matches = content.match(/\b[A-Za-z_][A-Za-z0-9_]{2,}\b/g);
    if (matches) {
      for (const token of matches) {
        tokens.add(token);
      }
    }
    return tokens;
  }

  private extractEdges(workspaceRoot: string, records: ParsedFileRecord[]): ArchEdgeData[] {
    const edges: ArchEdgeData[] = [];
    const seenEdges = new Set<string>();

    const recordByAbsPath = new Map<string, ParsedFileRecord>();
    const recordByNoExtAbs = new Map<string, ParsedFileRecord>();
    const recordsBySymbol = new Map<string, ParsedFileRecord[]>();

    for (const rec of records) {
      const normalizedAbs = path.normalize(rec.node.filePath);
      recordByAbsPath.set(normalizedAbs, rec);

      const withoutExt = normalizedAbs.slice(0, normalizedAbs.length - rec.ext.length);
      recordByNoExtAbs.set(withoutExt.toLowerCase(), rec);

      // Indexar por nombre base del archivo y por símbolos exportados/declarados
      const candidateSymbols = new Set<string>([
        rec.baseNameNoExt,
        ...(rec.node.symbols ?? []),
      ]);

      for (const sym of candidateSymbols) {
        if (!sym || sym.length < 3 || sym === 'index' || sym === 'App') {
          continue;
        }
        const list = recordsBySymbol.get(sym) ?? [];
        list.push(rec);
        recordsBySymbol.set(sym, list);
      }
    }

    const addEdge = (
      source: ArchNodeData,
      target: ArchNodeData,
      kind: ArchEdgeData['kind'],
      label?: string
    ) => {
      if (source.id === target.id) {
        return;
      }
      const edgeKey = `${source.id}->${target.id}`;
      if (seenEdges.has(edgeKey)) {
        return;
      }
      seenEdges.add(edgeKey);
      edges.push({
        id: `e:${source.id}->${target.id}`,
        source: source.id,
        target: target.id,
        kind,
        label,
        animated: source.recentlyModified || target.recentlyModified || kind === 'HTTP',
      });
    };

    // 1. Emparejar llamadas HTTP: FRONTEND -> ENDPOINT
    const endpointRecords = records.filter((r) => r.node.layer === 'ENDPOINT' && r.node.routes?.length);
    for (const sourceRec of records) {
      if (!sourceRec.node.httpCalls?.length) {
        continue;
      }
      for (const call of sourceRec.node.httpCalls) {
        for (const epRec of endpointRecords) {
          const matchedRoute = epRec.node.routes?.find((route) =>
            this.routesMatch(call, route)
          );
          if (matchedRoute) {
            addEdge(
              sourceRec.node,
              epRec.node,
              'HTTP',
              `${call.method} ${matchedRoute.normalizedPath}`
            );
          }
        }
      }
    }

    // 2. Emparejar Imports resueltos (TS/JS/Python/Java) e Inyecciones (Endpoint -> Service -> Model, Frontend -> Frontend/Service)
    for (const sourceRec of records) {
      const sourceDir = path.dirname(sourceRec.node.filePath);

      for (const spec of sourceRec.importSpecifiers) {
        const resolvedTarget = this.resolveImportTarget(
          workspaceRoot,
          sourceDir,
          spec,
          sourceRec.ext,
          recordByAbsPath,
          recordByNoExtAbs
        );
        if (resolvedTarget) {
          addEdge(sourceRec.node, resolvedTarget.node, 'IMPORT');
        }
      }

      // 3. Inyecciones de dependencias por constructor/campo (Java Spring / NestJS) y referencias a Modelos/Tablas Prisma/SQL
      const injectedTypes = this.extractInjectedTypeNames(sourceRec.content);
      for (const injectedType of injectedTypes) {
        const targets = recordsBySymbol.get(injectedType) ?? [];
        for (const targetRec of targets) {
          if (this.isValidArchitecturalFlow(sourceRec.node.layer, targetRec.node.layer)) {
            addEdge(sourceRec.node, targetRec.node, 'INJECTION', injectedType);
          }
        }
      }

      // 4. Referencias simbólicas directas hacia capas inferiores (ej. Prisma client `prisma.order`, tablas SQL o entidades en el mismo paquete Java)
      for (const [symbol, targetRecs] of recordsBySymbol.entries()) {
        const camelSymbol = symbol.charAt(0).toLowerCase() + symbol.slice(1);
        const hasToken =
          sourceRec.referencedTokens.has(symbol) ||
          (sourceRec.content.includes(`prisma.${camelSymbol}`) && camelSymbol.length >= 3);

        if (!hasToken) {
          continue;
        }

        for (const targetRec of targetRecs) {
          if (this.isAdjacentDownstreamLayer(sourceRec.node.layer, targetRec.node.layer)) {
            addEdge(sourceRec.node, targetRec.node, 'REFERENCE');
          }
        }
      }
    }

    return edges;
  }

  private routesMatch(call: HttpCallRef, route: EndpointRouteRef): boolean {
    if (call.method !== route.method && route.method !== 'ALL') {
      return false;
    }
    if (call.normalizedPath === route.normalizedPath) {
      return true;
    }
    // Soportar prefijos globales tipo `/api` o `/api/v1` configurados en app.use('/api', router)
    const stripApiPrefix = (p: string) => p.replace(/^\/api(?:\/v\d+)?(?=\/)/, '');
    if (stripApiPrefix(call.normalizedPath) === stripApiPrefix(route.normalizedPath)) {
      return true;
    }
    // Comparación segmento a segmento permitiendo comodines `:param`
    const aSegs = stripApiPrefix(call.normalizedPath).split('/').filter(Boolean);
    const bSegs = stripApiPrefix(route.normalizedPath).split('/').filter(Boolean);
    if (aSegs.length !== bSegs.length || aSegs.length === 0) {
      return false;
    }
    return aSegs.every((seg, idx) => seg === bSegs[idx] || seg === ':param' || bSegs[idx] === ':param');
  }

  private resolveImportTarget(
    workspaceRoot: string,
    sourceDir: string,
    specifier: string,
    ext: string,
    recordByAbsPath: Map<string, ParsedFileRecord>,
    recordByNoExtAbs: Map<string, ParsedFileRecord>
  ): ParsedFileRecord | undefined {
    // TS / JS imports relativos o alias `@/`
    if (ext === '.ts' || ext === '.tsx' || ext === '.js' || ext === '.jsx') {
      let candidateBase: string | null = null;
      if (specifier.startsWith('.')) {
        candidateBase = path.resolve(sourceDir, specifier);
      } else if (specifier.startsWith('@/') || specifier.startsWith('~/')) {
        candidateBase = path.resolve(workspaceRoot, 'src', specifier.slice(2));
      } else {
        return undefined;
      }

      // Quitar extensión ESM `.js` cuando apunta a `.ts`
      const cleanBase = candidateBase.replace(/\.(js|jsx|mjs|cjs)$/, '');
      const direct =
        recordByAbsPath.get(path.normalize(candidateBase)) ??
        recordByNoExtAbs.get(path.normalize(cleanBase).toLowerCase()) ??
        recordByNoExtAbs.get(path.normalize(path.join(cleanBase, 'index')).toLowerCase());

      return direct;
    }

    // Python dotted module paths (`from app.services.order_service import OrderService`)
    if (ext === '.py') {
      const cleanSpec = specifier.replace(/^\.+/, '');
      const relModulePath = cleanSpec.split('.').join(path.sep);
      const fromRoot = path.normalize(path.join(workspaceRoot, relModulePath)).toLowerCase();
      const fromSrc = path.normalize(path.join(workspaceRoot, 'src', relModulePath)).toLowerCase();
      const fromDir = path.normalize(path.join(sourceDir, relModulePath)).toLowerCase();

      return (
        recordByNoExtAbs.get(fromRoot) ??
        recordByNoExtAbs.get(fromSrc) ??
        recordByNoExtAbs.get(fromDir)
      );
    }

    // Java package imports (`com.acme.orders.service.OrderService`)
    if (ext === '.java') {
      const suffix = specifier.split('.').join(path.sep).toLowerCase();
      for (const [noExtPath, rec] of recordByNoExtAbs.entries()) {
        if (noExtPath.endsWith(suffix)) {
          return rec;
        }
      }
    }

    return undefined;
  }

  private extractInjectedTypeNames(content: string): string[] {
    const names = new Set<string>();
    let match: RegExpExecArray | null;

    const javaFieldRe = new RegExp(REGEX_PATTERNS.javaFieldInjection.source, 'g');
    while ((match = javaFieldRe.exec(content)) !== null) {
      names.add(match[1]);
    }

    const tsCtorRe = new RegExp(REGEX_PATTERNS.tsConstructorInjection.source, 'g');
    while ((match = tsCtorRe.exec(content)) !== null) {
      names.add(match[1]);
    }

    return Array.from(names);
  }

  private isValidArchitecturalFlow(from: ArchLayer, to: ArchLayer): boolean {
    const rank: Record<ArchLayer, number> = {
      FRONTEND: 0,
      ENDPOINT: 1,
      SERVICE: 2,
      MODEL: 3,
    };
    return rank[to] >= rank[from];
  }

  private isAdjacentDownstreamLayer(from: ArchLayer, to: ArchLayer): boolean {
    return (
      (from === 'ENDPOINT' && (to === 'SERVICE' || to === 'MODEL')) ||
      (from === 'SERVICE' && to === 'MODEL')
    );
  }
}

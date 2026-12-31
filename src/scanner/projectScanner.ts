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
  ModelFieldRef,
  SemanticRole,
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
  '.pytest_cache',
  '.mypy_cache',
  'target',
  '.gradle',
  '.mvn',
  '.dart_tool',
  '.pub-cache',
  '.fvm',
  'Pods',
  'DerivedData',
  'CMakeFiles',
  'ephemeral',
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
  '.dart',
  '.py',
  '.java',
  '.prisma',
  '.sql',
]);

const IGNORED_FILE_SUFFIXES = [
  '.d.ts',
  '.min.js',
  '.bundle.js',
  '.spec.ts',
  '.test.ts',
  '.spec.tsx',
  '.test.tsx',
  '.g.dart',
  '.freezed.dart',
  '.gr.dart',
  '.mocks.dart',
  '_test.dart',
  'generated_plugin_registrant.dart',
  'firebase_options.dart',
  'mainactivity.java',
  'generatedpluginregistrant.java',
  'test.java',
  'tests.java',
];

const MAX_FILES = 5000;
const MAX_FILE_SIZE_BYTES = 512 * 1024;
const SCAN_CONCURRENCY = 24;

interface ParsedFileRecord {
  node: ArchNodeData;
  workspaceRoot: string;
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
  // Llamadas HTTP en Frontend / Mobile / Clientes (fetch, axios, Flutter http/Dio, Python requests/httpx)
  fetchCall: /\bfetch\s*\(\s*[`'"]([^`'"]+)[`'"]\s*(?:,\s*\{[\s\S]{0,180}?method\s*:\s*['"]([A-Za-z]+)['"])?/g,
  httpClientMethodCall:
    /\b(?:_?(?:axios|dio|api|apiClient|http|httpClient|client|requests|httpx|session))\s*\.\s*(get|post|put|delete|patch)\s*(?:<[\s\S]{1,80}?>)?\s*\(\s*[`'"]([^`'"]+)[`'"]/gi,
  axiosConfigCall: /\baxios\s*\(\s*\{[\s\S]{0,200}?url\s*:\s*[`'"]([^`'"]+)[`'"][\s\S]{0,200}?(?:method\s*:\s*['"]([A-Za-z]+)['"])?/gi,
  dartUriParseCall:
    /\b(?:_?(?:http|client|httpClient|api))\s*\.\s*(get|post|put|delete|patch)\s*\(\s*Uri\.parse\s*\(\s*['"]([^'"]+)['"]\s*\)/gi,
  dartUriAuthorityCall:
    /\b(?:_?(?:http|client|httpClient|api))\s*\.\s*(get|post|put|delete|patch)\s*\(\s*Uri\.https?\s*\(\s*[^,]+,\s*['"]([^'"]+)['"]/gi,

  // Endpoints Backend: Express / Fastify / Koa / Hono
  expressRoute: /\b(?:router|app|server|api)\s*\.\s*(get|post|put|delete|patch)\s*\(\s*[`'"]([^`'"]+)[`'"]/gi,
  // Next.js App Router (route.ts)
  nextRouteHandler: /\bexport\s+(?:async\s+)?function\s+(GET|POST|PUT|DELETE|PATCH)\s*\(/g,
  // NestJS Controllers & Decorators
  nestController: /@Controller\s*\(\s*(?:[`'"]([^`'"]*)[`'"])?\s*\)/,
  nestMethod: /@(Get|Post|Put|Delete|Patch)\s*\(\s*(?:[`'"]([^`'"]*)[`'"])?\s*\)/g,
  // Spring Boot & Jakarta JAX-RS (Java)
  springClassMapping: /@(?:RequestMapping|Path)\s*\(\s*(?:(?:value|path)\s*=\s*)?"([^"]+)"/,
  springMethodMapping: /@(Get|Post|Put|Delete|Patch)Mapping\s*(?:\(\s*(?:(?:value|path)\s*=\s*)?"([^"]*)"[^)]*\))?/g,
  springGenericRequestMapping:
    /@RequestMapping\s*\([^)\n]{0,120}?(?:(?:value|path)\s*=\s*)?"([^"]+)"[^)\n]{0,120}?RequestMethod\.(GET|POST|PUT|DELETE|PATCH)/g,
  jaxRsMethod: /@(GET|POST|PUT|DELETE|PATCH)\b(?:[\s\S]{0,120}?@Path\s*\(\s*"([^"]+)"\s*\))?/g,
  // FastAPI / Flask / Django (Python)
  pythonFastApiRoute: /@(?:app|router|api|bp)\s*\.\s*(get|post|put|delete|patch)\s*\(\s*['"]([^'"]+)['"]/gi,
  pythonFlaskRoute: /@(?:app|bp|blueprint)\s*\.\s*route\s*\(\s*['"]([^'"]+)['"](?:[\s\S]{0,80}?methods\s*=\s*\[\s*['"]([A-Za-z]+)['"])?/gi,
  pythonDjangoUrlPath: /\b(?:path|re_path)\s*\(\s*['"]([^'"]+)['"]\s*,/g,
  pythonDrfApiView: /@api_view\s*\(\s*\[([^\]]+)\]\s*\)|\bclass\s+[A-Za-z0-9_]+\s*\([^)]*\b(?:APIView|ViewSet|ModelViewSet|GenericAPIView|ListCreateAPIView|RetrieveUpdateDestroyAPIView)\b/,

  // Servicios / Lógica de Negocio (Spring, NestJS, Flutter Bloc/Riverpod/Provider/GetX)
  serviceDecorators: /@(?:Service|Injectable|Component|Repository)\b/,
  javaSpringRepository: /\bextends\s+(?:JpaRepository|CrudRepository|MongoRepository|PagingAndSortingRepository|ReactiveCrudRepository)\b/,
  dartStateOrServiceClass:
    /\bclass\s+[A-Za-z0-9_]+\s+extends\s+(?:ChangeNotifier|StateNotifier|Notifier|AsyncNotifier|Bloc|Cubit|GetxController|GetxService)\b/,
  classOrFunctionDecl:
    /(?:export\s+(?:default\s+)?)?(?:abstract\s+)?(?:class|function|interface|record|mixin)\s+([A-Za-z0-9_]+)|(?:export\s+)?const\s+([A-Za-z0-9_]+)\s*=\s*(?:async\s*)?\(|^\s*(?:async\s+)?def\s+([A-Za-z0-9_]+)\s*\(|^\s*(?:(?:public|abstract|final|sealed)\s+){0,3}(?:class|interface|record|mixin)\s+([A-Za-z0-9_]+)/gm,

  // Modelos / Base de datos (JPA, TypeORM, SQLAlchemy, Pydantic, Django ORM, Prisma, SQL, Dart Models)
  ormEntityDecorators: /@(?:Entity|Table|Embeddable|MappedSuperclass|Document|Schema|JsonSerializable|freezed|HiveType)\b/,
  typeormColumn: /@(?:PrimaryGeneratedColumn|PrimaryColumn|Id|GeneratedValue|Column|ManyToOne|OneToMany)\b/,
  pythonOrmModel: /\bclass\s+([A-Za-z0-9_]+)\s*\([^)]*\b(?:Base|BaseModel|SQLModel|models\.Model|db\.Model|Model|Document)\b[^)]*\)/,
  pythonSqlAlchemyTable: /__tablename__\s*=\s*['"]([^'"]+)['"]/,
  dartJsonModel: /\bfactory\s+[A-Za-z0-9_]+\.fromJson\s*\(|\bMap<String,\s*dynamic>\s+toJson\s*\(/,
  prismaModel: /^\s*model\s+([A-Za-z0-9_]+)\s*\{/gm,
  sqlCreateTable: /\bCREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?[`"']?([A-Za-z0-9_]+)[`"']?/gi,
  drizzleOrMongooseSchema: /\b(?:pgTable|mysqlTable|sqliteTable|new\s+(?:mongoose\.)?Schema)\s*\(\s*['"]([^'"]+)['"]/,

  // Frontend signals (React & Flutter Widgets)
  reactImportOrHook: /\bfrom\s+['"]react['"]|\buse(?:State|Effect|Memo|Callback|Ref|Context|Reducer|Query|Mutation)\s*\(/,
  jsxTag: /<[A-Z][A-Za-z0-9_.]*\b|<div\b|<section\b|<main\b|<button\b|<form\b/,
  flutterWidget:
    /\bextends\s+(?:StatelessWidget|StatefulWidget|ConsumerWidget|ConsumerStatefulWidget|HookWidget|HookConsumerWidget|GetView|InheritedWidget)\b|\bWidget\s+build\s*\(\s*BuildContext\b|\brunApp\s*\(/,

  // Imports y dependencias entre módulos (ES/TS, Dart, Python, Java)
  esImport: /\bimport\s+(?:type\s+)?(?:[\s\S]*?\s+from\s+)?['"]([^'"]+)['"]|\brequire\s*\(\s*['"]([^'"]+)['"]\s*\)/g,
  dartImport: /^\s*(?:import|export)\s+['"]([^'"]+)['"]/gm,
  pythonFromImport: /^\s*from\s+([A-Za-z0-9_.]+)\s+import\s+([^\n#]+)/gm,
  pythonDirectImport: /^\s*import\s+([A-Za-z0-9_.]+)/gm,
  javaImport: /^\s*import\s+(?:static\s+)?([A-Za-z0-9_.]+)\s*;/gm,
  javaFieldInjection: /\b(?:private|protected|public)\s+(?:final\s+)?([A-Z][A-Za-z0-9_]+)\s+[a-z][A-Za-z0-9_]*\s*;/g,
  tsConstructorInjection: /\b(?:private|public|protected|readonly)\s+[a-z][A-Za-z0-9_]*\s*:\s*([A-Z][A-Za-z0-9_]+)/g,
  classImplements: /\bclass\s+[A-Za-z0-9_]+(?:\s+extends\s+[A-Za-z0-9_<>]+)?\s+implements\s+([A-Za-z0-9_,\s<>]+)/g,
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
  // Remover variables de entorno o interpolación base al inicio (${API_URL}/orders, $baseUrl/orders, $_apiUrl/orders)
  clean = clean.replace(/^\$(?:\{[^}]+\}|[A-Za-z_][A-Za-z0-9_]*)/, '');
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
        /^\$[A-Za-z_][A-Za-z0-9_]*$/.test(seg) ||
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

const TECHNICAL_PATH_SEGMENTS = new Set([
  'src',
  'main',
  'java',
  'kotlin',
  'resources',
  'lib',
  'app',
  'apps',
  'com',
  'org',
  'net',
  'io',
  'co',
  'pe',
  'es',
  'api',
  'apis',
  'rest',
  'controller',
  'controllers',
  'route',
  'routes',
  'router',
  'routers',
  'endpoint',
  'endpoints',
  'handler',
  'handlers',
  'service',
  'services',
  'serviceimpl',
  'usecase',
  'usecases',
  'repository',
  'repositories',
  'repo',
  'repos',
  'model',
  'models',
  'entity',
  'entities',
  'schema',
  'schemas',
  'dto',
  'dtos',
  'domain',
  'data',
  'presentation',
  'infrastructure',
  'application',
  'frontend',
  'backend',
  'client',
  'ui',
  'components',
  'pages',
  'views',
  'screens',
  'widgets',
  'hooks',
  'bloc',
  'blocs',
  'cubit',
  'cubits',
  'providers',
  'datasources',
  'impl',
  'db',
  'database',
  'logic',
  'utils',
  'helpers',
  'common',
  'shared',
  'config',
]);

const EXPLICIT_DOMAIN_CONTAINERS = new Set([
  'features',
  'feature',
  'modules',
  'module',
  'domains',
  'packages',
  'apps',
  'microservices',
]);

/**
 * Infiere el módulo o dominio de negocio de un archivo a partir de su ruta relativa,
 * ignorando carpetas técnicas de lenguaje o capa arquitectónica.
 */
export function inferModuleName(relativePath: string): string {
  const dirs = relativePath.split('/').slice(0, -1).filter(Boolean);
  if (dirs.length === 0) {
    return 'root';
  }

  // 1. Marcadores explícitos tipo features/<dominio>, modules/<dominio>, apps/<dominio>
  for (let i = 0; i < dirs.length - 1; i++) {
    if (EXPLICIT_DOMAIN_CONTAINERS.has(dirs[i].toLowerCase())) {
      return dirs[i + 1];
    }
  }

  // 2. Paquetes Java/Spring: .../java/<tld>/<org>/<dominio>/... (o <tld>/<org>/<app>/<dominio>)
  const javaIdx = dirs.findIndex((d) => d.toLowerCase() === 'java');
  if (javaIdx !== -1) {
    for (const offset of [3, 4]) {
      if (dirs.length > javaIdx + offset) {
        const candidate = dirs[javaIdx + offset];
        if (!TECHNICAL_PATH_SEGMENTS.has(candidate.toLowerCase())) {
          return candidate;
        }
      }
    }
  }

  // 3. Primer segmento de carpeta que no sea puramente técnico/capa
  for (const seg of dirs) {
    if (!TECHNICAL_PATH_SEGMENTS.has(seg.toLowerCase())) {
      return seg;
    }
  }

  // 4. Fallback al primer segmento significativo o 'core'
  const first = dirs[0].toLowerCase();
  if (first !== 'src' && first !== 'lib' && first !== 'app') {
    return dirs[0];
  }
  return 'core';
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
    return this.scanWorkspaces([rawWorkspaceRoot]);
  }

  public async scanWorkspaces(rawWorkspaceRoots: string[]): Promise<ArchGraphPayload> {
    const roots = rawWorkspaceRoots.map((r) => path.resolve(r));
    if (roots.length === 0) {
      return {
        hasWorkspace: false,
        workspaceName: 'Sin Workspace Abierto',
        scannedAt: Date.now(),
        scanDurationMs: 0,
        totalFilesScanned: 0,
        nodes: [],
        edges: [],
      };
    }

    const startedAt = Date.now();
    const isMultiRoot = roots.length > 1;
    const candidateFiles: { absPath: string; workspaceRoot: string; rootPrefix?: string }[] = [];

    for (const root of roots) {
      if (candidateFiles.length >= MAX_FILES) {
        break;
      }
      const rootFiles: string[] = [];
      await this.collectFiles(root, rootFiles, MAX_FILES - candidateFiles.length);
      const rootPrefix = isMultiRoot ? path.basename(root) : undefined;
      for (const absPath of rootFiles) {
        candidateFiles.push({ absPath, workspaceRoot: root, rootPrefix });
      }
    }

    const parsedRecords: ParsedFileRecord[] = [];
    const now = Date.now();

    await this.runWithConcurrency(candidateFiles, SCAN_CONCURRENCY, async (entry) => {
      try {
        const stat = await fs.stat(entry.absPath);
        // Comprobar tamaño ANTES de leer en memoria para evitar picos con archivos > 512 KB
        if (!stat.isFile() || stat.size > MAX_FILE_SIZE_BYTES) {
          return;
        }

        const content = await fs.readFile(entry.absPath, 'utf8');
        const record = this.analyzeFile(
          entry.workspaceRoot,
          entry.absPath,
          content,
          stat.mtimeMs,
          now,
          entry.rootPrefix
        );
        if (record) {
          parsedRecords.push(record);
        }
      } catch {
        // Ignorar archivos bloqueados o borrados durante el escaneo concurrente
      }
    });

    // Orden determinista por capa y ruta relativa
    parsedRecords.sort((a, b) => a.node.relativePath.localeCompare(b.node.relativePath));

    const edges = this.extractEdges(parsedRecords);
    const nodes = parsedRecords.map((r) => r.node);
    const scanDurationMs = Date.now() - startedAt;

    const workspaceName = isMultiRoot
      ? `${roots.length} carpetas (${roots
          .map((r) => path.basename(r))
          .slice(0, 2)
          .join(', ')}${roots.length > 2 ? '…' : ''})`
      : path.basename(roots[0]);

    return {
      hasWorkspace: true,
      workspaceName,
      scannedAt: Date.now(),
      scanDurationMs,
      totalFilesScanned: candidateFiles.length,
      nodes,
      edges,
    };
  }

  private async runWithConcurrency<T>(
    items: T[],
    limit: number,
    worker: (item: T) => Promise<void>
  ): Promise<void> {
    let index = 0;
    const workerCount = Math.min(limit, items.length);
    const runners = Array.from({ length: workerCount }, async () => {
      while (index < items.length) {
        const current = items[index++];
        await worker(current);
      }
    });
    await Promise.all(runners);
  }

  private async collectFiles(dirPath: string, results: string[], maxFiles: number): Promise<void> {
    if (results.length >= maxFiles) {
      return;
    }

    let entries;
    try {
      entries = await fs.readdir(dirPath, { withFileTypes: true });
    } catch {
      return;
    }

    for (const entry of entries) {
      if (results.length >= maxFiles) {
        break;
      }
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
        await this.collectFiles(fullPath, results, maxFiles);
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
    now: number,
    rootPrefix?: string
  ): ParsedFileRecord | null {
    const ext = path.extname(absPath).toLowerCase();
    const rawRel = path.relative(workspaceRoot, absPath).split(path.sep).join('/');
    const relativePath = rootPrefix ? `${rootPrefix}/${rawRel}` : rawRel;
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
    const moduleName = inferModuleName(relativePath);
    const semanticRole = this.detectSemanticRole(lowerRel, baseNameNoExt, content);
    const techStack = this.detectTechStack(ext, lowerRel, content, layer);
    const docstring = this.extractLeadingDocstring(content, ext);
    const methods = layer === 'MODEL' ? [] : this.extractPublicMethods(content, ext);
    const fields = layer === 'MODEL' ? this.extractModelFields(content, ext) : [];
    const description =
      docstring ??
      this.buildInferredDescription({
        layer,
        label,
        moduleName,
        routes,
        httpCalls,
        methods,
        fields,
      });

    const importSpecifiers = this.extractImports(content, ext);
    const referencedTokens = this.extractIdentifierTokens(content);

    const node: ArchNodeData = {
      id: relativePath,
      label,
      layer,
      semanticRole,
      techStack,
      moduleName,
      filePath: absPath,
      relativePath,
      lineNumber: effectiveLine,
      lastModified: activity.lastModified,
      recentlyModified: activity.recentlyModified,
      changeKind: activity.changeKind,
      summary,
      description,
      descriptionSource: docstring ? 'docstring' : 'inferred',
      methods: methods.length > 0 ? methods : undefined,
      fields: fields.length > 0 ? fields : undefined,
      routes: routes.length > 0 ? routes : undefined,
      httpCalls: httpCalls.length > 0 ? httpCalls : undefined,
      symbols: symbols.length > 0 ? symbols.slice(0, 6) : undefined,
    };

    return {
      node,
      workspaceRoot,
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

    const clientMethodRe = new RegExp(REGEX_PATTERNS.httpClientMethodCall.source, 'gi');
    while ((match = clientMethodRe.exec(content)) !== null) {
      pushCall(match[1], match[2], match.index);
    }

    const axiosCfgRe = new RegExp(REGEX_PATTERNS.axiosConfigCall.source, 'gi');
    while ((match = axiosCfgRe.exec(content)) !== null) {
      pushCall(match[2] || 'GET', match[1], match.index);
    }

    const dartUriParseRe = new RegExp(REGEX_PATTERNS.dartUriParseCall.source, 'gi');
    while ((match = dartUriParseRe.exec(content)) !== null) {
      pushCall(match[1], match[2], match.index);
    }

    const dartUriAuthRe = new RegExp(REGEX_PATTERNS.dartUriAuthorityCall.source, 'gi');
    while ((match = dartUriAuthRe.exec(content)) !== null) {
      pushCall(match[1], match[2], match.index);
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

    // 2. Spring Boot & Jakarta JAX-RS (Java)
    if (ext === '.java') {
      const headerBeforeClass = content.split(/\bclass\s+/)[0] || content;
      const springCtrl = REGEX_PATTERNS.springClassMapping.exec(headerBeforeClass);
      const basePrefix = springCtrl?.[1] || '';

      if (
        springCtrl ||
        /@(?:RestController|Controller|Path)\b/.test(content) ||
        /@(?:Get|Post|Put|Delete|Patch)Mapping\b/.test(content)
      ) {
        const springMethodRe = new RegExp(REGEX_PATTERNS.springMethodMapping.source, 'g');
        while ((match = springMethodRe.exec(content)) !== null) {
          const full = joinRoutePaths(basePrefix, match[2] || '');
          addRoute(match[1], full, match.index);
        }

        const springGenericRe = new RegExp(REGEX_PATTERNS.springGenericRequestMapping.source, 'g');
        while ((match = springGenericRe.exec(content)) !== null) {
          const full = joinRoutePaths(basePrefix, match[1] || '');
          addRoute(match[2], full, match.index);
        }

        const jaxRsRe = new RegExp(REGEX_PATTERNS.jaxRsMethod.source, 'g');
        while ((match = jaxRsRe.exec(content)) !== null) {
          const full = joinRoutePaths(basePrefix, match[2] || '');
          addRoute(match[1], full, match.index);
        }
      }
    }

    // 3. FastAPI / Flask / Django (Python)
    if (ext === '.py') {
      const fastApiRe = new RegExp(REGEX_PATTERNS.pythonFastApiRoute.source, 'gi');
      while ((match = fastApiRe.exec(content)) !== null) {
        addRoute(match[1], match[2], match.index);
      }

      const flaskRe = new RegExp(REGEX_PATTERNS.pythonFlaskRoute.source, 'gi');
      while ((match = flaskRe.exec(content)) !== null) {
        addRoute(match[2] || 'GET', match[1], match.index);
      }

      if (/(?:^|\/)urls\.py$/i.test(relativePath)) {
        const djangoUrlRe = new RegExp(REGEX_PATTERNS.pythonDjangoUrlPath.source, 'g');
        while ((match = djangoUrlRe.exec(content)) !== null) {
          if (!match[1].startsWith('admin')) {
            addRoute('ALL', match[1], match.index);
          }
        }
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
      REGEX_PATTERNS.drizzleOrMongooseSchema.exec(content) ??
      (ext === '.dart' ? REGEX_PATTERNS.dartJsonModel.exec(content) : null);

    if (
      entityMatch ||
      /(?:^|\/)(?:models|entities|schemas|dtos|domain\/entities|data\/models|db|database)\//.test(lowerRel) ||
      /(?:model|entity|schema|table|dto)$/i.test(baseNameNoExt) ||
      /_(?:model|entity|schema|dto)$/.test(lowerBase)
    ) {
      return {
        layer: 'MODEL',
        lineNumber: entityMatch ? getLineNumberAt(content, entityMatch.index) : undefined,
        summary: ext === '.dart' ? 'Flutter / Dart Model' : 'Data Model / Entity',
      };
    }

    // 2. ENDPOINT: Rutas HTTP declaradas o controladores API (excluyendo controladores de UI en Flutter)
    const pythonDrfMatch = ext === '.py' ? REGEX_PATTERNS.pythonDrfApiView.exec(content) : null;
    if (
      ext !== '.dart' &&
      (routes.length > 0 ||
        pythonDrfMatch ||
        /(?:controller|router|routes|endpoint|handler|viewset)$/i.test(baseNameNoExt) ||
        /(?:^|\/)(?:controllers|routes|routers|endpoints|api)\//.test(lowerRel))
    ) {
      const looksLikeFrontendApiClient =
        routes.length === 0 &&
        !pythonDrfMatch &&
        httpCalls.length > 0 &&
        !/@(?:RestController|Controller|Path)\b/.test(content);

      if (!looksLikeFrontendApiClient) {
        const routeSummary =
          routes.length > 0
            ? routes
                .slice(0, 2)
                .map((r) => `${r.method} ${r.rawPath}`)
                .join(' · ')
            : pythonDrfMatch
              ? 'Django REST View'
              : 'API Controller';
        return {
          layer: 'ENDPOINT',
          lineNumber: routes[0]?.lineNumber ?? (pythonDrfMatch ? getLineNumberAt(content, pythonDrfMatch.index) : undefined),
          summary: routeSummary,
        };
      }
    }

    // 3. SERVICE: Servicios Java/Python/TS y Capa de Lógica/Estado/Repositorios en Flutter (Bloc, Cubit, Provider, Dio Service)
    const serviceDecoratorMatch =
      REGEX_PATTERNS.serviceDecorators.exec(content) ??
      (ext === '.java' ? REGEX_PATTERNS.javaSpringRepository.exec(content) : null) ??
      (ext === '.dart' ? REGEX_PATTERNS.dartStateOrServiceClass.exec(content) : null);

    const isFlutterWidgetFile = ext === '.dart' && REGEX_PATTERNS.flutterWidget.test(content);

    if (
      ext !== '.tsx' &&
      ext !== '.jsx' &&
      !isFlutterWidgetFile &&
      (serviceDecoratorMatch ||
        /(?:service|serviceimpl|usecase|repository|repo|manager|provider|bloc|cubit|notifier|processor|engine|worker|datasource)$/i.test(
          baseNameNoExt
        ) ||
        /_(?:service|usecase|repo|repository|manager|provider|bloc|cubit|notifier|controller|datasource|api)$/.test(
          lowerBase
        ) ||
        /(?:^|\/)(?:services|usecases|repositories|bloc|blocs|cubit|cubits|providers|controllers|datasources|business|core|logic)\//.test(
          lowerRel
        ))
    ) {
      const serviceSummary =
        httpCalls.length > 0
          ? `${httpCalls.length} HTTP call${httpCalls.length > 1 ? 's' : ''} (${httpCalls[0].method} ${httpCalls[0].normalizedPath})`
          : ext === '.dart'
            ? 'Flutter Service / State'
            : 'Business Logic / Service';

      return {
        layer: 'SERVICE',
        lineNumber:
          httpCalls[0]?.lineNumber ??
          (serviceDecoratorMatch ? getLineNumberAt(content, serviceDecoratorMatch.index) : undefined),
        summary: serviceSummary,
      };
    }

    // 4. FRONTEND: Flutter Widgets/Screens (.dart), Componentes React (.tsx/.jsx) o clientes HTTP
    const flutterWidgetMatch = ext === '.dart' ? REGEX_PATTERNS.flutterWidget.exec(content) : null;
    if (
      ext === '.tsx' ||
      ext === '.jsx' ||
      Boolean(flutterWidgetMatch) ||
      REGEX_PATTERNS.reactImportOrHook.test(content) ||
      (ext === '.js' && REGEX_PATTERNS.jsxTag.test(content)) ||
      /(?:^|\/)(?:components|pages|views|screens|widgets|presentation|hooks|frontend|client|ui)\//.test(
        lowerRel
      ) ||
      httpCalls.length > 0
    ) {
      const callSummary =
        httpCalls.length > 0
          ? `${httpCalls.length} HTTP call${httpCalls.length > 1 ? 's' : ''} (${httpCalls[0].method} ${httpCalls[0].normalizedPath})`
          : ext === '.dart'
            ? 'Flutter Widget / Screen'
            : ext === '.tsx' || ext === '.jsx'
              ? 'React Component'
              : 'Frontend Client';

      return {
        layer: 'FRONTEND',
        lineNumber:
          httpCalls[0]?.lineNumber ??
          (flutterWidgetMatch ? getLineNumberAt(content, flutterWidgetMatch.index) : undefined),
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
    } else if (ext === '.dart') {
      const dartRe = new RegExp(REGEX_PATTERNS.dartImport.source, 'gm');
      while ((match = dartRe.exec(content)) !== null) {
        const spec = match[1];
        if (spec && !spec.startsWith('dart:') && !spec.startsWith('package:flutter/')) {
          specs.push(spec);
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

  private extractEdges(records: ParsedFileRecord[]): ArchEdgeData[] {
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

    // 2. Emparejar Interfaces -> Implementaciones (Java Spring `*ServiceImpl` y Flutter Clean Architecture `*RepositoryImpl`)
    const implementedInterfacesByNode = new Map<string, Set<string>>();
    for (const rec of records) {
      const implInterfaces = this.extractImplementedInterfaces(rec.content);
      if (implInterfaces.length === 0) {
        continue;
      }
      const targetInterfaceNodeIds = new Set<string>();
      for (const ifaceName of implInterfaces) {
        const candidates = recordsBySymbol.get(ifaceName) ?? [];
        for (const ifaceRec of candidates) {
          if (ifaceRec.node.id !== rec.node.id && ifaceRec.node.layer === rec.node.layer) {
            targetInterfaceNodeIds.add(ifaceRec.node.id);
            addEdge(ifaceRec.node, rec.node, 'INJECTION', 'impl');
          }
        }
      }
      if (targetInterfaceNodeIds.size > 0) {
        implementedInterfacesByNode.set(rec.node.id, targetInterfaceNodeIds);
      }
    }

    // 3. Emparejar Imports resueltos (TS/JS/Dart/Python/Java) e Inyecciones (Endpoint -> Service -> Model, Frontend -> Service)
    for (const sourceRec of records) {
      const sourceDir = path.dirname(sourceRec.node.filePath);
      const implementedByThis = implementedInterfacesByNode.get(sourceRec.node.id);

      for (const spec of sourceRec.importSpecifiers) {
        const resolvedTarget = this.resolveImportTarget(
          sourceRec.workspaceRoot,
          sourceDir,
          spec,
          sourceRec.ext,
          recordByAbsPath,
          recordByNoExtAbs
        );
        if (resolvedTarget) {
          // Evitar ciclo inverso Impl -> Interface cuando ya trazamos Interface -> Impl
          if (implementedByThis?.has(resolvedTarget.node.id)) {
            continue;
          }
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

    // Dart / Flutter (`package:my_app/services/auth_service.dart` o rutas relativas `../models/user.dart`)
    if (ext === '.dart') {
      if (specifier.startsWith('package:')) {
        const slashIdx = specifier.indexOf('/');
        if (slashIdx === -1) {
          return undefined;
        }
        const libSubPath = specifier.slice(slashIdx + 1).replace(/\.dart$/i, '');
        const expectedSuffix = path.join('lib', ...libSubPath.split('/')).toLowerCase();
        for (const [noExtPath, rec] of recordByNoExtAbs.entries()) {
          if (noExtPath.endsWith(expectedSuffix)) {
            return rec;
          }
        }
        return undefined;
      }

      const resolvedDart = path.normalize(path.resolve(sourceDir, specifier));
      const noExtDart = resolvedDart.replace(/\.dart$/i, '').toLowerCase();
      return recordByAbsPath.get(resolvedDart) ?? recordByNoExtAbs.get(noExtDart);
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

  private extractImplementedInterfaces(content: string): string[] {
    const names = new Set<string>();
    let match: RegExpExecArray | null;
    const implRe = new RegExp(REGEX_PATTERNS.classImplements.source, 'g');
    while ((match = implRe.exec(content)) !== null) {
      const rawList = match[1].replace(/<[^>]*>/g, '');
      for (const part of rawList.split(',')) {
        const clean = part.trim().split(/\s+/)[0];
        if (clean && /^[A-Z]/.test(clean)) {
          names.add(clean);
        }
      }
    }
    return Array.from(names);
  }

  private extractLeadingDocstring(content: string, ext: string): string | undefined {
    const cleanText = (raw: string) =>
      raw
        .replace(/^\s*\*+\s?/gm, '')
        .replace(/^\s*\/\/\/\s?/gm, '')
        .replace(/\s+/g, ' ')
        .trim();

    if (ext === '.py') {
      const pyDoc = /"""([\s\S]{8,240}?)"""|'''([\s\S]{8,240}?)'''/.exec(content);
      const raw = pyDoc?.[1] ?? pyDoc?.[2];
      if (raw) {
        const cleaned = cleanText(raw);
        if (cleaned.length >= 8) {
          return cleaned.slice(0, 180);
        }
      }
      return undefined;
    }

    if (ext === '.dart') {
      const dartDoc = /(?:^\s*\/\/\/[^\n]+\n){1,4}/m.exec(content);
      if (dartDoc) {
        const cleaned = cleanText(dartDoc[0]);
        if (cleaned.length >= 8) {
          return cleaned.slice(0, 180);
        }
      }
    }

    const jsDoc = /\/\*\*([\s\S]{8,260}?)\*\//.exec(content);
    if (jsDoc) {
      const cleaned = cleanText(jsDoc[1].replace(/@\w+[^\n]*/g, ''));
      if (cleaned.length >= 8) {
        return cleaned.slice(0, 180);
      }
    }

    return undefined;
  }

  private extractPublicMethods(content: string, ext: string): string[] {
    const methods: string[] = [];
    const ignored = new Set([
      'constructor',
      'build',
      'toJson',
      'fromJson',
      'toString',
      'equals',
      'hashCode',
      'main',
      'initState',
      'dispose',
      'if',
      'for',
      'while',
      'switch',
      'catch',
      'return',
    ]);

    const pushMethod = (name: string | undefined) => {
      if (!name || ignored.has(name) || name.startsWith('_') || methods.includes(name)) {
        return;
      }
      if (methods.length < 6) {
        methods.push(name);
      }
    };

    const lines = content.split(/\r?\n/);

    const pyRe = /^\s*(?:async\s+)?def\s+([A-Za-z_][A-Za-z0-9_]*)\s*\(/;
    const javaRe =
      /^\s*(?:public|protected)\s+(?:static\s+)?(?:synchronized\s+)?[A-Za-z0-9_<>\[\],]+\s+([a-z][A-Za-z0-9_]*)\s*\(/;
    const dartRe =
      /^\s*(?:Future<[^>\n]{1,60}>|Stream<[^>\n]{1,60}>|void|bool|int|double|String|Map<[^>\n]{1,60}>|List<[^>\n]{1,60}>|[A-Z][A-Za-z0-9_?<>]{0,40})\s+([a-z][A-Za-z0-9_]*)\s*\(/;
    const jsFnRe = /^\s*(?:export\s+)?(?:async\s+)?function\s+([A-Za-z_][A-Za-z0-9_]*)\s*\(/;
    const jsMethodRe =
      /^\s*(?:public\s+|export\s+)?(?:async\s+)?([a-z][A-Za-z0-9_]*)\s*\([^)\n]{0,120}\)\s*(?::\s*[^{\n]{1,80})?\{/;

    for (const line of lines) {
      if (line.length > 300) {
        continue;
      }
      if (methods.length >= 6) {
        break;
      }

      if (ext === '.py') {
        pushMethod(pyRe.exec(line)?.[1]);
      } else if (ext === '.java') {
        pushMethod(javaRe.exec(line)?.[1]);
      } else if (ext === '.dart') {
        pushMethod(dartRe.exec(line)?.[1]);
      } else {
        const match = jsFnRe.exec(line) ?? jsMethodRe.exec(line);
        pushMethod(match?.[1]);
      }
    }

    return methods;
  }

  private extractModelFields(content: string, ext: string): ModelFieldRef[] {
    const fields: ModelFieldRef[] = [];
    const seen = new Set<string>();

    const pushField = (name: string, type?: string, relation?: 'PK' | 'FK') => {
      if (!name || seen.has(name) || fields.length >= 10) {
        return;
      }
      seen.add(name);
      fields.push({ name, type: type?.trim(), relation });
    };

    if (ext === '.java' || ext === '.ts' || ext === '.dart') {
      const lines = content.split(/\r?\n/);
      let pendingRelation: 'PK' | 'FK' | undefined;

      for (const line of lines) {
        if (/@(?:Id|PrimaryGeneratedColumn|PrimaryColumn)\b/.test(line)) {
          pendingRelation = 'PK';
          continue;
        }
        if (/@(?:ManyToOne|OneToOne|JoinColumn)\b/.test(line)) {
          pendingRelation = 'FK';
          continue;
        }

        // Java / TS property: private String orderId; / public id!: string;
        const javaOrTsProp =
          /^\s*(?:private|public|protected|readonly|final)\s+(?:final\s+)?([A-Za-z0-9_<>\[\]?]+)\s+([a-z][A-Za-z0-9_]*)\s*(?:=|;)/.exec(
            line
          );
        if (javaOrTsProp && ext !== '.ts') {
          pushField(javaOrTsProp[2], javaOrTsProp[1], pendingRelation);
          pendingRelation = undefined;
          continue;
        }

        // TS property: public totalUsd: number;
        const tsTypedProp =
          /^\s*(?:public|private|protected|readonly)?\s*([a-z][A-Za-z0-9_]*)[!?]?\s*:\s*([A-Za-z0-9_<>\[\]| ]+)\s*(?:=|;)/.exec(
            line
          );
        if (tsTypedProp && ext === '.ts') {
          pushField(tsTypedProp[1], tsTypedProp[2], pendingRelation);
          pendingRelation = undefined;
          continue;
        }

        if (line.trim() && !line.trim().startsWith('@')) {
          pendingRelation = undefined;
        }
      }
    } else if (ext === '.py') {
      const pyFieldRe = /^\s{4}([a-z][A-Za-z0-9_]*)\s*:\s*([A-Za-z0-9_\[\], |]+)/gm;
      let match: RegExpExecArray | null;
      while ((match = pyFieldRe.exec(content)) !== null) {
        const name = match[1];
        const rel = name === 'id' ? 'PK' : name.endsWith('_id') ? 'FK' : undefined;
        pushField(name, match[2], rel);
      }
    } else if (ext === '.prisma') {
      const prismaFieldRe = /^\s+([a-z][A-Za-z0-9_]*)\s+([A-Za-z0-9_\[\]?]+)(.*)$/gm;
      let match: RegExpExecArray | null;
      while ((match = prismaFieldRe.exec(content)) !== null) {
        const attrs = match[3] || '';
        const rel = attrs.includes('@id') ? 'PK' : attrs.includes('@relation') ? 'FK' : undefined;
        pushField(match[1], match[2], rel);
      }
    }

    return fields;
  }

  private buildInferredDescription(params: {
    layer: ArchLayer;
    label: string;
    moduleName: string;
    routes: EndpointRouteRef[];
    httpCalls: HttpCallRef[];
    methods: string[];
    fields: ModelFieldRef[];
  }): string {
    const { layer, label, moduleName, routes, httpCalls, methods, fields } = params;

    switch (layer) {
      case 'FRONTEND': {
        const calls =
          httpCalls.length > 0
            ? `Consume ${httpCalls
                .slice(0, 2)
                .map((c) => `${c.method} ${c.normalizedPath}`)
                .join(', ')}.`
            : 'Renderiza interfaz de usuario y gestiona eventos locales.';
        const acts = methods.length > 0 ? ` Acciones: ${methods.slice(0, 3).join(', ')}.` : '';
        return `Vista/Componente del módulo "${moduleName}". ${calls}${acts}`;
      }
      case 'ENDPOINT': {
        const routeList =
          routes.length > 0
            ? routes
                .slice(0, 3)
                .map((r) => `${r.method} ${r.rawPath}`)
                .join(', ')
            : 'rutas HTTP del módulo';
        return `Controlador API en "${moduleName}". Expone ${routeList}.`;
      }
      case 'SERVICE': {
        const ops =
          methods.length > 0
            ? `Operaciones: ${methods.slice(0, 4).join(', ')}.`
            : 'Orquesta reglas de negocio y acceso a datos.';
        const http =
          httpCalls.length > 0
            ? ` Conecta con ${httpCalls[0].method} ${httpCalls[0].normalizedPath}.`
            : '';
        return `Servicio de lógica en "${moduleName}". ${ops}${http}`;
      }
      case 'MODEL': {
        const fieldText =
          fields.length > 0
            ? `Campos: ${fields
                .slice(0, 5)
                .map((f) => (f.relation ? `${f.name} (${f.relation})` : f.name))
                .join(', ')}.`
            : 'Define la estructura de datos del dominio.';
        return `Modelo/Entidad "${label}" en "${moduleName}". ${fieldText}`;
      }
    }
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
      (from === 'FRONTEND' && to === 'SERVICE') ||
      (from === 'ENDPOINT' && (to === 'SERVICE' || to === 'MODEL')) ||
      (from === 'SERVICE' && to === 'MODEL')
    );
  }

  private detectSemanticRole(
    lowerRel: string,
    baseNameNoExt: string,
    content: string
  ): SemanticRole | undefined {
    // 1. Mensajería / Event Bus / Colas asíncronas
    if (
      /(?:kafka|rabbitmq|amqp|queue|broker|event[-_]?bus|pubsub|celery|bullmq)/i.test(
        baseNameNoExt
      ) ||
      /\b(?:@KafkaListener|KafkaTemplate|@RabbitListener|AmqpTemplate|Celery|BullMQ|@Processor|EventEmitter2|EventBus)\b/.test(
        content
      )
    ) {
      return 'EVENT_BUS';
    }

    // 2. Seguridad / Autenticación / Autorización
    if (
      /(?:^|[/_.-])(?:auth|jwt|oauth|security|guard|token|rbac|permission|keycloak)(?:[/_.-]|$)/i.test(
        lowerRel
      ) ||
      /(?:auth|jwt|oauth|security|guard|token)/i.test(baseNameNoExt) ||
      /\b(?:@EnableWebSecurity|SecurityFilterChain|JwtAuth|OAuth2PasswordBearer|PassportStrategy|CanActivate| HTTPBearer)\b/.test(
        content
      )
    ) {
      return 'AUTH';
    }

    return undefined;
  }

  private detectTechStack(
    ext: string,
    lowerRel: string,
    content: string,
    layer: ArchLayer
  ): string {
    if (ext === '.dart') {
      if (/\b(?:Bloc|Cubit)\b/.test(content)) return 'Flutter · Bloc';
      if (/\b(?:ConsumerWidget|StateNotifier|Notifier)\b/.test(content)) return 'Flutter · Riverpod';
      if (/\b(?:GetxController|GetView)\b/.test(content)) return 'Flutter · GetX';
      return layer === 'FRONTEND' ? 'Flutter UI' : 'Dart';
    }
    if (ext === '.java') {
      if (/@(?:Entity|Table|Embeddable)\b/.test(content)) return 'Java · JPA';
      if (/\bJpaRepository|CrudRepository\b/.test(content)) return 'Spring Data';
      if (/@(?:RestController|GetMapping|PostMapping|Service|Component)\b/.test(content)) {
        return 'Spring Boot';
      }
      if (/@Path\b/.test(content)) return 'Jakarta JAX-RS';
      return 'Java';
    }
    if (ext === '.py') {
      if (/\bFastAPI|APIRouter\b/.test(content) || /@(?:app|router)\.(?:get|post|put|delete)\b/.test(content)) {
        return 'FastAPI';
      }
      if (/\bmodels\.Model\b|django/i.test(content) || /urls\.py$/.test(lowerRel)) return 'Django';
      if (/\bFlask|Blueprint\b/.test(content)) return 'Flask';
      if (/\bSQLModel|__tablename__\b/.test(content)) return 'SQLAlchemy';
      if (/\bBaseModel\b/.test(content)) return 'Pydantic';
      return 'Python';
    }
    if (ext === '.prisma') return 'Prisma';
    if (ext === '.sql') return 'SQL';
    if (ext === '.tsx' || ext === '.jsx') {
      return /(?:^|\/)app\//.test(lowerRel) ? 'Next.js · React' : 'React';
    }
    if (/@(?:Controller|Injectable|Module)\b/.test(content)) {
      return /@(?:Entity|Column|PrimaryGeneratedColumn)\b/.test(content) ? 'TypeORM' : 'NestJS';
    }
    if (/@(?:Entity|Column|PrimaryGeneratedColumn)\b/.test(content)) return 'TypeORM';
    if (/\b(?:router|app)\.(?:get|post|put|delete)\b/.test(content)) return 'Express / Node';
    return ext === '.ts' ? 'TypeScript' : 'JavaScript';
  }
}

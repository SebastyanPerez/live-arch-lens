import * as path from 'path';
import {
  ArchLayer,
  ArchNodeData,
  EndpointRouteRef,
  HttpCallRef,
  ModelFieldRef,
  SemanticRole,
} from '../shared/types';
import { ActivityTracker } from './activityTracker';
import {
  defaultLanguageRegistry,
  LanguageAdapterRegistry,
} from './languages/adapterRegistry';
import { LanguageAnalysisContext } from './languages/languageAdapter';
import {
  getLineNumberAt,
  inferModuleName,
  joinRoutePaths,
  normalizeHttpRoute,
} from './routeUtils';
import { ParsedFileRecord } from './scannerTypes';

const REGEX_PATTERNS = {
  fetchCall:
    /\bfetch\s*\(\s*[`'"]([^`'"]+)[`'"]\s*(?:,\s*\{[\s\S]{0,180}?method\s*:\s*['"]([A-Za-z]+)['"])?/g,
  httpClientMethodCall:
    /\b(?:_?(?:axios|dio|api|apiClient|http|httpClient|client|requests|httpx|session))\s*\.\s*(get|post|put|delete|patch)\s*(?:<[\s\S]{1,80}?>)?\s*\(\s*[`'"]([^`'"]+)[`'"]/gi,
  axiosConfigCall:
    /\baxios\s*\(\s*\{[\s\S]{0,200}?url\s*:\s*[`'"]([^`'"]+)[`'"][\s\S]{0,200}?(?:method\s*:\s*['"]([A-Za-z]+)['"])?/gi,
  dartUriParseCall:
    /\b(?:_?(?:http|client|httpClient|api))\s*\.\s*(get|post|put|delete|patch)\s*\(\s*Uri\.parse\s*\(\s*['"]([^'"]+)['"]\s*\)/gi,
  dartUriAuthorityCall:
    /\b(?:_?(?:http|client|httpClient|api))\s*\.\s*(get|post|put|delete|patch)\s*\(\s*Uri\.https?\s*\(\s*[^,]+,\s*['"]([^'"]+)['"]/gi,

  expressRoute:
    /\b(?:router|app|server|api)\s*\.\s*(get|post|put|delete|patch)\s*\(\s*[`'"]([^`'"]+)[`'"]/gi,
  nextRouteHandler: /\bexport\s+(?:async\s+)?function\s+(GET|POST|PUT|DELETE|PATCH)\s*\(/g,
  nestController: /@Controller\s*\(\s*(?:[`'"]([^`'"]*)[`'"])?\s*\)/,
  nestMethod: /@(Get|Post|Put|Delete|Patch)\s*\(\s*(?:[`'"]([^`'"]*)[`'"])?\s*\)/g,
  springClassMapping: /@(?:RequestMapping|Path)\s*\(\s*(?:(?:value|path)\s*=\s*)?"([^"]+)"/,
  springMethodMapping:
    /@(Get|Post|Put|Delete|Patch)Mapping\s*(?:\(\s*(?:(?:value|path)\s*=\s*)?"([^"]*)"[^)]*\))?/g,
  springGenericRequestMapping:
    /@RequestMapping\s*\([^)\n]{0,120}?(?:(?:value|path)\s*=\s*)?"([^"]+)"[^)\n]{0,120}?RequestMethod\.(GET|POST|PUT|DELETE|PATCH)/g,
  jaxRsMethod: /@(GET|POST|PUT|DELETE|PATCH)\b(?:[\s\S]{0,120}?@Path\s*\(\s*"([^"]+)"\s*\))?/g,
  pythonFastApiRoute:
    /@(?:app|router|api|bp)\s*\.\s*(get|post|put|delete|patch)\s*\(\s*['"]([^'"]+)['"]/gi,
  pythonFlaskRoute:
    /@(?:app|bp|blueprint)\s*\.\s*route\s*\(\s*['"]([^'"]+)['"](?:[\s\S]{0,80}?methods\s*=\s*\[\s*['"]([A-Za-z]+)['"])?/gi,
  pythonDjangoUrlPath: /\b(?:path|re_path)\s*\(\s*['"]([^'"]+)['"]\s*,/g,
  pythonDrfApiView:
    /@api_view\s*\(\s*\[([^\]]+)\]\s*\)|\bclass\s+[A-Za-z0-9_]+\s*\([^)]*\b(?:APIView|ViewSet|ModelViewSet|GenericAPIView|ListCreateAPIView|RetrieveUpdateDestroyAPIView)\b/,

  serviceDecorators: /@(?:Service|Injectable|Component|Repository)\b/,
  javaSpringRepository:
    /\bextends\s+(?:JpaRepository|CrudRepository|MongoRepository|PagingAndSortingRepository|ReactiveCrudRepository)\b/,
  dartStateOrServiceClass:
    /\bclass\s+[A-Za-z0-9_]+\s+extends\s+(?:ChangeNotifier|StateNotifier|Notifier|AsyncNotifier|Bloc|Cubit|GetxController|GetxService)\b/,
  classOrFunctionDecl:
    /(?:export\s+(?:default\s+)?)?(?:abstract\s+)?(?:class|function|interface|record|mixin)\s+([A-Za-z0-9_]+)|(?:export\s+)?const\s+([A-Za-z0-9_]+)\s*=\s*(?:async\s*)?\(|^\s*(?:async\s+)?def\s+([A-Za-z0-9_]+)\s*\(|^\s*(?:(?:public|abstract|final|sealed)\s+){0,3}(?:class|interface|record|mixin)\s+([A-Za-z0-9_]+)/gm,

  ormEntityDecorators:
    /@(?:Entity|Table|Embeddable|MappedSuperclass|Document|Schema|JsonSerializable|freezed|HiveType)\b/,
  typeormColumn:
    /@(?:PrimaryGeneratedColumn|PrimaryColumn|Id|GeneratedValue|Column|ManyToOne|OneToMany)\b/,
  pythonOrmModel:
    /\bclass\s+([A-Za-z0-9_]+)\s*\([^)]*\b(?:Base|BaseModel|SQLModel|models\.Model|db\.Model|Model|Document)\b[^)]*\)/,
  pythonSqlAlchemyTable: /__tablename__\s*=\s*['"]([^'"]+)['"]/,
  dartJsonModel:
    /\bfactory\s+[A-Za-z0-9_]+\.fromJson\s*\(|\bMap<String,\s*dynamic>\s+toJson\s*\(/,
  prismaModel: /^\s*model\s+([A-Za-z0-9_]+)\s*\{/gm,
  sqlCreateTable:
    /\bCREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?[`"']?([A-Za-z0-9_]+)[`"']?/gi,
  drizzleOrMongooseSchema:
    /\b(?:pgTable|mysqlTable|sqliteTable|new\s+(?:mongoose\.)?Schema)\s*\(\s*['"]([^'"]+)['"]/,

  reactImportOrHook:
    /\bfrom\s+['"]react['"]|\buse(?:State|Effect|Memo|Callback|Ref|Context|Reducer|Query|Mutation)\s*\(/,
  jsxTag: /<[A-Z][A-Za-z0-9_.]*\b|<div\b|<section\b|<main\b|<button\b|<form\b/,
  flutterWidget:
    /\bextends\s+(?:StatelessWidget|StatefulWidget|ConsumerWidget|ConsumerStatefulWidget|HookWidget|HookConsumerWidget|GetView|InheritedWidget)\b|\bWidget\s+build\s*\(\s*BuildContext\b|\brunApp\s*\(/,

  esImport:
    /\bimport\s+(?:type\s+)?(?:[\s\S]*?\s+from\s+)?['"]([^'"]+)['"]|\brequire\s*\(\s*['"]([^'"]+)['"]\s*\)/g,
  dartImport: /^\s*(?:import|export)\s+['"]([^'"]+)['"]/gm,
  pythonFromImport: /^\s*from\s+([A-Za-z0-9_.]+)\s+import\s+([^\n#]+)/gm,
  pythonDirectImport: /^\s*import\s+([A-Za-z0-9_.]+)/gm,
  javaImport: /^\s*import\s+(?:static\s+)?([A-Za-z0-9_.]+)\s*;/gm,
};

/**
 * Analiza un único archivo fuente y produce su representación semántica (`ParsedFileRecord`):
 * capa arquitectónica, rol especial (`AUTH`/`EVENT_BUS`), stack, rutas HTTP, métodos y campos.
 */
export class FileAnalyzer {
  constructor(
    private readonly activityTracker: ActivityTracker,
    private readonly languageRegistry: LanguageAdapterRegistry = defaultLanguageRegistry
  ) {}

  public analyzeFile(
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

    const adapter = this.languageRegistry.getAdapter(ext);
    const langCtx: LanguageAnalysisContext = {
      content,
      relativePath,
      lowerRel,
      baseNameNoExt,
      ext,
    };

    const httpCalls = this.extractHttpCalls(content);
    const routes = adapter?.extractRoutes
      ? adapter.extractRoutes(langCtx)
      : this.extractEndpointRoutes(content, relativePath, ext);
    const { symbols, primaryLine } = adapter?.extractSymbols
      ? adapter.extractSymbols(langCtx)
      : this.extractSymbols(content, ext);

    const classification = adapter?.classifyLayer
      ? adapter.classifyLayer(langCtx, httpCalls, routes)
      : this.classifyLayer({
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
    const techStack = adapter
      ? adapter.detectTechStack(langCtx, layer)
      : this.detectTechStack(ext, lowerRel, content, layer);
    const docstring = adapter?.extractDocstring
      ? adapter.extractDocstring(langCtx)
      : this.extractLeadingDocstring(content, ext);
    const methods =
      layer === 'MODEL'
        ? []
        : adapter?.extractPublicMethods
          ? adapter.extractPublicMethods(langCtx)
          : this.extractPublicMethods(content, ext);
    const fields =
      layer === 'MODEL'
        ? adapter?.extractModelFields
          ? adapter.extractModelFields(langCtx)
          : this.extractModelFields(content, ext)
        : [];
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

    const importSpecifiers = adapter?.extractImports
      ? adapter.extractImports(langCtx)
      : this.extractImports(content, ext);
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

  private extractEndpointRoutes(
    content: string,
    relativePath: string,
    ext: string
  ): EndpointRouteRef[] {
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

    if (ext === '.ts' || ext === '.js') {
      const expressRe = new RegExp(REGEX_PATTERNS.expressRoute.source, 'gi');
      while ((match = expressRe.exec(content)) !== null) {
        addRoute(match[1], match[2], match.index);
      }

      if (/\/route\.(ts|js)$/.test(relativePath)) {
        const routeFromPath = this.inferNextJsRouteFromPath(relativePath);
        const nextRe = new RegExp(REGEX_PATTERNS.nextRouteHandler.source, 'g');
        while ((match = nextRe.exec(content)) !== null) {
          addRoute(match[1], routeFromPath, match.index);
        }
      }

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

        const springGenericRe = new RegExp(
          REGEX_PATTERNS.springGenericRequestMapping.source,
          'g'
        );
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

  private extractSymbols(
    content: string,
    ext: string
  ): { symbols: string[]; primaryLine: number | null } {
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
      /(?:^|\/)(?:models|entities|schemas|dtos|domain\/entities|data\/models|db|database)\//.test(
        lowerRel
      ) ||
      /(?:model|entity|schema|table|dto)$/i.test(baseNameNoExt) ||
      /_(?:model|entity|schema|dto)$/.test(lowerBase)
    ) {
      return {
        layer: 'MODEL',
        lineNumber: entityMatch ? getLineNumberAt(content, entityMatch.index) : undefined,
        summary: ext === '.dart' ? 'Flutter / Dart Model' : 'Data Model / Entity',
      };
    }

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
          lineNumber:
            routes[0]?.lineNumber ??
            (pythonDrfMatch ? getLineNumberAt(content, pythonDrfMatch.index) : undefined),
          summary: routeSummary,
        };
      }
    }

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
          (serviceDecoratorMatch
            ? getLineNumberAt(content, serviceDecoratorMatch.index)
            : undefined),
        summary: serviceSummary,
      };
    }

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
      return symbols.length === 1
        ? `${symbols[0]} (${baseName})`
        : `${baseName} (${symbols.length} models)`;
    }
    if (baseNameNoExt === 'index' || baseNameNoExt === 'route' || baseNameNoExt === '__init__') {
      return symbols[0] ? `${symbols[0]} (${baseName})` : baseName;
    }
    if (layer === 'SERVICE' || layer === 'MODEL' || layer === 'ENDPOINT') {
      const primaryClass = symbols.find((s) => /^[A-Z]/.test(s));
      if (
        primaryClass &&
        primaryClass.toLowerCase() === baseNameNoExt.replace(/[_-]/g, '').toLowerCase()
      ) {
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

        const javaOrTsProp =
          /^\s*(?:private|public|protected|readonly|final)\s+(?:final\s+)?([A-Za-z0-9_<>\[\]?]+)\s+([a-z][A-Za-z0-9_]*)\s*(?:=|;)/.exec(
            line
          );
        if (javaOrTsProp && ext !== '.ts') {
          pushField(javaOrTsProp[2], javaOrTsProp[1], pendingRelation);
          pendingRelation = undefined;
          continue;
        }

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

  private detectSemanticRole(
    lowerRel: string,
    baseNameNoExt: string,
    content: string
  ): SemanticRole | undefined {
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

    if (
      /(?:^|[/_.-])(?:auth|jwt|oauth|security|guard|token|rbac|permission|keycloak)(?:[/_.-]|$)/i.test(
        lowerRel
      ) ||
      /(?:auth|jwt|oauth|security|guard|token)/i.test(baseNameNoExt) ||
      /\b(?:@EnableWebSecurity|SecurityFilterChain|JwtAuth|OAuth2PasswordBearer|PassportStrategy|CanActivate|HTTPBearer)\b/.test(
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
      if (
        /\bFastAPI|APIRouter\b/.test(content) ||
        /@(?:app|router)\.(?:get|post|put|delete)\b/.test(content)
      ) {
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

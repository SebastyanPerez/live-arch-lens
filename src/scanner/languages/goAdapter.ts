import { ArchLayer, EndpointRouteRef, HttpCallRef, ModelFieldRef } from '../../shared/types';
import { getLineNumberAt, normalizeHttpRoute } from '../routeUtils';
import {
  LanguageAdapter,
  LanguageAnalysisContext,
  LayerClassificationHint,
} from './languageAdapter';

/**
 * Adaptador para Go (Gin, Echo, Fiber, Chi, net/http, GORM).
 */
export class GoAdapter implements LanguageAdapter {
  public readonly id = 'go';
  public readonly extensions: readonly string[] = ['.go'];

  public extractRoutes(ctx: LanguageAnalysisContext): EndpointRouteRef[] {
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
        lineNumber: getLineNumberAt(ctx.content, index),
      });
    };

    let match: RegExpExecArray | null;

    // Gin / Echo / Fiber / Chi: r.GET("/users", ...), app.Post("/orders", ...)
    const routerRe =
      /\b[A-Za-z0-9_]+\s*\.\s*(GET|POST|PUT|DELETE|PATCH|Get|Post|Put|Delete|Patch)\s*\(\s*"([^"]+)"/g;
    while ((match = routerRe.exec(ctx.content)) !== null) {
      addRoute(match[1], match[2], match.index);
    }

    // net/http: http.HandleFunc("/api/health", ...) o mux.HandleFunc("GET /users", ...)
    const handleFuncRe = /\b(?:http|mux|r|router)\s*\.\s*HandleFunc\s*\(\s*"([^"]+)"/g;
    while ((match = handleFuncRe.exec(ctx.content)) !== null) {
      const raw = match[1].trim();
      const parts = raw.split(/\s+/);
      if (parts.length === 2 && /^(GET|POST|PUT|DELETE|PATCH)$/i.test(parts[0])) {
        addRoute(parts[0], parts[1], match.index);
      } else {
        addRoute('ALL', raw, match.index);
      }
    }

    return routes;
  }

  public extractImports(ctx: LanguageAnalysisContext): string[] {
    const specs: string[] = [];
    let match: RegExpExecArray | null;

    const singleRe = /^\s*import\s+(?:[A-Za-z0-9_.]+\s+)?"([^"]+)"/gm;
    while ((match = singleRe.exec(ctx.content)) !== null) {
      specs.push(match[1]);
    }

    const blockRe = /import\s*\(([\s\S]{1,1500}?)\)/g;
    while ((match = blockRe.exec(ctx.content)) !== null) {
      const innerRe = /"([^"]+)"/g;
      let inner: RegExpExecArray | null;
      while ((inner = innerRe.exec(match[1])) !== null) {
        specs.push(inner[1]);
      }
    }

    return specs;
  }

  public extractSymbols(ctx: LanguageAnalysisContext): {
    symbols: string[];
    primaryLine: number | null;
  } {
    const symbols: string[] = [];
    let primaryLine: number | null = null;
    const typeRe = /^\s*type\s+([A-Z][A-Za-z0-9_]*)\s+(?:struct|interface)\b/gm;

    let match: RegExpExecArray | null;
    while ((match = typeRe.exec(ctx.content)) !== null) {
      if (!symbols.includes(match[1])) {
        symbols.push(match[1]);
        if (primaryLine === null) {
          primaryLine = getLineNumberAt(ctx.content, match.index);
        }
      }
    }

    return { symbols, primaryLine };
  }

  public extractPublicMethods(ctx: LanguageAnalysisContext): string[] {
    const methods: string[] = [];
    const lines = ctx.content.split(/\r?\n/);
    const fnRe = /^\s*func\s+(?:\([^)]+\)\s+)?([A-Z][A-Za-z0-9_]*)\s*\(/;

    for (const line of lines) {
      if (line.length > 300 || methods.length >= 6) {
        continue;
      }
      const name = fnRe.exec(line)?.[1];
      if (name && name !== 'Main' && !methods.includes(name)) {
        methods.push(name);
      }
    }
    return methods;
  }

  public extractModelFields(ctx: LanguageAnalysisContext): ModelFieldRef[] {
    const fields: ModelFieldRef[] = [];
    const seen = new Set<string>();
    const lines = ctx.content.split(/\r?\n/);
    const structFieldRe = /^\s+([A-Z][A-Za-z0-9_]*)\s+([*\[\]A-Za-z0-9_.]+)(?:\s+`([^`]+)`)?/;

    for (const line of lines) {
      if (line.length > 300 || fields.length >= 10) {
        continue;
      }
      const match = structFieldRe.exec(line);
      if (!match) {
        continue;
      }
      const name = match[1];
      const type = match[2];
      const tag = match[3] || '';
      if (seen.has(name) || name === 'Model') {
        continue;
      }
      seen.add(name);
      const relation =
        /primaryKey/i.test(tag) || name === 'ID'
          ? 'PK'
          : /foreignKey/i.test(tag) || (name.endsWith('ID') && name.length > 2)
            ? 'FK'
            : undefined;
      fields.push({ name, type, relation });
    }
    return fields;
  }

  public extractDocstring(ctx: LanguageAnalysisContext): string | undefined {
    const doc = /(?:^\s*\/\/[^\n]+\n){1,3}(?=\s*(?:package|type|func)\b)/m.exec(ctx.content);
    if (!doc) {
      return undefined;
    }
    const cleaned = doc[0]
      .replace(/^\s*\/\/\s?/gm, '')
      .replace(/\s+/g, ' ')
      .trim();
    return cleaned.length >= 8 ? cleaned.slice(0, 180) : undefined;
  }

  public classifyLayer(
    ctx: LanguageAnalysisContext,
    _httpCalls: HttpCallRef[],
    routes: EndpointRouteRef[]
  ): LayerClassificationHint | null {
    const { lowerRel, baseNameNoExt, content } = ctx;
    const lowerBase = baseNameNoExt.toLowerCase();

    if (
      /`(?:gorm|db|bson):"[^"]+"`/.test(content) ||
      /\bgorm\.Model\b/.test(content) ||
      /(?:^|\/)(?:models|entities|domain|schemas|dtos)\//.test(lowerRel) ||
      /(?:model|entity|schema|dto)$/.test(lowerBase)
    ) {
      return { layer: 'MODEL', summary: 'Go Struct / Model' };
    }

    if (
      routes.length > 0 ||
      /(?:^|\/)(?:handlers|controllers|routes|routers|http|api|delivery)\//.test(lowerRel) ||
      /(?:handler|controller|router|routes|endpoint)$/.test(lowerBase)
    ) {
      const summary =
        routes.length > 0
          ? routes
              .slice(0, 2)
              .map((r) => `${r.method} ${r.rawPath}`)
              .join(' · ')
          : 'Go HTTP Handler';
      return { layer: 'ENDPOINT', lineNumber: routes[0]?.lineNumber, summary };
    }

    if (
      /(?:^|\/)(?:services|usecases|repositories|repo|store|pkg|internal)\//.test(lowerRel) ||
      /(?:service|usecase|repository|repo|store|manager|worker)$/.test(lowerBase)
    ) {
      return { layer: 'SERVICE', summary: 'Go Service / Repository' };
    }

    return null;
  }

  public detectTechStack(ctx: LanguageAnalysisContext, _layer: ArchLayer): string {
    if (/\bgithub\.com\/gin-gonic\/gin\b|\*gin\.Context/.test(ctx.content)) return 'Go · Gin';
    if (/\bgithub\.com\/labstack\/echo\b|echo\.Context/.test(ctx.content)) return 'Go · Echo';
    if (/\bgithub\.com\/gofiber\/fiber\b|\*fiber\.Ctx/.test(ctx.content)) return 'Go · Fiber';
    if (/\bgorm\.io\/gorm\b|`gorm:"/.test(ctx.content)) return 'Go · GORM';
    return 'Go';
  }
}

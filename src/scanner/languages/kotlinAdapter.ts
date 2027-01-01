import { ArchLayer, EndpointRouteRef, HttpCallRef, ModelFieldRef } from '../../shared/types';
import { getLineNumberAt, joinRoutePaths, normalizeHttpRoute } from '../routeUtils';
import {
  LanguageAdapter,
  LanguageAnalysisContext,
  LayerClassificationHint,
} from './languageAdapter';

/**
 * Adaptador para Kotlin (Spring Boot, Ktor, Exposed/JPA).
 */
export class KotlinAdapter implements LanguageAdapter {
  public readonly id = 'kotlin';
  public readonly extensions: readonly string[] = ['.kt'];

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

    // Spring Boot en Kotlin: @RequestMapping("/api/orders") + @GetMapping("/{id}")
    const classMapping = /@RequestMapping\s*\(\s*(?:(?:value|path)\s*=\s*)?"([^"]+)"/.exec(
      ctx.content
    );
    const basePrefix = classMapping?.[1] || '';

    const springRe =
      /@(Get|Post|Put|Delete|Patch)Mapping(?:\s*\(\s*(?:(?:value|path)\s*=\s*)?"([^"]*)"[^)]*\))?/g;
    while ((match = springRe.exec(ctx.content)) !== null) {
      addRoute(match[1], joinRoutePaths(basePrefix, match[2] || ''), match.index);
    }

    // Ktor routing DSL: get("/users") { ... }
    const ktorRe = /^\s*(get|post|put|delete|patch)\s*\(\s*"([^"]+)"\s*\)\s*\{/gim;
    while ((match = ktorRe.exec(ctx.content)) !== null) {
      addRoute(match[1], match[2], match.index);
    }

    return routes;
  }

  public extractImports(ctx: LanguageAnalysisContext): string[] {
    const specs: string[] = [];
    const re = /^\s*import\s+([A-Za-z0-9_.]+)/gm;
    let match: RegExpExecArray | null;
    while ((match = re.exec(ctx.content)) !== null) {
      specs.push(match[1]);
    }
    return specs;
  }

  public extractSymbols(ctx: LanguageAnalysisContext): {
    symbols: string[];
    primaryLine: number | null;
  } {
    const symbols: string[] = [];
    let primaryLine: number | null = null;
    const re =
      /^\s*(?:public|internal|private|abstract|open|sealed|data)?\s*(?:data\s+)?(?:class|interface|object)\s+([A-Z][A-Za-z0-9_]*)/gm;
    let match: RegExpExecArray | null;
    while ((match = re.exec(ctx.content)) !== null) {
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
    const fnRe = /^\s*(?:override\s+)?(?:suspend\s+)?fun\s+([a-z][A-Za-z0-9_]*)\s*\(/;

    for (const line of lines) {
      if (line.length > 300 || methods.length >= 6) {
        continue;
      }
      if (/^\s*private\s+/.test(line)) {
        continue;
      }
      const name = fnRe.exec(line)?.[1];
      if (name && name !== 'main' && !methods.includes(name)) {
        methods.push(name);
      }
    }
    return methods;
  }

  public extractModelFields(ctx: LanguageAnalysisContext): ModelFieldRef[] {
    const fields: ModelFieldRef[] = [];
    const seen = new Set<string>();
    const lines = ctx.content.split(/\r?\n/);
    let pendingRel: 'PK' | 'FK' | undefined;

    const propRe = /^\s*(?:val|var)\s+([a-z][A-Za-z0-9_]*)\s*:\s*([A-Za-z0-9_<>, ?]+)/;

    for (const line of lines) {
      if (line.length > 300 || fields.length >= 10) {
        continue;
      }
      if (/@Id\b/.test(line)) {
        pendingRel = 'PK';
        continue;
      }
      if (/@(?:ManyToOne|OneToOne|JoinColumn)\b/.test(line)) {
        pendingRel = 'FK';
        continue;
      }
      const match = propRe.exec(line);
      if (match) {
        const name = match[1];
        if (!seen.has(name)) {
          seen.add(name);
          const relation =
            pendingRel ?? (name === 'id' ? 'PK' : name.endsWith('Id') ? 'FK' : undefined);
          fields.push({ name, type: match[2].trim(), relation });
        }
        pendingRel = undefined;
      }
    }
    return fields;
  }

  public classifyLayer(
    ctx: LanguageAnalysisContext,
    _httpCalls: HttpCallRef[],
    routes: EndpointRouteRef[]
  ): LayerClassificationHint | null {
    const { lowerRel, baseNameNoExt, content } = ctx;
    const lowerBase = baseNameNoExt.toLowerCase();

    if (
      /@(?:Entity|Table|Document)\b/.test(content) ||
      /(?:^|\/)(?:models|entities|domain|dtos)\//.test(lowerRel) ||
      /(?:model|entity|dto)$/.test(lowerBase)
    ) {
      return { layer: 'MODEL', summary: 'Kotlin Entity / Data Class' };
    }

    if (
      routes.length > 0 ||
      /@(?:RestController|Controller)\b/.test(content) ||
      /(?:^|\/)(?:controllers|routes|routing|endpoints|api)\//.test(lowerRel) ||
      /(?:controller|routes|routing|endpoint)$/.test(lowerBase)
    ) {
      const summary =
        routes.length > 0
          ? routes
              .slice(0, 2)
              .map((r) => `${r.method} ${r.rawPath}`)
              .join(' · ')
          : 'Kotlin Controller';
      return { layer: 'ENDPOINT', lineNumber: routes[0]?.lineNumber, summary };
    }

    if (
      /@(?:Service|Repository|Component)\b|\bJpaRepository\b/.test(content) ||
      /(?:^|\/)(?:services|repositories|usecases)\//.test(lowerRel) ||
      /(?:service|repository|repo|usecase)$/.test(lowerBase)
    ) {
      return { layer: 'SERVICE', summary: 'Kotlin Service / Repository' };
    }

    if (
      /@Composable\b/.test(content) ||
      /(?:^|\/)(?:ui|screens|views|components)\//.test(lowerRel)
    ) {
      return { layer: 'FRONTEND', summary: 'Jetpack Compose UI' };
    }

    return null;
  }

  public detectTechStack(ctx: LanguageAnalysisContext, _layer: ArchLayer): string {
    if (/@Composable\b/.test(ctx.content)) return 'Kotlin · Compose';
    if (/\bio\.ktor\b/.test(ctx.content)) return 'Kotlin · Ktor';
    if (/@(?:Entity|Table)\b/.test(ctx.content)) return 'Kotlin · JPA';
    if (/@(?:RestController|GetMapping|Service|Repository)\b/.test(ctx.content)) {
      return 'Kotlin · Spring Boot';
    }
    return 'Kotlin';
  }
}

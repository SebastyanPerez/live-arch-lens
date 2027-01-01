import { ArchLayer, EndpointRouteRef, HttpCallRef, ModelFieldRef } from '../../shared/types';
import { getLineNumberAt, joinRoutePaths, normalizeHttpRoute } from '../routeUtils';
import {
  LanguageAdapter,
  LanguageAnalysisContext,
  LayerClassificationHint,
} from './languageAdapter';

/**
 * Adaptador para C# / .NET (ASP.NET Core, Minimal APIs, Entity Framework Core).
 */
export class CSharpAdapter implements LanguageAdapter {
  public readonly id = 'csharp';
  public readonly extensions: readonly string[] = ['.cs'];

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

    const classRouteMatch = /\[Route\s*\(\s*"([^"]+)"\s*\)\]/.exec(ctx.content);
    let basePrefix = classRouteMatch?.[1] || '';
    if (basePrefix.includes('[controller]')) {
      const ctrlName = ctx.baseNameNoExt.replace(/Controller$/i, '').toLowerCase();
      basePrefix = basePrefix.replace(/\[controller\]/gi, ctrlName);
    }

    let match: RegExpExecArray | null;

    // [HttpGet("items/{id}")], [HttpPost]
    const attrRe = /\[Http(Get|Post|Put|Delete|Patch)(?:\s*\(\s*"([^"]*)"\s*\))?\]/g;
    while ((match = attrRe.exec(ctx.content)) !== null) {
      const full = joinRoutePaths(basePrefix, match[2] || '');
      addRoute(match[1], full, match.index);
    }

    // Minimal API: app.MapGet("/api/users", ...)
    const minimalRe = /\b(?:app|group|routes)\s*\.\s*Map(Get|Post|Put|Delete|Patch)\s*\(\s*"([^"]+)"/g;
    while ((match = minimalRe.exec(ctx.content)) !== null) {
      addRoute(match[1], match[2], match.index);
    }

    return routes;
  }

  public extractImports(ctx: LanguageAnalysisContext): string[] {
    const specs: string[] = [];
    const re = /^\s*using\s+(?:static\s+)?([A-Za-z0-9_.]+)\s*;/gm;
    let match: RegExpExecArray | null;
    while ((match = re.exec(ctx.content)) !== null) {
      if (!match[1].startsWith('System') && !match[1].startsWith('Microsoft.')) {
        specs.push(match[1]);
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
    const re =
      /^\s*(?:public|internal|private|protected)?\s*(?:abstract|sealed|static|partial)?\s*(?:class|interface|record|struct)\s+([A-Z][A-Za-z0-9_]*)/gm;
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
    const methodRe =
      /^\s*public\s+(?:async\s+)?(?:virtual\s+|override\s+|static\s+)?[A-Za-z0-9_<>\[\]?, ]+\s+([A-Z][A-Za-z0-9_]*)\s*\(/;

    for (const line of lines) {
      if (line.length > 300 || methods.length >= 6) {
        continue;
      }
      const name = methodRe.exec(line)?.[1];
      if (name && name !== ctx.baseNameNoExt && !methods.includes(name)) {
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

    const propRe =
      /^\s*public\s+(?:virtual\s+|required\s+)?([A-Za-z0-9_<>\[\]?]+)\s+([A-Z][A-Za-z0-9_]*)\s*\{\s*get;/;

    for (const line of lines) {
      if (line.length > 300 || fields.length >= 10) {
        continue;
      }
      if (/\[Key\]/.test(line)) {
        pendingRel = 'PK';
        continue;
      }
      if (/\[ForeignKey\b/.test(line)) {
        pendingRel = 'FK';
        continue;
      }
      const match = propRe.exec(line);
      if (match) {
        const type = match[1];
        const name = match[2];
        if (!seen.has(name)) {
          seen.add(name);
          const relation =
            pendingRel ??
            (name === 'Id' ? 'PK' : name.endsWith('Id') && name.length > 2 ? 'FK' : undefined);
          fields.push({ name, type, relation });
        }
        pendingRel = undefined;
      }
    }
    return fields;
  }

  public extractDocstring(ctx: LanguageAnalysisContext): string | undefined {
    const summaryMatch = /<summary>([\s\S]{8,240}?)<\/summary>/.exec(ctx.content);
    if (!summaryMatch) {
      return undefined;
    }
    const cleaned = summaryMatch[1]
      .replace(/^\s*\/\/\/\s?/gm, '')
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
      /\[(?:Table|Key|EntityTypeConfiguration)\b|\bDbSet<|\b:\s*DbContext\b/.test(content) ||
      /(?:^|\/)(?:models|entities|domain\/entities|dtos|data\/entities)\//.test(lowerRel) ||
      /(?:model|entity|dto|dbcontext)$/.test(lowerBase)
    ) {
      return { layer: 'MODEL', summary: 'C# Entity / Model' };
    }

    if (
      routes.length > 0 ||
      /\[ApiController\]|\b:\s*ControllerBase\b|\b:\s*Controller\b/.test(content) ||
      /(?:^|\/)(?:controllers|endpoints|api)\//.test(lowerRel) ||
      /(?:controller|endpoint)$/.test(lowerBase)
    ) {
      const summary =
        routes.length > 0
          ? routes
              .slice(0, 2)
              .map((r) => `${r.method} ${r.rawPath}`)
              .join(' · ')
          : 'ASP.NET Controller';
      return { layer: 'ENDPOINT', lineNumber: routes[0]?.lineNumber, summary };
    }

    if (
      /(?:^|\/)(?:services|repositories|usecases|application|business|handlers)\//.test(lowerRel) ||
      /(?:service|repository|repo|handler|manager|usecase)$/.test(lowerBase)
    ) {
      return { layer: 'SERVICE', summary: 'C# Service / Repository' };
    }

    return null;
  }

  public detectTechStack(ctx: LanguageAnalysisContext, _layer: ArchLayer): string {
    if (/\bMicrosoft\.EntityFrameworkCore\b|\bDbContext\b|\bDbSet</.test(ctx.content)) {
      return 'C# · EF Core';
    }
    if (/\bMicrosoft\.AspNetCore\b|\[ApiController\]|\bControllerBase\b/.test(ctx.content)) {
      return 'C# · ASP.NET Core';
    }
    return 'C# · .NET';
  }
}

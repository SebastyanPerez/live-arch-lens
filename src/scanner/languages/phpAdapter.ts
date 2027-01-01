import { ArchLayer, EndpointRouteRef, HttpCallRef, ModelFieldRef } from '../../shared/types';
import { getLineNumberAt, normalizeHttpRoute } from '../routeUtils';
import {
  LanguageAdapter,
  LanguageAnalysisContext,
  LayerClassificationHint,
} from './languageAdapter';

/**
 * Adaptador para PHP (Laravel, Symfony, Eloquent, Doctrine).
 */
export class PhpAdapter implements LanguageAdapter {
  public readonly id = 'php';
  public readonly extensions: readonly string[] = ['.php'];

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

    // Laravel: Route::get('/users', ...)
    const laravelRe = /\bRoute::(get|post|put|delete|patch)\s*\(\s*['"]([^'"]+)['"]/gi;
    while ((match = laravelRe.exec(ctx.content)) !== null) {
      addRoute(match[1], match[2], match.index);
    }

    // Symfony 8 Attribute: #[Route('/users', methods: ['GET'])]
    const symfonyRe =
      /#\[Route\s*\(\s*['"]([^'"]+)['"](?:[^\]]{0,120}?methods\s*:\s*\[\s*['"]([A-Za-z]+)['"])?/gi;
    while ((match = symfonyRe.exec(ctx.content)) !== null) {
      addRoute(match[2] || 'GET', match[1], match.index);
    }

    return routes;
  }

  public extractImports(ctx: LanguageAnalysisContext): string[] {
    const specs: string[] = [];
    const re = /^\s*use\s+([A-Za-z0-9_\\]+)(?:\s+as\s+[A-Za-z0-9_]+)?\s*;/gm;
    let match: RegExpExecArray | null;
    while ((match = re.exec(ctx.content)) !== null) {
      specs.push(match[1].replace(/\\/g, '/'));
    }
    return specs;
  }

  public extractSymbols(ctx: LanguageAnalysisContext): {
    symbols: string[];
    primaryLine: number | null;
  } {
    const symbols: string[] = [];
    let primaryLine: number | null = null;
    const re = /^\s*(?:final\s+|abstract\s+)?(?:class|interface|trait)\s+([A-Za-z_][A-Za-z0-9_]*)/gm;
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
    const fnRe = /^\s*public\s+(?:static\s+)?function\s+([a-zA-Z_][a-zA-Z0-9_]*)\s*\(/;

    for (const line of lines) {
      if (line.length > 300 || methods.length >= 6) {
        continue;
      }
      const name = fnRe.exec(line)?.[1];
      if (name && !name.startsWith('__') && !methods.includes(name)) {
        methods.push(name);
      }
    }
    return methods;
  }

  public extractModelFields(ctx: LanguageAnalysisContext): ModelFieldRef[] {
    const fields: ModelFieldRef[] = [];
    const seen = new Set<string>();

    // Laravel $fillable = ['name', 'email', 'user_id'];
    const fillableMatch = /\$fillable\s*=\s*\[([\s\S]{1,500}?)\]/.exec(ctx.content);
    if (fillableMatch) {
      const itemRe = /['"]([a-zA-Z0-9_]+)['"]/g;
      let m: RegExpExecArray | null;
      while ((m = itemRe.exec(fillableMatch[1])) !== null && fields.length < 10) {
        const name = m[1];
        if (!seen.has(name)) {
          seen.add(name);
          const relation = name === 'id' ? 'PK' : name.endsWith('_id') ? 'FK' : undefined;
          fields.push({ name, relation });
        }
      }
    }

    // Typed PHP 8 properties
    const propRe =
      /^\s*(?:private|protected|public)\s+(?:readonly\s+)?(\??[A-Za-z0-9_\\|]+)\s+\$([a-zA-Z_][a-zA-Z0-9_]*)/gm;
    let match: RegExpExecArray | null;
    while ((match = propRe.exec(ctx.content)) !== null && fields.length < 10) {
      const name = match[2];
      if (seen.has(name) || name === 'fillable' || name === 'table' || name === 'casts') {
        continue;
      }
      seen.add(name);
      const relation = name === 'id' ? 'PK' : name.endsWith('_id') ? 'FK' : undefined;
      fields.push({ name, type: match[1], relation });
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
      /\bextends\s+(?:Model|Authenticatable|Pivot)\b|#\[ORM\\Entity\b|\$table\s*=/.test(content) ||
      /(?:^|\/)(?:models|entities|entity)\//.test(lowerRel) ||
      /(?:model|entity)$/.test(lowerBase)
    ) {
      return { layer: 'MODEL', summary: 'PHP Model / Entity' };
    }

    if (
      routes.length > 0 ||
      /\bextends\s+(?:Controller|AbstractController)\b/.test(content) ||
      /(?:^|\/)(?:controllers|routes|http\/controllers)\//.test(lowerRel) ||
      /(?:controller|routes)$/.test(lowerBase)
    ) {
      const summary =
        routes.length > 0
          ? routes
              .slice(0, 2)
              .map((r) => `${r.method} ${r.rawPath}`)
              .join(' · ')
          : 'PHP Controller';
      return { layer: 'ENDPOINT', lineNumber: routes[0]?.lineNumber, summary };
    }

    if (
      /(?:^|\/)(?:services|repositories|actions|usecases|jobs)\//.test(lowerRel) ||
      /(?:service|repository|action|job|handler)$/.test(lowerBase)
    ) {
      return { layer: 'SERVICE', summary: 'PHP Service / Action' };
    }

    return null;
  }

  public detectTechStack(ctx: LanguageAnalysisContext, _layer: ArchLayer): string {
    if (/\bIlluminate\\|\bRoute::|\bextends\s+Model\b/.test(ctx.content)) return 'PHP · Laravel';
    if (/\bSymfony\\|#\[Route\b|#\[ORM\\/.test(ctx.content)) return 'PHP · Symfony';
    return 'PHP';
  }
}

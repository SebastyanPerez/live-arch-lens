import { EndpointRouteRef, HttpCallRef, ModelFieldRef } from '../../shared/types';
import { getLineNumberAt, normalizeHttpRoute } from '../routeUtils';
import {
  LanguageAdapter,
  LanguageAnalysisContext,
  LayerClassificationHint,
} from './languageAdapter';

/**
 * Adaptador universal de respaldo (Fallback) para lenguajes sin adaptador dedicado
 * (Rust, Ruby, Swift, Elixir, Scala, C++, etc.).
 * Usa convenciones estándar de arquitectura (carpetas/sufijos), rutas HTTP comunes
 * e imports genéricos sin dependencias externas.
 */
export class GenericFallbackAdapter implements LanguageAdapter {
  public readonly id = 'generic';
  public readonly extensions: readonly string[] = [
    '.rs',
    '.rb',
    '.swift',
    '.ex',
    '.exs',
    '.scala',
  ];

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

    // Rust Actix/Rocket: #[get("/users")]
    const rustAttrRe = /#\[(get|post|put|delete|patch)\s*\(\s*"([^"]+)"/gi;
    while ((match = rustAttrRe.exec(ctx.content)) !== null) {
      addRoute(match[1], match[2], match.index);
    }

    // Rust Axum: .route("/users", get(handler))
    const axumRe = /\.route\s*\(\s*"([^"]+)"\s*,\s*(get|post|put|delete|patch)\s*\(/gi;
    while ((match = axumRe.exec(ctx.content)) !== null) {
      addRoute(match[2], match[1], match.index);
    }

    // Ruby Rails / Sinatra: get '/users'
    const rubyRe = /^\s*(get|post|put|delete|patch)\s+['"]([^'"]+)['"]/gim;
    while ((match = rubyRe.exec(ctx.content)) !== null) {
      addRoute(match[1], match[2], match.index);
    }

    return routes;
  }

  public extractImports(ctx: LanguageAnalysisContext): string[] {
    const specs: string[] = [];
    let match: RegExpExecArray | null;

    // Rust / Elixir / Scala / Swift / Ruby
    const rustUseRe = /^\s*use\s+(?:crate::)?([A-Za-z0-9_:]+)\s*;/gm;
    while ((match = rustUseRe.exec(ctx.content)) !== null) {
      specs.push(match[1].replace(/::/g, '/'));
    }

    const rubyReqRe = /^\s*require(?:_relative)?\s+['"]([^'"]+)['"]/gm;
    while ((match = rubyReqRe.exec(ctx.content)) !== null) {
      specs.push(match[1]);
    }

    const importRe = /^\s*import\s+([A-Za-z0-9_.]+)/gm;
    while ((match = importRe.exec(ctx.content)) !== null) {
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
      /^\s*(?:pub\s+)?(?:struct|enum|trait|class|module|defmodule|object|case\s+class|protocol)\s+([A-Za-z_][A-Za-z0-9_]*)/gm;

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
    const fnRe =
      /^\s*(?:pub\s+(?:async\s+)?fn|def|func|public\s+func)\s+([a-zA-Z_][a-zA-Z0-9_]*)\s*\(?/;

    for (const line of lines) {
      if (line.length > 300 || methods.length >= 6) {
        continue;
      }
      const match = fnRe.exec(line);
      const name = match?.[1];
      if (name && !name.startsWith('_') && name !== 'main' && !methods.includes(name)) {
        methods.push(name);
      }
    }
    return methods;
  }

  public extractModelFields(ctx: LanguageAnalysisContext): ModelFieldRef[] {
    const fields: ModelFieldRef[] = [];
    const seen = new Set<string>();
    const lines = ctx.content.split(/\r?\n/);

    // Rust struct fields: pub id: i64, / Swift var id: Int
    const fieldRe =
      /^\s*(?:pub\s+|var\s+|let\s+)?([a-z][a-zA-Z0-9_]*)\s*:\s*([A-Za-z0-9_<>\[\]?]+)/;

    for (const line of lines) {
      if (line.length > 300 || fields.length >= 10) {
        continue;
      }
      const match = fieldRe.exec(line);
      if (!match) {
        continue;
      }
      const name = match[1];
      if (seen.has(name)) {
        continue;
      }
      seen.add(name);
      const relation =
        name === 'id' ? 'PK' : name.endsWith('_id') || name.endsWith('Id') ? 'FK' : undefined;
      fields.push({ name, type: match[2], relation });
    }
    return fields;
  }

  public classifyLayer(
    ctx: LanguageAnalysisContext,
    httpCalls: HttpCallRef[],
    routes: EndpointRouteRef[]
  ): LayerClassificationHint | null {
    const { lowerRel, baseNameNoExt, content } = ctx;
    const lowerBase = baseNameNoExt.toLowerCase();

    if (
      /(?:^|\/)(?:models|entities|schemas|dtos|domain\/entities|db)\//.test(lowerRel) ||
      /(?:model|entity|schema|dto)$/.test(lowerBase) ||
      /<\s*ApplicationRecord\b|#\[derive\([^\]]*(?:Queryable|Insertable|FromRow)/.test(content)
    ) {
      return { layer: 'MODEL', summary: 'Data Model / Entity' };
    }

    if (
      routes.length > 0 ||
      /(?:^|\/)(?:controllers|routes|routers|handlers|endpoints|api)\//.test(lowerRel) ||
      /(?:controller|router|routes|handler|endpoint)$/.test(lowerBase)
    ) {
      const summary =
        routes.length > 0
          ? routes
              .slice(0, 2)
              .map((r) => `${r.method} ${r.rawPath}`)
              .join(' · ')
          : 'API Controller / Handler';
      return { layer: 'ENDPOINT', lineNumber: routes[0]?.lineNumber, summary };
    }

    if (
      /(?:^|\/)(?:services|usecases|repositories|business|core|logic|workers)\//.test(lowerRel) ||
      /(?:service|usecase|repository|repo|manager|worker|processor)$/.test(lowerBase)
    ) {
      return { layer: 'SERVICE', summary: 'Business Logic / Service' };
    }

    if (
      /(?:^|\/)(?:views|screens|components|pages|ui|presentation)\//.test(lowerRel) ||
      /(?:view|screen|page|component)$/.test(lowerBase) ||
      /\bstruct\s+[A-Za-z0-9_]+\s*:\s*View\b/.test(content) ||
      httpCalls.length > 0
    ) {
      return {
        layer: 'FRONTEND',
        lineNumber: httpCalls[0]?.lineNumber,
        summary: httpCalls.length > 0 ? `${httpCalls.length} HTTP call(s)` : 'UI View / Client',
      };
    }

    return null;
  }

  public detectTechStack(ctx: LanguageAnalysisContext): string {
    switch (ctx.ext) {
      case '.rs':
        if (/\baxum\b/.test(ctx.content)) return 'Rust · Axum';
        if (/\bactix_web\b/.test(ctx.content)) return 'Rust · Actix';
        if (/\bdiesel|sqlx\b/.test(ctx.content)) return 'Rust · SQL';
        return 'Rust';
      case '.rb':
        if (/\bApplicationController|ApplicationRecord|ActiveRecord\b/.test(ctx.content)) {
          return 'Ruby · Rails';
        }
        return 'Ruby';
      case '.swift':
        if (/\bSwiftUI\b/.test(ctx.content)) return 'SwiftUI';
        return 'Swift';
      case '.ex':
      case '.exs':
        if (/\bPhoenix\b/.test(ctx.content)) return 'Elixir · Phoenix';
        return 'Elixir';
      case '.scala':
        return 'Scala';
      default:
        return ctx.ext.replace(/^\./, '').toUpperCase() || 'Source';
    }
  }
}

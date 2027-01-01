import { ArchLayer, EndpointRouteRef, HttpCallRef } from '../../shared/types';
import {
  LanguageAdapter,
  LanguageAnalysisContext,
  LayerClassificationHint,
} from './languageAdapter';

/**
 * Adaptador para Single File Components de Frontend: Vue (.vue) y Svelte (.svelte).
 */
export class FrontendSfcAdapter implements LanguageAdapter {
  public readonly id = 'frontend-sfc';
  public readonly extensions: readonly string[] = ['.vue', '.svelte'];

  public extractImports(ctx: LanguageAnalysisContext): string[] {
    const specs: string[] = [];
    const esRe =
      /\bimport\s+(?:type\s+)?(?:[\s\S]*?\s+from\s+)?['"]([^'"]+)['"]|\brequire\s*\(\s*['"]([^'"]+)['"]\s*\)/g;
    let match: RegExpExecArray | null;
    while ((match = esRe.exec(ctx.content)) !== null) {
      const target = match[1] || match[2];
      if (target) {
        specs.push(target);
      }
    }
    return specs;
  }

  public extractSymbols(ctx: LanguageAnalysisContext): {
    symbols: string[];
    primaryLine: number | null;
  } {
    return {
      symbols: [ctx.baseNameNoExt],
      primaryLine: 1,
    };
  }

  public extractPublicMethods(ctx: LanguageAnalysisContext): string[] {
    const methods: string[] = [];
    const lines = ctx.content.split(/\r?\n/);
    const fnRe = /^\s*(?:export\s+)?(?:async\s+)?function\s+([a-zA-Z_][a-zA-Z0-9_]*)\s*\(/;
    const arrowRe = /^\s*(?:export\s+)?const\s+([a-z][a-zA-Z0-9_]*)\s*=\s*(?:async\s*)?\(/;

    for (const line of lines) {
      if (line.length > 300 || methods.length >= 6) {
        continue;
      }
      const name = fnRe.exec(line)?.[1] ?? arrowRe.exec(line)?.[1];
      if (name && !methods.includes(name)) {
        methods.push(name);
      }
    }
    return methods;
  }

  public classifyLayer(
    ctx: LanguageAnalysisContext,
    httpCalls: HttpCallRef[],
    _routes: EndpointRouteRef[]
  ): LayerClassificationHint {
    const summary =
      httpCalls.length > 0
        ? `${httpCalls.length} HTTP call${httpCalls.length > 1 ? 's' : ''} (${httpCalls[0].method} ${httpCalls[0].normalizedPath})`
        : ctx.ext === '.vue'
          ? 'Vue Component'
          : 'Svelte Component';

    return {
      layer: 'FRONTEND',
      lineNumber: httpCalls[0]?.lineNumber ?? 1,
      summary,
    };
  }

  public detectTechStack(ctx: LanguageAnalysisContext, _layer: ArchLayer): string {
    return ctx.ext === '.vue' ? 'Vue' : 'Svelte';
  }
}

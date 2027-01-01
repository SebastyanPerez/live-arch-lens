import {
  ArchLayer,
  EndpointRouteRef,
  HttpCallRef,
  ModelFieldRef,
} from '../../shared/types';

export interface LanguageAnalysisContext {
  content: string;
  relativePath: string;
  lowerRel: string;
  baseNameNoExt: string;
  ext: string;
}

export interface LayerClassificationHint {
  layer: ArchLayer;
  lineNumber?: number;
  summary: string;
}

/**
 * Contrato Strategy para analizadores de lenguaje ligeros y sin dependencias externas.
 * Cada adaptador se ejecuta únicamente para las extensiones que declara (O(1) en lookup).
 */
export interface LanguageAdapter {
  readonly id: string;
  readonly extensions: readonly string[];

  extractRoutes?(ctx: LanguageAnalysisContext): EndpointRouteRef[];
  extractImports?(ctx: LanguageAnalysisContext): string[];
  extractSymbols?(ctx: LanguageAnalysisContext): {
    symbols: string[];
    primaryLine: number | null;
  };
  extractPublicMethods?(ctx: LanguageAnalysisContext): string[];
  extractModelFields?(ctx: LanguageAnalysisContext): ModelFieldRef[];
  extractDocstring?(ctx: LanguageAnalysisContext): string | undefined;
  classifyLayer?(
    ctx: LanguageAnalysisContext,
    httpCalls: HttpCallRef[],
    routes: EndpointRouteRef[]
  ): LayerClassificationHint | null;
  detectTechStack(ctx: LanguageAnalysisContext, layer: ArchLayer): string;
}

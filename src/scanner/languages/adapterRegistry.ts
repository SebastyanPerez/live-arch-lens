import { CSharpAdapter } from './csharpAdapter';
import { FrontendSfcAdapter } from './frontendSfcAdapter';
import { GenericFallbackAdapter } from './genericAdapter';
import { GoAdapter } from './goAdapter';
import { KotlinAdapter } from './kotlinAdapter';
import { LanguageAdapter } from './languageAdapter';
import { PhpAdapter } from './phpAdapter';

/**
 * Registro central (Strategy Registry) de adaptadores de lenguaje por extensión.
 * Permite resolver en O(1) el adaptador correcto para cada archivo y exponer
 * automáticamente las extensiones soportadas al colector de archivos.
 */
export class LanguageAdapterRegistry {
  private readonly byExtension = new Map<string, LanguageAdapter>();
  private readonly fallback: LanguageAdapter;

  constructor(adapters?: LanguageAdapter[], fallback?: LanguageAdapter) {
    this.fallback = fallback ?? new GenericFallbackAdapter();
    const initialAdapters = adapters ?? [
      new GoAdapter(),
      new CSharpAdapter(),
      new PhpAdapter(),
      new KotlinAdapter(),
      new FrontendSfcAdapter(),
      this.fallback,
    ];

    for (const adapter of initialAdapters) {
      this.register(adapter);
    }
  }

  public register(adapter: LanguageAdapter): void {
    for (const ext of adapter.extensions) {
      this.byExtension.set(ext.toLowerCase(), adapter);
    }
  }

  /**
   * Devuelve el adaptador dedicado para la extensión (o undefined si el archivo
   * pertenece a los lenguajes núcleo manejados directamente por FileAnalyzer).
   */
  public getAdapter(ext: string): LanguageAdapter | undefined {
    return this.byExtension.get(ext.toLowerCase());
  }

  public getFallbackAdapter(): LanguageAdapter {
    return this.fallback;
  }

  public getSupportedExtensions(): string[] {
    return Array.from(this.byExtension.keys());
  }
}

export const defaultLanguageRegistry = new LanguageAdapterRegistry();

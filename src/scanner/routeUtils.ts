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
 * Calcula el número de línea (1-based) para un índice de carácter dentro del archivo.
 */
export function getLineNumberAt(content: string, index: number): number {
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
  clean = clean.replace(/^https?:\/\/[^/]+/i, '');
  clean = clean.replace(/^\$(?:\{[^}]+\}|[A-Za-z_][A-Za-z0-9_]*)/, '');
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

export function joinRoutePaths(prefix: string, subPath: string): string {
  const a = prefix.trim().replace(/\/+$/, '');
  const b = subPath.trim().replace(/^\/+/, '');
  const combined = [a, b].filter(Boolean).join('/');
  return combined.startsWith('/') ? combined : '/' + combined;
}

/**
 * Infiere el módulo o dominio de negocio de un archivo a partir de su ruta relativa,
 * ignorando carpetas técnicas de lenguaje o capa arquitectónica.
 */
export function inferModuleName(relativePath: string): string {
  const dirs = relativePath.split('/').slice(0, -1).filter(Boolean);
  if (dirs.length === 0) {
    return 'root';
  }

  for (let i = 0; i < dirs.length - 1; i++) {
    if (EXPLICIT_DOMAIN_CONTAINERS.has(dirs[i].toLowerCase())) {
      return dirs[i + 1];
    }
  }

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

  for (const seg of dirs) {
    if (!TECHNICAL_PATH_SEGMENTS.has(seg.toLowerCase())) {
      return seg;
    }
  }

  const first = dirs[0].toLowerCase();
  if (first !== 'src' && first !== 'lib' && first !== 'app') {
    return dirs[0];
  }
  return 'core';
}

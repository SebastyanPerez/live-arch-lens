import * as path from 'path';

/**
 * Valida que `targetPath` pertenezca estrictamente a alguno de los directorios raíz
 * en `rootPaths`, evitando Path Traversal y colisiones con carpetas hermanas de prefijo similar.
 */
export function isPathInsideRoots(targetPath: string, rootPaths: string[]): boolean {
  if (!targetPath || rootPaths.length === 0) {
    return false;
  }

  const resolvedTarget = path.resolve(targetPath);
  return rootPaths.some((rootPath) => {
    const resolvedRoot = path.resolve(rootPath);
    const rel = path.relative(resolvedRoot, resolvedTarget);
    return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
  });
}

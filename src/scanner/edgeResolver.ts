import * as path from 'path';
import {
  ArchEdgeData,
  ArchLayer,
  ArchNodeData,
  EndpointRouteRef,
  HttpCallRef,
} from '../shared/types';
import { ParsedFileRecord } from './scannerTypes';

const EDGE_REGEX = {
  javaFieldInjection:
    /\b(?:private|protected|public)\s+(?:final\s+)?([A-Z][A-Za-z0-9_]+)\s+[a-z][A-Za-z0-9_]*\s*;/g,
  tsConstructorInjection:
    /\b(?:private|public|protected|readonly)\s+[a-z][A-Za-z0-9_]*\s*:\s*([A-Z][A-Za-z0-9_]+)/g,
  classImplements:
    /\bclass\s+[A-Za-z0-9_]+(?:\s+extends\s+[A-Za-z0-9_<>]+)?\s+implements\s+([A-Za-z0-9_,\s<>]+)/g,
};

/**
 * Resuelve las relaciones dirigidas (`edges`) entre archivos analizados:
 * HTTP (Frontend/Client -> Endpoint), Interfaces -> Implementaciones, Imports,
 * Inyecciones de constructor/campo y referencias simbólicas a capas inferiores.
 */
export class EdgeResolver {
  public resolveEdges(records: ParsedFileRecord[]): ArchEdgeData[] {
    const edges: ArchEdgeData[] = [];
    const seenEdges = new Set<string>();

    const recordByAbsPath = new Map<string, ParsedFileRecord>();
    const recordByNoExtAbs = new Map<string, ParsedFileRecord>();
    const recordsBySymbol = new Map<string, ParsedFileRecord[]>();

    for (const rec of records) {
      const normalizedAbs = path.normalize(rec.node.filePath);
      recordByAbsPath.set(normalizedAbs, rec);

      const withoutExt = normalizedAbs.slice(0, normalizedAbs.length - rec.ext.length);
      recordByNoExtAbs.set(withoutExt.toLowerCase(), rec);

      const candidateSymbols = new Set<string>([
        rec.baseNameNoExt,
        ...(rec.node.symbols ?? []),
      ]);

      for (const sym of candidateSymbols) {
        if (!sym || sym.length < 3 || sym === 'index' || sym === 'App') {
          continue;
        }
        const list = recordsBySymbol.get(sym) ?? [];
        list.push(rec);
        recordsBySymbol.set(sym, list);
      }
    }

    const addEdge = (
      source: ArchNodeData,
      target: ArchNodeData,
      kind: ArchEdgeData['kind'],
      label?: string
    ) => {
      if (source.id === target.id) {
        return;
      }
      const edgeKey = `${source.id}->${target.id}`;
      if (seenEdges.has(edgeKey)) {
        return;
      }
      seenEdges.add(edgeKey);
      edges.push({
        id: `e:${source.id}->${target.id}`,
        source: source.id,
        target: target.id,
        kind,
        label,
        animated: source.recentlyModified || target.recentlyModified || kind === 'HTTP',
      });
    };

    // 1. Emparejar llamadas HTTP: FRONTEND / CLIENT -> ENDPOINT
    const endpointRecords = records.filter(
      (r) => r.node.layer === 'ENDPOINT' && r.node.routes?.length
    );
    for (const sourceRec of records) {
      if (!sourceRec.node.httpCalls?.length) {
        continue;
      }
      for (const call of sourceRec.node.httpCalls) {
        for (const epRec of endpointRecords) {
          const matchedRoute = epRec.node.routes?.find((route) =>
            this.routesMatch(call, route)
          );
          if (matchedRoute) {
            addEdge(
              sourceRec.node,
              epRec.node,
              'HTTP',
              `${call.method} ${matchedRoute.normalizedPath}`
            );
          }
        }
      }
    }

    // 2. Interfaces -> Implementaciones (Java Spring `*ServiceImpl` y Flutter `*RepositoryImpl`)
    const implementedInterfacesByNode = new Map<string, Set<string>>();
    for (const rec of records) {
      const implInterfaces = this.extractImplementedInterfaces(rec.content);
      if (implInterfaces.length === 0) {
        continue;
      }
      const targetInterfaceNodeIds = new Set<string>();
      for (const ifaceName of implInterfaces) {
        const candidates = recordsBySymbol.get(ifaceName) ?? [];
        for (const ifaceRec of candidates) {
          if (ifaceRec.node.id !== rec.node.id && ifaceRec.node.layer === rec.node.layer) {
            targetInterfaceNodeIds.add(ifaceRec.node.id);
            addEdge(ifaceRec.node, rec.node, 'INJECTION', 'impl');
          }
        }
      }
      if (targetInterfaceNodeIds.size > 0) {
        implementedInterfacesByNode.set(rec.node.id, targetInterfaceNodeIds);
      }
    }

    // 3. Imports resueltos, inyecciones y referencias simbólicas downstream
    for (const sourceRec of records) {
      const sourceDir = path.dirname(sourceRec.node.filePath);
      const implementedByThis = implementedInterfacesByNode.get(sourceRec.node.id);

      for (const spec of sourceRec.importSpecifiers) {
        const resolvedTarget = this.resolveImportTarget(
          sourceRec.workspaceRoot,
          sourceDir,
          spec,
          sourceRec.ext,
          recordByAbsPath,
          recordByNoExtAbs
        );
        if (resolvedTarget) {
          if (implementedByThis?.has(resolvedTarget.node.id)) {
            continue;
          }
          addEdge(sourceRec.node, resolvedTarget.node, 'IMPORT');
        }
      }

      const injectedTypes = this.extractInjectedTypeNames(sourceRec.content);
      for (const injectedType of injectedTypes) {
        const targets = recordsBySymbol.get(injectedType) ?? [];
        for (const targetRec of targets) {
          if (this.isValidArchitecturalFlow(sourceRec.node.layer, targetRec.node.layer)) {
            addEdge(sourceRec.node, targetRec.node, 'INJECTION', injectedType);
          }
        }
      }

      for (const [symbol, targetRecs] of recordsBySymbol.entries()) {
        const camelSymbol = symbol.charAt(0).toLowerCase() + symbol.slice(1);
        const hasToken =
          sourceRec.referencedTokens.has(symbol) ||
          (sourceRec.content.includes(`prisma.${camelSymbol}`) && camelSymbol.length >= 3);

        if (!hasToken) {
          continue;
        }

        for (const targetRec of targetRecs) {
          if (this.isAdjacentDownstreamLayer(sourceRec.node.layer, targetRec.node.layer)) {
            addEdge(sourceRec.node, targetRec.node, 'REFERENCE');
          }
        }
      }
    }

    return edges;
  }

  private routesMatch(call: HttpCallRef, route: EndpointRouteRef): boolean {
    if (call.method !== route.method && route.method !== 'ALL') {
      return false;
    }
    if (call.normalizedPath === route.normalizedPath) {
      return true;
    }
    const stripApiPrefix = (p: string) => p.replace(/^\/api(?:\/v\d+)?(?=\/)/, '');
    if (stripApiPrefix(call.normalizedPath) === stripApiPrefix(route.normalizedPath)) {
      return true;
    }
    const aSegs = stripApiPrefix(call.normalizedPath).split('/').filter(Boolean);
    const bSegs = stripApiPrefix(route.normalizedPath).split('/').filter(Boolean);
    if (aSegs.length !== bSegs.length || aSegs.length === 0) {
      return false;
    }
    return aSegs.every(
      (seg, idx) => seg === bSegs[idx] || seg === ':param' || bSegs[idx] === ':param'
    );
  }

  private resolveImportTarget(
    workspaceRoot: string,
    sourceDir: string,
    specifier: string,
    ext: string,
    recordByAbsPath: Map<string, ParsedFileRecord>,
    recordByNoExtAbs: Map<string, ParsedFileRecord>
  ): ParsedFileRecord | undefined {
    if (
      ext === '.ts' ||
      ext === '.tsx' ||
      ext === '.js' ||
      ext === '.jsx' ||
      ext === '.vue' ||
      ext === '.svelte'
    ) {
      let candidateBase: string | null = null;
      if (specifier.startsWith('.')) {
        candidateBase = path.resolve(sourceDir, specifier);
      } else if (specifier.startsWith('@/') || specifier.startsWith('~/')) {
        candidateBase = path.resolve(workspaceRoot, 'src', specifier.slice(2));
      } else {
        return undefined;
      }

      const cleanBase = candidateBase.replace(/\.(js|jsx|mjs|cjs)$/, '');
      return (
        recordByAbsPath.get(path.normalize(candidateBase)) ??
        recordByNoExtAbs.get(path.normalize(cleanBase).toLowerCase()) ??
        recordByNoExtAbs.get(path.normalize(path.join(cleanBase, 'index')).toLowerCase())
      );
    }

    if (ext === '.dart') {
      if (specifier.startsWith('package:')) {
        const slashIdx = specifier.indexOf('/');
        if (slashIdx === -1) {
          return undefined;
        }
        const libSubPath = specifier.slice(slashIdx + 1).replace(/\.dart$/i, '');
        const expectedSuffix = path.join('lib', ...libSubPath.split('/')).toLowerCase();
        for (const [noExtPath, rec] of recordByNoExtAbs.entries()) {
          if (noExtPath.endsWith(expectedSuffix)) {
            return rec;
          }
        }
        return undefined;
      }

      const resolvedDart = path.normalize(path.resolve(sourceDir, specifier));
      const noExtDart = resolvedDart.replace(/\.dart$/i, '').toLowerCase();
      return recordByAbsPath.get(resolvedDart) ?? recordByNoExtAbs.get(noExtDart);
    }

    if (ext === '.py') {
      const cleanSpec = specifier.replace(/^\.+/, '');
      const relModulePath = cleanSpec.split('.').join(path.sep);
      const fromRoot = path.normalize(path.join(workspaceRoot, relModulePath)).toLowerCase();
      const fromSrc = path.normalize(path.join(workspaceRoot, 'src', relModulePath)).toLowerCase();
      const fromDir = path.normalize(path.join(sourceDir, relModulePath)).toLowerCase();

      return (
        recordByNoExtAbs.get(fromRoot) ??
        recordByNoExtAbs.get(fromSrc) ??
        recordByNoExtAbs.get(fromDir)
      );
    }

    if (ext === '.java' || ext === '.kt' || ext === '.cs' || ext === '.scala') {
      const suffix = specifier.split('.').join(path.sep).toLowerCase();
      for (const [noExtPath, rec] of recordByNoExtAbs.entries()) {
        if (noExtPath.endsWith(suffix)) {
          return rec;
        }
      }
    }

    if (ext === '.php' || ext === '.go' || ext === '.rs' || ext === '.rb') {
      const cleanPath = specifier.replace(/^\.\//, '').replace(/\.(php|go|rs|rb)$/i, '');
      const suffix = cleanPath.split(/[\\/]/).join(path.sep).toLowerCase();
      if (suffix.length >= 3) {
        for (const [noExtPath, rec] of recordByNoExtAbs.entries()) {
          if (noExtPath.endsWith(suffix)) {
            return rec;
          }
        }
      }
    }

    return undefined;
  }

  private extractInjectedTypeNames(content: string): string[] {
    const names = new Set<string>();
    let match: RegExpExecArray | null;

    const javaFieldRe = new RegExp(EDGE_REGEX.javaFieldInjection.source, 'g');
    while ((match = javaFieldRe.exec(content)) !== null) {
      names.add(match[1]);
    }

    const tsCtorRe = new RegExp(EDGE_REGEX.tsConstructorInjection.source, 'g');
    while ((match = tsCtorRe.exec(content)) !== null) {
      names.add(match[1]);
    }

    return Array.from(names);
  }

  private extractImplementedInterfaces(content: string): string[] {
    const names = new Set<string>();
    let match: RegExpExecArray | null;
    const implRe = new RegExp(EDGE_REGEX.classImplements.source, 'g');
    while ((match = implRe.exec(content)) !== null) {
      const rawList = match[1].replace(/<[^>]*>/g, '');
      for (const part of rawList.split(',')) {
        const clean = part.trim().split(/\s+/)[0];
        if (clean && /^[A-Z]/.test(clean)) {
          names.add(clean);
        }
      }
    }
    return Array.from(names);
  }

  private isValidArchitecturalFlow(from: ArchLayer, to: ArchLayer): boolean {
    const rank: Record<ArchLayer, number> = {
      FRONTEND: 0,
      ENDPOINT: 1,
      SERVICE: 2,
      MODEL: 3,
    };
    return rank[to] >= rank[from];
  }

  private isAdjacentDownstreamLayer(from: ArchLayer, to: ArchLayer): boolean {
    return (
      (from === 'FRONTEND' && to === 'SERVICE') ||
      (from === 'ENDPOINT' && (to === 'SERVICE' || to === 'MODEL')) ||
      (from === 'SERVICE' && to === 'MODEL')
    );
  }
}

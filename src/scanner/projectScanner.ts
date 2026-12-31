import * as fs from 'fs/promises';
import * as path from 'path';
import { ArchGraphPayload } from '../shared/types';
import { ActivityTracker, RECENT_ACTIVITY_WINDOW_MS } from './activityTracker';
import { EdgeResolver } from './edgeResolver';
import { FileAnalyzer } from './fileAnalyzer';
import {
  collectWorkspaceFiles,
  isIgnoredPath,
  MAX_FILE_SIZE_BYTES,
  MAX_FILES,
  runWithConcurrency,
  SCAN_CONCURRENCY,
} from './fileCollector';
import { inferModuleName, normalizeHttpRoute } from './routeUtils';
import { CachedFileEntry, ParsedFileRecord, ScannerCacheStats } from './scannerTypes';

export {
  ActivityTracker,
  inferModuleName,
  isIgnoredPath,
  normalizeHttpRoute,
  RECENT_ACTIVITY_WINDOW_MS,
};

/**
 * Orquestador (Facade) del escáner semántico con caché incremental por archivo (`mtimeMs` + `size`).
 * Solo re-lee y re-parsea los archivos modificados entre guardados; el resto se reutiliza en memoria.
 */
export class ProjectScanner {
  private readonly fileAnalyzer: FileAnalyzer;
  private readonly edgeResolver = new EdgeResolver();
  private readonly fileCache = new Map<string, CachedFileEntry>();
  private lastCacheStats: ScannerCacheStats = { hits: 0, misses: 0, cacheSize: 0 };

  constructor(private readonly activityTracker: ActivityTracker) {
    this.fileAnalyzer = new FileAnalyzer(activityTracker);
  }

  public getLastCacheStats(): ScannerCacheStats {
    return { ...this.lastCacheStats };
  }

  public clearCache(): void {
    this.fileCache.clear();
  }

  public async scanWorkspace(rawWorkspaceRoot: string): Promise<ArchGraphPayload> {
    return this.scanWorkspaces([rawWorkspaceRoot]);
  }

  public async scanWorkspaces(rawWorkspaceRoots: string[]): Promise<ArchGraphPayload> {
    const roots = rawWorkspaceRoots.map((r) => path.resolve(r));
    if (roots.length === 0) {
      return {
        hasWorkspace: false,
        workspaceName: 'Sin Workspace Abierto',
        scannedAt: Date.now(),
        scanDurationMs: 0,
        totalFilesScanned: 0,
        nodes: [],
        edges: [],
      };
    }

    const startedAt = Date.now();
    const isMultiRoot = roots.length > 1;
    const candidateFiles: { absPath: string; workspaceRoot: string; rootPrefix?: string }[] = [];

    for (const root of roots) {
      if (candidateFiles.length >= MAX_FILES) {
        break;
      }
      const rootFiles: string[] = [];
      await collectWorkspaceFiles(root, rootFiles, MAX_FILES - candidateFiles.length);
      const rootPrefix = isMultiRoot ? path.basename(root) : undefined;
      for (const absPath of rootFiles) {
        candidateFiles.push({ absPath, workspaceRoot: root, rootPrefix });
      }
    }

    const parsedRecords: ParsedFileRecord[] = [];
    const seenPaths = new Set<string>();
    const now = Date.now();
    let cacheHits = 0;
    let cacheMisses = 0;

    await runWithConcurrency(candidateFiles, SCAN_CONCURRENCY, async (entry) => {
      const normalizedKey = path.normalize(entry.absPath);
      seenPaths.add(normalizedKey);

      try {
        const stat = await fs.stat(entry.absPath);
        if (!stat.isFile() || stat.size > MAX_FILE_SIZE_BYTES) {
          this.fileCache.delete(normalizedKey);
          return;
        }

        const cached = this.fileCache.get(normalizedKey);
        if (
          cached &&
          cached.mtimeMs === stat.mtimeMs &&
          cached.size === stat.size &&
          cached.rootPrefix === entry.rootPrefix
        ) {
          cacheHits++;
          if (cached.record) {
            // Refrescar solo el estado temporal del pulso (30s) sin re-leer ni re-parsear el archivo
            const activity = this.activityTracker.resolveState(entry.absPath, stat.mtimeMs, now);
            const refreshedRecord: ParsedFileRecord = {
              ...cached.record,
              node: {
                ...cached.record.node,
                lastModified: activity.lastModified,
                recentlyModified: activity.recentlyModified,
                changeKind: activity.changeKind,
              },
            };
            parsedRecords.push(refreshedRecord);
          }
          return;
        }

        cacheMisses++;
        const content = await fs.readFile(entry.absPath, 'utf8');
        const record = this.fileAnalyzer.analyzeFile(
          entry.workspaceRoot,
          entry.absPath,
          content,
          stat.mtimeMs,
          now,
          entry.rootPrefix
        );

        this.fileCache.set(normalizedKey, {
          mtimeMs: stat.mtimeMs,
          size: stat.size,
          rootPrefix: entry.rootPrefix,
          record,
        });

        if (record) {
          parsedRecords.push(record);
        }
      } catch {
        this.fileCache.delete(normalizedKey);
      }
    });

    // Purgar archivos eliminados de la caché para evitar fugas de memoria
    for (const cachedKey of this.fileCache.keys()) {
      if (!seenPaths.has(cachedKey)) {
        this.fileCache.delete(cachedKey);
      }
    }

    this.lastCacheStats = {
      hits: cacheHits,
      misses: cacheMisses,
      cacheSize: this.fileCache.size,
    };

    parsedRecords.sort((a, b) => a.node.relativePath.localeCompare(b.node.relativePath));

    const edges = this.edgeResolver.resolveEdges(parsedRecords);
    const nodes = parsedRecords.map((r) => r.node);
    const scanDurationMs = Date.now() - startedAt;

    const workspaceName = isMultiRoot
      ? `${roots.length} carpetas (${roots
          .map((r) => path.basename(r))
          .slice(0, 2)
          .join(', ')}${roots.length > 2 ? '…' : ''})`
      : path.basename(roots[0]);

    return {
      hasWorkspace: true,
      workspaceName,
      scannedAt: Date.now(),
      scanDurationMs,
      totalFilesScanned: candidateFiles.length,
      nodes,
      edges,
    };
  }
}

import { ArchNodeData } from '../shared/types';

export interface ParsedFileRecord {
  node: ArchNodeData;
  workspaceRoot: string;
  content: string;
  ext: string;
  baseNameNoExt: string;
  importSpecifiers: string[];
  referencedTokens: Set<string>;
}

export interface CachedFileEntry {
  mtimeMs: number;
  size: number;
  rootPrefix?: string;
  record: ParsedFileRecord | null;
}

export interface ScannerCacheStats {
  hits: number;
  misses: number;
  cacheSize: number;
}

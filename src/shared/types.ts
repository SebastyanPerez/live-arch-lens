export type ArchLayer = 'FRONTEND' | 'ENDPOINT' | 'SERVICE' | 'MODEL';

export type SemanticRole = 'AUTH' | 'EVENT_BUS';

export type ChangeKind = 'created' | 'modified' | 'idle';

export type LayerFilterPreset = 'ALL' | 'FRONTEND_API' | 'BACKEND_ONLY';

export interface HttpCallRef {
  method: string;
  rawPath: string;
  normalizedPath: string;
  lineNumber: number;
}

export interface EndpointRouteRef {
  method: string;
  rawPath: string;
  normalizedPath: string;
  lineNumber: number;
}

export interface ModelFieldRef {
  name: string;
  type?: string;
  relation?: 'PK' | 'FK';
}

export interface ArchNodeData extends Record<string, unknown> {
  id: string;
  label: string;
  layer: ArchLayer;
  semanticRole?: SemanticRole;
  techStack?: string;
  moduleName: string;
  filePath: string;
  relativePath: string;
  lineNumber: number;
  lastModified: number;
  recentlyModified: boolean;
  changeKind: ChangeKind;
  summary?: string;
  description?: string;
  descriptionSource?: 'docstring' | 'inferred';
  methods?: string[];
  fields?: ModelFieldRef[];
  routes?: EndpointRouteRef[];
  httpCalls?: HttpCallRef[];
  symbols?: string[];
}

export interface ArchEdgeData {
  id: string;
  source: string;
  target: string;
  kind: 'HTTP' | 'IMPORT' | 'INJECTION' | 'REFERENCE';
  label?: string;
  animated?: boolean;
}

export interface ArchGraphPayload {
  hasWorkspace: boolean;
  workspaceName: string;
  scannedAt: number;
  scanDurationMs: number;
  totalFilesScanned: number;
  nodes: ArchNodeData[];
  edges: ArchEdgeData[];
}

export type ExtensionToWebviewMessage =
  | {
      type: 'GRAPH_UPDATED';
      payload: ArchGraphPayload;
    }
  | {
      type: 'SCAN_STATUS';
      payload: {
        scanning: boolean;
      };
    }
  | {
      type: 'ACTIVE_FILE_CHANGED';
      payload: {
        filePath: string | null;
      };
    };

export type WebviewToExtensionMessage =
  | {
      type: 'READY';
    }
  | {
      type: 'REQUEST_RESCAN';
    }
  | {
      type: 'OPEN_FILE';
      payload: {
        filePath: string;
        lineNumber: number;
      };
    }
  | {
      type: 'OPEN_IN_PANEL';
    }
  | {
      type: 'EXPORT_DIAGRAM';
      payload: {
        format: 'mermaid' | 'svg' | 'html';
        content: string;
        suggestedName: string;
      };
    };

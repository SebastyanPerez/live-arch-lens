import React, { memo } from 'react';
import { ArchNodeData } from '../../../src/shared/types';
import { LAYER_META } from './ArchNode';

export interface FocusInspectorProps {
  node: ArchNodeData;
  chainSize: number;
  onClose: () => void;
  onOpenFile: (filePath: string, lineNumber: number) => void;
}

export const FocusInspector = memo(function FocusInspector({
  node,
  chainSize,
  onClose,
  onOpenFile,
}: FocusInspectorProps) {
  return (
    <aside className="focus-inspector" aria-label="Inspector de nodo enfocado">
      <div className="inspector-header">
        <span className={`layer-badge ${LAYER_META[node.layer].className}`}>
          {LAYER_META[node.layer].title}
        </span>
        <span className="inspector-module">{node.moduleName}</span>
        <button
          type="button"
          className="inspector-close"
          onClick={onClose}
          aria-label="Cerrar inspector y salir de foco"
        >
          ×
        </button>
      </div>

      <div className="inspector-title">{node.label}</div>
      <div className="inspector-path">{node.relativePath}</div>

      {node.description && <p className="inspector-desc">{node.description}</p>}

      {node.fields && node.fields.length > 0 && (
        <div className="schema-fields">
          {node.fields.slice(0, 6).map((f) => (
            <div key={f.name} className="schema-field-row">
              <span className="schema-field-name">{f.name}</span>
              {f.relation && (
                <span className={`schema-rel-badge is-${f.relation.toLowerCase()}`}>
                  {f.relation}
                </span>
              )}
              {f.type && <span className="schema-field-type">{f.type}</span>}
            </div>
          ))}
        </div>
      )}

      {node.methods && node.methods.length > 0 && (
        <div className="inspector-symbols">
          {node.methods.slice(0, 5).map((m) => (
            <span key={m} className="inspector-symbol">
              {m}()
            </span>
          ))}
        </div>
      )}

      {node.routes && node.routes.length > 0 && (
        <div className="inspector-list">
          {node.routes.slice(0, 4).map((r, i) => (
            <span key={i} className="inspector-chip is-route">
              {r.method} {r.rawPath}
            </span>
          ))}
        </div>
      )}

      {node.httpCalls && node.httpCalls.length > 0 && (
        <div className="inspector-list">
          {node.httpCalls.slice(0, 3).map((c, i) => (
            <span key={i} className="inspector-chip is-http">
              {c.method} {c.normalizedPath}
            </span>
          ))}
        </div>
      )}

      {node.symbols && node.symbols.length > 0 && (
        <div className="inspector-symbols">
          {node.symbols.slice(0, 4).map((sym) => (
            <span key={sym} className="inspector-symbol">
              {sym}
            </span>
          ))}
        </div>
      )}

      <div className="inspector-footer">
        <span className="inspector-chain-count">{chainSize} nodos en cadena</span>
        <button
          type="button"
          className="inspector-open-btn"
          onClick={() => onOpenFile(node.filePath, node.lineNumber)}
        >
          Ir a L{node.lineNumber} →
        </button>
      </div>
    </aside>
  );
});

import React, { memo } from 'react';
import { ArchNodeData } from '../../../src/shared/types';
import { LAYER_META } from './ArchNode';

export interface HoverTooltipProps {
  node: ArchNodeData;
}

export const HoverTooltip = memo(function HoverTooltip({ node }: HoverTooltipProps) {
  return (
    <aside className="hover-tooltip" aria-live="polite">
      <div className="hover-tooltip-header">
        <span className={`layer-badge ${LAYER_META[node.layer].className}`}>
          {LAYER_META[node.layer].title}
        </span>
        <span className="hover-source-badge">
          {node.descriptionSource === 'docstring' ? 'Docstring' : 'Inferido'}
        </span>
        <span className="line-pill">L{node.lineNumber}</span>
      </div>

      <div className="hover-tooltip-title">{node.label}</div>
      <div className="hover-tooltip-path">{node.relativePath}</div>

      {node.description && <p className="hover-tooltip-desc">{node.description}</p>}

      {node.fields && node.fields.length > 0 && (
        <div className="schema-fields">
          {node.fields.slice(0, 5).map((f) => (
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
          {node.methods.slice(0, 4).map((m) => (
            <span key={m} className="inspector-symbol">
              {m}()
            </span>
          ))}
        </div>
      )}

      <div className="hover-tooltip-hint">Arrastra para mover · Clic para abrir código</div>
    </aside>
  );
});

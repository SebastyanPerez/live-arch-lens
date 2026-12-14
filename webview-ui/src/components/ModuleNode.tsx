import React, { memo } from 'react';
import { Handle, Node, NodeProps, Position } from '@xyflow/react';
import { ArchLayer, ChangeKind } from '../../../src/shared/types';

export interface ModuleNodeData extends Record<string, unknown> {
  id: string;
  moduleName: string;
  totalFiles: number;
  layerCounts: Record<ArchLayer, number>;
  recentlyModified: boolean;
  changeKind: ChangeKind;
}

const SHORT_LAYER_LABELS: Record<ArchLayer, { short: string; className: string }> = {
  FRONTEND: { short: 'FE', className: 'layer-frontend' },
  ENDPOINT: { short: 'API', className: 'layer-endpoint' },
  SERVICE: { short: 'SVC', className: 'layer-service' },
  MODEL: { short: 'MOD', className: 'layer-model' },
};

const ORDERED_LAYERS: ArchLayer[] = ['FRONTEND', 'ENDPOINT', 'SERVICE', 'MODEL'];

export const ModuleNode = memo(function ModuleNode({ data }: NodeProps<Node<ModuleNodeData>>) {
  const pulseLabel = data.changeKind === 'created' ? 'Nuevo' : 'Editado';

  return (
    <div
      className={`module-node ${data.recentlyModified ? 'is-recent' : ''}`}
      title={`Clic para explorar los ${data.totalFiles} archivos del módulo ${data.moduleName}`}
    >
      <Handle type="target" position={Position.Left} className="arch-handle" />

      <div className="module-node-header">
        <span className="module-badge">
          <svg width="12" height="12" viewBox="0 0 16 16" fill="none" aria-hidden="true">
            <path
              d="M2 4.5C2 3.67 2.67 3 3.5 3H6.4L7.7 4.5H12.5C13.33 4.5 14 5.17 14 6V11.5C14 12.33 13.33 13 12.5 13H3.5C2.67 13 2 12.33 2 11.5V4.5Z"
              stroke="currentColor"
              strokeWidth="1.4"
              strokeLinejoin="round"
            />
          </svg>
          <span>MÓDULO</span>
        </span>

        <div className="arch-node-meta">
          {data.recentlyModified && (
            <span
              className={`pulse-badge ${data.changeKind === 'created' ? 'is-created' : 'is-modified'}`}
            >
              <span className="pulse-dot" />
              {pulseLabel}
            </span>
          )}
          <span className="line-pill">{data.totalFiles} arch.</span>
        </div>
      </div>

      <div className="module-node-title">{data.moduleName}</div>

      <div className="module-layer-pills">
        {ORDERED_LAYERS.map((layer) => {
          const count = data.layerCounts[layer];
          if (!count) {
            return null;
          }
          const meta = SHORT_LAYER_LABELS[layer];
          return (
            <span key={layer} className={`module-layer-chip ${meta.className}`}>
              {meta.short} {count}
            </span>
          );
        })}
      </div>

      <div className="module-node-footer">
        <span>Explorar capas</span>
        <span aria-hidden="true">→</span>
      </div>

      <Handle type="source" position={Position.Right} className="arch-handle" />
    </div>
  );
});

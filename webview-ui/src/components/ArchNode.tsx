import React, { memo } from 'react';
import { Handle, Node, NodeProps, Position } from '@xyflow/react';
import { ArchLayer } from '../../../src/shared/types';
import { FlowArchNodeData } from '../layout/dagreLayout';

export const LAYER_META: Record<
  ArchLayer,
  {
    title: string;
    accent: string;
    className: string;
  }
> = {
  FRONTEND: {
    title: 'FRONTEND',
    accent: '#38BDF8',
    className: 'layer-frontend',
  },
  ENDPOINT: {
    title: 'ENDPOINT',
    accent: '#F59E0B',
    className: 'layer-endpoint',
  },
  SERVICE: {
    title: 'SERVICE',
    accent: '#A78BFA',
    className: 'layer-service',
  },
  MODEL: {
    title: 'MODEL',
    accent: '#34D399',
    className: 'layer-model',
  },
};

function LayerIcon({ layer }: { layer: ArchLayer }) {
  switch (layer) {
    case 'FRONTEND':
      return (
        <svg width="12" height="12" viewBox="0 0 16 16" fill="none" aria-hidden="true">
          <rect x="1.5" y="2.5" width="13" height="11" rx="2" stroke="currentColor" strokeWidth="1.5" />
          <path d="M1.5 5.5H14.5" stroke="currentColor" strokeWidth="1.4" />
        </svg>
      );
    case 'ENDPOINT':
      return (
        <svg width="12" height="12" viewBox="0 0 16 16" fill="none" aria-hidden="true">
          <path d="M2.5 8H13.5M10 4.5L13.5 8L10 11.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      );
    case 'SERVICE':
      return (
        <svg width="12" height="12" viewBox="0 0 16 16" fill="none" aria-hidden="true">
          <path d="M8 2L13.2 5V11L8 14L2.8 11V5L8 2Z" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" />
          <circle cx="8" cy="8" r="1.8" stroke="currentColor" strokeWidth="1.4" />
        </svg>
      );
    case 'MODEL':
      return (
        <svg width="12" height="12" viewBox="0 0 16 16" fill="none" aria-hidden="true">
          <ellipse cx="8" cy="4" rx="5" ry="2" stroke="currentColor" strokeWidth="1.5" />
          <path d="M3 4V12C3 13.1 5.24 14 8 14C10.76 14 13 13.1 13 12V4" stroke="currentColor" strokeWidth="1.5" />
          <path d="M3 8C3 9.1 5.24 10 8 10C10.76 10 13 9.1 13 8" stroke="currentColor" strokeWidth="1.4" />
        </svg>
      );
  }
}

export const ArchNode = memo(function ArchNode({ data }: NodeProps<Node<FlowArchNodeData>>) {
  const meta = LAYER_META[data.layer];
  const pulseLabel = data.changeKind === 'created' ? 'Nuevo' : 'Editado';
  const roleClass =
    data.semanticRole === 'AUTH'
      ? 'role-auth'
      : data.semanticRole === 'EVENT_BUS'
        ? 'role-event-bus'
        : '';

  return (
    <div
      className={`arch-node ${meta.className} ${roleClass} ${data.recentlyModified ? 'is-recent' : ''} ${data.isHub ? 'is-hub' : ''}`}
      title={`Abrir ${data.relativePath}:${data.lineNumber}`}
    >
      <Handle type="target" position={Position.Left} className="arch-handle" />

      <div className="arch-node-header">
        <div className="arch-node-badges">
          <span className={`layer-badge ${meta.className}`}>
            <LayerIcon layer={data.layer} />
            <span>{meta.title}</span>
          </span>
          {data.semanticRole === 'AUTH' && (
            <span className="role-badge is-auth" title="Seguridad / Autenticación">
              AUTH
            </span>
          )}
          {data.semanticRole === 'EVENT_BUS' && (
            <span className="role-badge is-bus" title="Event Bus / Mensajería Asíncrona">
              BUS
            </span>
          )}
        </div>

        <div className="arch-node-meta">
          {data.isHub && (
            <span className="hub-pill" title={`Modelo/servicio compartido por ${data.inboundCount} módulos`}>
              ← {data.inboundCount} refs
            </span>
          )}
          {data.recentlyModified && (
            <span
              className={`pulse-badge ${data.changeKind === 'created' ? 'is-created' : 'is-modified'}`}
            >
              <span className="pulse-dot" />
              {pulseLabel}
            </span>
          )}
          <span className="line-pill">L{data.lineNumber}</span>
        </div>
      </div>

      <div className="arch-node-title-row">
        <div className="arch-node-title">{data.label}</div>
        {data.techStack && <span className="tech-stack-pill">{data.techStack}</span>}
      </div>
      <div className="arch-node-path">{data.relativePath}</div>

      {data.summary && <div className="arch-node-summary">{data.summary}</div>}

      <Handle type="source" position={Position.Right} className="arch-handle" />
    </div>
  );
});

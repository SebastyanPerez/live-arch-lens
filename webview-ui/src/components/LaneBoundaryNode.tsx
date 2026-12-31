import React, { memo } from 'react';
import { Node, NodeProps } from '@xyflow/react';
import { ArchLayer } from '../../../src/shared/types';

export interface LaneBoundaryNodeData extends Record<string, unknown> {
  id: string;
  layer: ArchLayer;
  title: string;
  count: number;
  width: number;
  height: number;
}

const LANE_CLASS: Record<ArchLayer, string> = {
  FRONTEND: 'lane-frontend',
  ENDPOINT: 'lane-endpoint',
  SERVICE: 'lane-service',
  MODEL: 'lane-model',
};

export const LaneBoundaryNode = memo(function LaneBoundaryNode({
  data,
}: NodeProps<Node<LaneBoundaryNodeData>>) {
  return (
    <div
      className={`lane-boundary ${LANE_CLASS[data.layer]}`}
      style={{ width: data.width, height: data.height }}
      aria-hidden="true"
    >
      <div className="lane-boundary-label">
        <span className="lane-boundary-dot" />
        <span>{data.title}</span>
        <span className="lane-boundary-count">{data.count}</span>
      </div>
    </div>
  );
});

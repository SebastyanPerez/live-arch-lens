import React, { memo } from 'react';

export const CanvasLegend = memo(function CanvasLegend() {
  return (
    <div className="canvas-legend" aria-label="Leyenda de conexiones">
      <span className="legend-item">
        <span className="legend-line is-http" />
        HTTP
      </span>
      <span className="legend-item">
        <span className="legend-line is-import" />
        Import
      </span>
      <span className="legend-item">
        <span className="legend-line is-injection" />
        Inyección
      </span>
      <span className="legend-item">
        <span className="legend-line is-reference" />
        Referencia
      </span>
      <span className="legend-item">
        <span className="legend-line is-auth" />
        Auth
      </span>
      <span className="legend-sep">·</span>
      <span className="legend-hint">Clic: abrir código · Esc: limpiar foco</span>
    </div>
  );
});

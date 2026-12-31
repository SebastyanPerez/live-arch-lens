import React, { memo } from 'react';
import { ArchGraphPayload, ArchLayer, ArchNodeData, LayerFilterPreset } from '../../../src/shared/types';
import { LAYER_META } from './ArchNode';

export type ViewMode = 'MODULES' | 'FILES';

const ALL_LAYERS: ArchLayer[] = ['FRONTEND', 'ENDPOINT', 'SERVICE', 'MODEL'];

export interface ToolbarProps {
  graph: ArchGraphPayload | null;
  isScanning: boolean;
  isMacroModuleView: boolean;
  viewMode: ViewMode;
  selectedModule: string | null;
  visibleNodeCount: number;
  visibleModuleCount: number;
  visibleEdgeCount: number;
  isolatedCount: number;
  hubCount: number;
  recentActivityCount: number;
  layerCounts: Record<ArchLayer, number>;
  preset: LayerFilterPreset;
  enabledLayers: Set<ArchLayer>;
  searchQuery: string;
  hideIsolated: boolean;
  hideHubEdges: boolean;
  followActiveFile: boolean;
  lockedFocusNode: ArchNodeData | null;
  focusedChainSize: number;
  canExport: boolean;
  onSearchChange: (q: string) => void;
  onSwitchViewMode: (mode: ViewMode) => void;
  onApplyPreset: (preset: LayerFilterPreset) => void;
  onToggleLayer: (layer: ArchLayer) => void;
  onToggleHideIsolated: () => void;
  onToggleHideHubEdges: () => void;
  onToggleFollowActiveFile: () => void;
  onExport: (format: 'mermaid' | 'svg' | 'html') => void;
  onRescan: () => void;
  onFitView: () => void;
  onOpenInPanel: () => void;
  onClearFocus: () => void;
  onExitDrilldown: () => void;
}

export const Toolbar = memo(function Toolbar({
  graph,
  isScanning,
  isMacroModuleView,
  viewMode,
  selectedModule,
  visibleNodeCount,
  visibleModuleCount,
  visibleEdgeCount,
  isolatedCount,
  hubCount,
  recentActivityCount,
  layerCounts,
  preset,
  enabledLayers,
  searchQuery,
  hideIsolated,
  hideHubEdges,
  followActiveFile,
  lockedFocusNode,
  focusedChainSize,
  canExport,
  onSearchChange,
  onSwitchViewMode,
  onApplyPreset,
  onToggleLayer,
  onToggleHideIsolated,
  onToggleHideHubEdges,
  onToggleFollowActiveFile,
  onExport,
  onRescan,
  onFitView,
  onOpenInPanel,
  onClearFocus,
  onExitDrilldown,
}: ToolbarProps) {
  return (
    <header className="arch-toolbar">
      <div className="toolbar-top">
        <div className="brand-group">
          <div className="brand-mark" aria-hidden="true">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none">
              <rect x="2.5" y="4" width="5" height="5" rx="1.2" stroke="currentColor" strokeWidth="2" />
              <rect x="2.5" y="15" width="5" height="5" rx="1.2" stroke="currentColor" strokeWidth="2" />
              <rect x="10" y="9.5" width="5" height="5" rx="1.2" stroke="currentColor" strokeWidth="2" />
              <circle cx="19.5" cy="12" r="2.5" stroke="currentColor" strokeWidth="2" />
              <path
                d="M7.5 6.5H10V11M7.5 17.5H10V13M15 12H17"
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinecap="round"
              />
            </svg>
          </div>
          <div className="brand-copy">
            <div className="brand-title-row">
              <h1 className="brand-title">Live Arch Lens</h1>
              {graph && <span className="workspace-pill">{graph.workspaceName}</span>}
            </div>
            <div className="brand-stats">
              {graph ? (
                <>
                  <span>
                    {isMacroModuleView
                      ? `${visibleModuleCount} módulos (${visibleNodeCount} archivos)`
                      : `${visibleNodeCount} nodos`}
                  </span>
                  <span className="stat-sep">·</span>
                  <span>{visibleEdgeCount} flujos</span>
                  <span className="stat-sep">·</span>
                  <span>{graph.scanDurationMs}ms</span>
                </>
              ) : (
                <span>Escaneando arquitectura...</span>
              )}
            </div>
          </div>
        </div>

        <div className="toolbar-actions">
          {lockedFocusNode && focusedChainSize > 0 && (
            <div
              className="focus-pill"
              title="Haz clic en el fondo o presiona Esc para salir del modo Focus"
            >
              <span className="focus-pill-label">
                Foco: <strong>{lockedFocusNode.label}</strong> ({focusedChainSize})
              </span>
              <button
                type="button"
                className="focus-pill-clear"
                onClick={onClearFocus}
                aria-label="Salir del modo Focus"
              >
                ×
              </button>
            </div>
          )}

          {recentActivityCount > 0 && (
            <div
              className="agent-pulse-indicator"
              title="Archivos creados o editados en los últimos 30 segundos"
            >
              <span className="pulse-dot" />
              <span>
                {recentActivityCount} activo{recentActivityCount > 1 ? 's' : ''} (30s)
              </span>
            </div>
          )}

          <button
            type="button"
            className={`action-btn ${followActiveFile ? 'is-toggled' : ''}`}
            onClick={onToggleFollowActiveFile}
            title="Resaltar automáticamente en el grafo el archivo abierto en el editor"
            aria-pressed={followActiveFile}
          >
            <svg width="13" height="13" viewBox="0 0 16 16" fill="none" aria-hidden="true">
              <circle cx="8" cy="8" r="5" stroke="currentColor" strokeWidth="1.5" />
              <circle cx="8" cy="8" r="1.8" fill="currentColor" />
            </svg>
            <span className="btn-label">Seguir</span>
          </button>

          <div className="preset-group export-group" role="group" aria-label="Exportar diagrama">
            <button
              type="button"
              className="filter-chip"
              onClick={() => onExport('mermaid')}
              disabled={!canExport}
              title="Exportar vista actual como diagrama Mermaid (.mmd)"
            >
              MMD
            </button>
            <button
              type="button"
              className="filter-chip"
              onClick={() => onExport('svg')}
              disabled={!canExport}
              title="Exportar vista actual como imagen vectorial (.svg)"
            >
              SVG
            </button>
            <button
              type="button"
              className="filter-chip"
              onClick={() => onExport('html')}
              disabled={!canExport}
              title="Exportar reporte ejecutivo HTML autónomo con tarjetas de resumen (.html)"
            >
              HTML
            </button>
          </div>

          <button
            type="button"
            className="action-btn"
            onClick={onRescan}
            disabled={isScanning}
            title="Re-escanear workspace ahora"
          >
            <svg
              className={isScanning ? 'spin-icon' : ''}
              width="13"
              height="13"
              viewBox="0 0 16 16"
              fill="none"
              aria-hidden="true"
            >
              <path
                d="M13.5 8A5.5 5.5 0 1 1 11.9 4.1M13.5 2.5V5.5H10.5"
                stroke="currentColor"
                strokeWidth="1.5"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
            <span>
              <span className="btn-label">Re-escanear</span>
            </span>
          </button>

          <button
            type="button"
            className="action-btn icon-only"
            onClick={onFitView}
            title="Centrar y ajustar diagrama a la pantalla"
            aria-label="Centrar diagrama"
          >
            <svg width="13" height="13" viewBox="0 0 16 16" fill="none" aria-hidden="true">
              <path
                d="M2.5 5.5V2.5H5.5M10.5 2.5H13.5V5.5M13.5 10.5V13.5H10.5M5.5 13.5H2.5V10.5"
                stroke="currentColor"
                strokeWidth="1.5"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          </button>

          <button
            type="button"
            className="action-btn icon-only"
            onClick={onOpenInPanel}
            title="Abrir diagrama en pestaña del editor"
            aria-label="Abrir diagrama en pestaña del editor"
          >
            <svg width="13" height="13" viewBox="0 0 16 16" fill="none" aria-hidden="true">
              <path
                d="M9.5 2.5H13.5V6.5M13.2 2.8L8.5 7.5M6.5 3.5H3.5C2.95 3.5 2.5 3.95 2.5 4.5V12.5C2.5 13.05 2.95 13.5 3.5 13.5H11.5C12.05 13.5 12.5 13.05 12.5 12.5V9.5"
                stroke="currentColor"
                strokeWidth="1.5"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          </button>
        </div>
      </div>

      <div className="toolbar-controls">
        <div className="search-box">
          <svg width="13" height="13" viewBox="0 0 16 16" fill="none" aria-hidden="true">
            <circle cx="7" cy="7" r="4.5" stroke="currentColor" strokeWidth="1.5" />
            <path d="M10.5 10.5L13.5 13.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
          </svg>
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => onSearchChange(e.target.value)}
            placeholder="Buscar archivo, clase o ruta (/api/...)..."
            aria-label="Buscar nodos en la arquitectura"
          />
          {searchQuery && (
            <button
              type="button"
              className="clear-search-btn"
              onClick={() => onSearchChange('')}
              aria-label="Limpiar búsqueda"
            >
              ×
            </button>
          )}
        </div>

        <div className="preset-group" role="group" aria-label="Nivel de agrupación">
          <button
            type="button"
            className={`filter-chip ${viewMode === 'MODULES' ? 'is-active' : ''}`}
            onClick={() => onSwitchViewMode('MODULES')}
            title="Agrupar archivos por módulo/dominio de negocio"
          >
            Módulos
          </button>
          <button
            type="button"
            className={`filter-chip ${viewMode === 'FILES' ? 'is-active' : ''}`}
            onClick={() => onSwitchViewMode('FILES')}
            title="Mostrar todos los archivos individuales"
          >
            Archivos
          </button>
        </div>

        <div className="preset-group" role="group" aria-label="Filtros rápidos de arquitectura">
          <button
            type="button"
            className={`filter-chip ${preset === 'ALL' && enabledLayers.size === 4 ? 'is-active' : ''}`}
            onClick={() => onApplyPreset('ALL')}
          >
            Ver todo
          </button>
          <button
            type="button"
            className={`filter-chip ${preset === 'FRONTEND_API' ? 'is-active' : ''}`}
            onClick={() => onApplyPreset('FRONTEND_API')}
          >
            Frontend → API
          </button>
          <button
            type="button"
            className={`filter-chip ${preset === 'BACKEND_ONLY' ? 'is-active' : ''}`}
            onClick={() => onApplyPreset('BACKEND_ONLY')}
          >
            Solo Backend
          </button>
        </div>

        {!isMacroModuleView && (
          <div className="preset-group" role="group" aria-label="Limpieza visual del grafo">
            <button
              type="button"
              className={`filter-chip ${hideIsolated ? 'is-active' : ''}`}
              onClick={onToggleHideIsolated}
              title="Ocultar archivos sin conexiones en el diagrama"
            >
              Solo conectados{isolatedCount > 0 ? ` (-${isolatedCount})` : ''}
            </button>
            {hubCount > 0 && (
              <button
                type="button"
                className={`filter-chip ${hideHubEdges ? 'is-active' : ''}`}
                onClick={onToggleHideHubEdges}
                title="Ocultar cables hacia modelos/servicios muy compartidos (se muestran al hacer Focus)"
              >
                Ocultar Hubs ({hubCount})
              </button>
            )}
          </div>
        )}

        <div className="layer-toggles" role="group" aria-label="Capas arquitectónicas">
          {ALL_LAYERS.map((layer) => {
            const active = enabledLayers.has(layer);
            const meta = LAYER_META[layer];
            return (
              <button
                key={layer}
                type="button"
                onClick={() => onToggleLayer(layer)}
                className={`layer-toggle ${meta.className} ${active ? 'is-active' : 'is-muted'}`}
                title={`Alternar capa ${meta.title}`}
              >
                <span className="layer-swatch" />
                <span>{meta.title}</span>
                <span className="layer-count">{layerCounts[layer]}</span>
              </button>
            );
          })}
        </div>
      </div>

      {selectedModule && (
        <div className="drilldown-bar">
          <button type="button" className="drilldown-back-btn" onClick={onExitDrilldown}>
            <span aria-hidden="true">←</span>
            <span>Volver a módulos</span>
          </button>
          <span className="drilldown-sep">/</span>
          <span className="drilldown-current">
            Módulo <strong>{selectedModule}</strong> ({visibleNodeCount} archivos)
          </span>
        </div>
      )}
    </header>
  );
});

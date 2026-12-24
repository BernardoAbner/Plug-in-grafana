import React from 'react';
import { css } from '@emotion/css';
import { EdgeLineStyle, ThemeMode, VisualLayer } from '../types';
import { TopologyThemeTokens } from '../theme/tokens';

export interface RingSummary {
  ringId: string;
  nodeCount: number;
  hasDownNode: boolean;
  isOpenRing: boolean;
}

export interface HeaderStats {
  switchesOk: number;
  switchesTotal: number;
  ringsOpen: number;
  ringsTotal: number;
  edgeDevicesOk: number;
  edgeDevicesTotal: number;
  l1Errors: number;
  pendingReview: number;
}

interface HeaderStripProps {
  tokens: TopologyThemeTokens;
  themeMode: ThemeMode;
  visualLayer: VisualLayer;
  lineStyle: EdgeLineStyle;
  salaName: string;
  breadcrumb: string[];
  stats: HeaderStats;
  rings: RingSummary[];
  activeRing: string | null;
  focusedNodeLabel: string | null;
  searchQuery: string;
  isFullscreen: boolean;
  onSelectLayer: (layer: VisualLayer) => void;
  onSelectLineStyle: (style: EdgeLineStyle) => void;
  onSelectRing: (ringId: string | null) => void;
  onClearFocus: () => void;
  onFocusAlerts: () => void;
  onSearchChange: (q: string) => void;
  onToggleTheme: () => void;
  onToggleFullscreen: () => void;
  onBreadcrumbClick: (sala: string) => void;
}

const LAYER_OPTIONS: Array<{ id: VisualLayer; label: string }> = [
  { id: 'operation', label: 'Operação' },
  { id: 'media', label: 'Mídia Física' },
  { id: 'traffic', label: 'Tráfego' },
  { id: 'l1', label: 'Saúde L1' },
];

const LINE_STYLE_OPTIONS: Array<{ id: EdgeLineStyle; label: string; title: string }> = [
  { id: 'straight', label: '╱ Reta', title: 'Linhas retas (padrão NOC/Zabbix)' },
  { id: 'bezier', label: '∿ Curva', title: 'Linhas curvas arredondadas' },
  { id: 'smoothstep', label: '┐ Orto', title: 'Linhas ortogonais 90°' },
];

export const HeaderStrip: React.FC<HeaderStripProps> = ({
  tokens,
  themeMode,
  visualLayer,
  lineStyle,
  salaName,
  breadcrumb,
  stats,
  rings,
  activeRing,
  focusedNodeLabel,
  searchQuery,
  isFullscreen,
  onSelectLayer,
  onSelectLineStyle,
  onSelectRing,
  onClearFocus,
  onFocusAlerts,
  onSearchChange,
  onToggleTheme,
  onToggleFullscreen,
  onBreadcrumbClick,
}) => {
  const wrapperClass = css`
    display: flex;
    flex-direction: column;
    gap: 6px;
    padding: 8px 12px;
    background: ${tokens.surfaceBg};
    border-bottom: 1px solid ${tokens.surfaceBorder};
    backdrop-filter: blur(8px);
    z-index: 10;
    flex-shrink: 0;
  `;

  const rowClass = css`
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    flex-wrap: wrap;
  `;

  const groupClass = css`
    display: flex;
    align-items: center;
    gap: 6px;
    flex-wrap: wrap;
  `;

  const titleClass = css`
    font-size: 13px;
    font-weight: 700;
    color: ${tokens.textPrimary};
    letter-spacing: 0.02em;
    display: flex;
    align-items: center;
    gap: 6px;
  `;

  const statBadge = (accentColor: string) => css`
    display: inline-flex;
    align-items: center;
    gap: 5px;
    padding: 3px 8px;
    border-radius: 999px;
    font-size: 11px;
    font-weight: 600;
    background: color-mix(in srgb, ${accentColor} 12%, transparent);
    border: 1px solid color-mix(in srgb, ${accentColor} 36%, transparent);
    color: ${accentColor};
  `;

  const chipBtn = (active: boolean, alertColor?: string) => css`
    padding: 3px 9px;
    border-radius: 6px;
    font-size: 11px;
    font-weight: 600;
    cursor: pointer;
    border: 1px solid
      ${active
        ? tokens.chipActiveBorder
        : alertColor
        ? `color-mix(in srgb, ${alertColor} 45%, transparent)`
        : tokens.chipBorder};
    background: ${active
      ? tokens.chipActiveBg
      : alertColor
      ? `color-mix(in srgb, ${alertColor} 14%, transparent)`
      : tokens.chipBg};
    color: ${active ? tokens.ok : alertColor ?? tokens.textSecondary};
    transition: all 120ms ease;

    &:hover {
      border-color: ${tokens.accent};
      color: ${tokens.textPrimary};
    }
  `;

  const segmentedWrapClass = css`
    display: inline-flex;
    align-items: center;
    padding: 2px;
    border-radius: 7px;
    background: ${tokens.chipBg};
    border: 1px solid ${tokens.chipBorder};
    gap: 2px;
  `;

  const segmentBtn = (active: boolean) => css`
    padding: 2.5px 9px;
    border-radius: 5px;
    font-size: 11px;
    font-weight: 600;
    cursor: pointer;
    border: none;
    background: ${active ? `color-mix(in srgb, ${tokens.accent} 20%, transparent)` : 'transparent'};
    color: ${active ? tokens.accent : tokens.textSecondary};
    transition: all 120ms ease;

    &:hover {
      color: ${tokens.textPrimary};
    }
  `;

  const searchInputClass = css`
    height: 26px;
    padding: 0 9px;
    border-radius: 6px;
    font-size: 11.5px;
    border: 1px solid ${tokens.chipBorder};
    background: ${tokens.chipBg};
    color: ${tokens.textPrimary};
    outline: none;
    width: 185px;

    &::placeholder {
      color: ${tokens.textMuted};
    }

    &:focus {
      border-color: ${tokens.accent};
    }
  `;

  const breadcrumbBtnClass = css`
    background: transparent;
    border: none;
    padding: 0;
    color: ${tokens.accent};
    font-size: 12px;
    font-weight: 600;
    cursor: pointer;
    text-decoration: underline;
  `;

  const hasAlerts = stats.switchesOk < stats.switchesTotal || stats.ringsOpen > 0 || stats.l1Errors > 0;

  return (
    <div className={wrapperClass}>
      <div className={rowClass}>
        <div className={groupClass}>
          <div className={titleClass}>
            {breadcrumb.length > 1 ? (
              <>
                {breadcrumb.slice(0, -1).map((b) => (
                  <React.Fragment key={b}>
                    <button type="button" className={breadcrumbBtnClass} onClick={() => onBreadcrumbClick(b)}>
                      {b.toUpperCase()}
                    </button>
                    <span style={{ color: tokens.textMuted }}>›</span>
                  </React.Fragment>
                ))}
                <span>{salaName.toUpperCase()}</span>
              </>
            ) : (
              <span>{salaName ? salaName.toUpperCase() : 'TOPOLOGIA OT'}</span>
            )}
          </div>

          <span
            className={statBadge(
              stats.switchesTotal > 0 && stats.switchesOk === stats.switchesTotal
                ? tokens.ok
                : stats.switchesTotal === 0
                ? tokens.nodata
                : tokens.warning
            )}
          >
            Switches {stats.switchesOk}/{stats.switchesTotal}
          </span>

          <span className={statBadge(stats.ringsOpen > 0 ? tokens.warning : tokens.ok)}>
            Anéis {stats.ringsOpen > 0 ? `${stats.ringsOpen} aberto(s)` : `${stats.ringsTotal} OK`}
          </span>

          <span className={statBadge(stats.edgeDevicesTotal > 0 ? tokens.accent : tokens.nodata)}>
            Borda {stats.edgeDevicesOk}/{stats.edgeDevicesTotal}
          </span>

          {stats.l1Errors > 0 && <span className={statBadge(tokens.warning)}>Erros L1: {stats.l1Errors}</span>}

          {stats.pendingReview > 0 && (
            <span className={statBadge(tokens.warning)}>Revisão: {stats.pendingReview}</span>
          )}
        </div>

        <div className={groupClass}>
          <div className={segmentedWrapClass} role="tablist" aria-label="Camadas visuais">
            {LAYER_OPTIONS.map((layer) => (
              <button
                key={layer.id}
                type="button"
                role="tab"
                aria-selected={visualLayer === layer.id}
                className={segmentBtn(visualLayer === layer.id)}
                onClick={() => onSelectLayer(layer.id)}
              >
                {layer.label}
              </button>
            ))}
          </div>

          <div className={segmentedWrapClass} role="group" aria-label="Estilo das linhas">
            {LINE_STYLE_OPTIONS.map((opt) => (
              <button
                key={opt.id}
                type="button"
                className={segmentBtn(lineStyle === opt.id)}
                onClick={() => onSelectLineStyle(opt.id)}
                title={opt.title}
              >
                {opt.label}
              </button>
            ))}
          </div>

          <input
            type="text"
            className={searchInputClass}
            value={searchQuery}
            onChange={(e) => onSearchChange(e.target.value)}
            placeholder="Buscar switch, IP ou borda..."
            aria-label="Buscar switch, IP ou dispositivo de borda"
          />

          <button
            type="button"
            className={chipBtn(false, hasAlerts ? tokens.critical : undefined)}
            onClick={onFocusAlerts}
            title="Centralizar câmera nos ativos em alerta"
          >
            ⚠️ Alertas
          </button>

          <button
            type="button"
            className={chipBtn(false)}
            onClick={onToggleFullscreen}
            title="Alternar tela cheia"
          >
            {isFullscreen ? '⤢ Sair' : '⛶'}
          </button>

          <button
            type="button"
            className={chipBtn(false)}
            onClick={onToggleTheme}
            title="Alternar tema Dark / Claro"
          >
            {themeMode === 'dark' ? '☀️ Claro' : '🌙 Dark'}
          </button>
        </div>
      </div>

      <div className={rowClass}>
        <div className={groupClass}>
          <button type="button" className={chipBtn(activeRing === null)} onClick={() => onSelectRing(null)}>
            Geral ({stats.switchesTotal})
          </button>

          {rings.map((ring) => (
            <button
              key={ring.ringId}
              type="button"
              className={chipBtn(
                activeRing === ring.ringId,
                ring.hasDownNode ? tokens.critical : ring.isOpenRing ? tokens.warning : undefined
              )}
              onClick={() => onSelectRing(ring.ringId)}
            >
              {ring.ringId}
              {ring.isOpenRing ? ' 🔓' : ring.hasDownNode ? ' ⚠️' : ''} ({ring.nodeCount})
            </button>
          ))}
        </div>

        {focusedNodeLabel && (
          <button
            type="button"
            className={chipBtn(false, tokens.accent)}
            onClick={onClearFocus}
            title="Clique no fundo ou pressione Esc para sair do Modo Foco"
          >
            🎯 Foco: {focusedNodeLabel} · ✕ Limpar (Esc)
          </button>
        )}
      </div>
    </div>
  );
};

import React, { useRef } from 'react';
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
  switchesDown: number;
  switchesWarning: number;
  switchesNoData: number;
  switchesTotal: number;
  ringsOpen: number;
  ringsTotal: number;
  edgeDevicesOk: number;
  edgeDevicesTotal: number;
  l1Errors: number;
  pendingReview: number;
  incidentCount: number;
}

interface HeaderStripProps {
  tokens: TopologyThemeTokens;
  themeMode: ThemeMode;
  visualLayer: VisualLayer;
  lineStyle: EdgeLineStyle;
  salaName: string;
  breadcrumb: string[];
  stats: HeaderStats;
  lastUpdatedMs?: number;
  rings: RingSummary[];
  activeRing: string | null;
  focusedNodeLabel: string | null;
  searchQuery: string;
  isFullscreen: boolean;
  isIncidentsOpen: boolean;
  onSelectLayer: (layer: VisualLayer) => void;
  onSelectLineStyle: (style: EdgeLineStyle) => void;
  onSelectRing: (ringId: string | null) => void;
  onClearFocus: () => void;
  onToggleIncidents: (anchorRect: DOMRect) => void;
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
  { id: 'straight', label: '╱ Reta', title: 'Linhas retas com desvio de cards' },
  { id: 'bezier', label: '∿ Curva', title: 'Linhas curvas com desvio de cards' },
  { id: 'smoothstep', label: '┐ Orto', title: 'Linhas ortogonais 90° em corredores livres' },
];

function formatClock(ms: number | undefined): { label: string; isStale: boolean } {
  if (!ms || !Number.isFinite(ms)) {
    return { label: 'Sem telemetria', isStale: false };
  }
  const d = new Date(ms);
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  const ss = String(d.getSeconds()).padStart(2, '0');
  const ageMin = (Date.now() - ms) / 60_000;
  if (ageMin > 5) {
    return { label: `Defasado (${hh}:${mm}:${ss})`, isStale: true };
  }
  return { label: `Atualizado ${hh}:${mm}:${ss}`, isStale: false };
}

export const HeaderStrip: React.FC<HeaderStripProps> = ({
  tokens,
  themeMode,
  visualLayer,
  lineStyle,
  salaName,
  breadcrumb,
  stats,
  lastUpdatedMs,
  rings,
  activeRing,
  focusedNodeLabel,
  searchQuery,
  isFullscreen,
  isIncidentsOpen,
  onSelectLayer,
  onSelectLineStyle,
  onSelectRing,
  onClearFocus,
  onToggleIncidents,
  onSearchChange,
  onToggleTheme,
  onToggleFullscreen,
  onBreadcrumbClick,
}) => {
  const alertsBtnRef = useRef<HTMLButtonElement | null>(null);
  const clockInfo = formatClock(lastUpdatedMs);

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

  const statBadge = (accentColor: string, neutral = false) => css`
    display: inline-flex;
    align-items: center;
    gap: 5px;
    padding: 3px 8px;
    border-radius: 999px;
    font-size: 11px;
    font-weight: 600;
    font-variant-numeric: tabular-nums;
    background: ${neutral ? tokens.chipBg : `color-mix(in srgb, ${accentColor} 13%, transparent)`};
    border: 1px solid ${neutral ? tokens.chipBorder : `color-mix(in srgb, ${accentColor} 38%, transparent)`};
    color: ${neutral ? tokens.textSecondary : accentColor};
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
        ? `color-mix(in srgb, ${alertColor} 48%, transparent)`
        : tokens.chipBorder};
    background: ${active
      ? tokens.chipActiveBg
      : alertColor
      ? `color-mix(in srgb, ${alertColor} 15%, transparent)`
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
    width: 175px;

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
              stats.switchesDown > 0
                ? tokens.critical
                : stats.switchesWarning > 0
                ? tokens.warning
                : tokens.ok,
              stats.switchesDown === 0 && stats.switchesWarning === 0 && visualLayer === 'operation'
            )}
          >
            Switches {stats.switchesOk}/{stats.switchesTotal} OK
            {stats.switchesDown > 0 ? ` · ${stats.switchesDown} Fora` : ''}
            {stats.switchesWarning > 0 ? ` · ${stats.switchesWarning} Alerta` : ''}
          </span>

          {stats.switchesNoData > 0 && (
            <span className={statBadge(tokens.nodata)}>Sem dados: {stats.switchesNoData}</span>
          )}

          <span
            className={statBadge(
              stats.ringsOpen > 0 ? tokens.warning : tokens.ok,
              stats.ringsOpen === 0 && visualLayer === 'operation'
            )}
          >
            Anéis {stats.ringsOpen > 0 ? `${stats.ringsOpen}/${stats.ringsTotal} aberto(s)` : `${stats.ringsTotal} OK`}
          </span>

          <span className={statBadge(tokens.accent, visualLayer === 'operation')}>
            Borda {stats.edgeDevicesOk}/{stats.edgeDevicesTotal}
          </span>

          {stats.l1Errors > 0 && <span className={statBadge(tokens.warning)}>Erros L1: {stats.l1Errors}</span>}

          <span
            className={statBadge(clockInfo.isStale ? tokens.warning : tokens.nodata, !clockInfo.isStale)}
            title="Horário da última telemetria recebida"
          >
            🕒 {clockInfo.label}
          </span>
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
            ref={alertsBtnRef}
            type="button"
            className={chipBtn(
              isIncidentsOpen,
              stats.incidentCount > 0 ? (stats.switchesDown > 0 ? tokens.critical : tokens.warning) : undefined
            )}
            onClick={() => {
              if (alertsBtnRef.current) {
                onToggleIncidents(alertsBtnRef.current.getBoundingClientRect());
              }
            }}
            title="Abrir lista de incidentes agrupados por causa provável e impacto"
          >
            ⚠️ Alertas ({stats.incidentCount})
          </button>

          <button type="button" className={chipBtn(false)} onClick={onToggleFullscreen} title="Alternar tela cheia">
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

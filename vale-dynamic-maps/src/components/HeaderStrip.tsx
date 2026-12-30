import React, { useRef } from 'react';
import { css } from '@emotion/css';
import { ThemeMode, VisualLayer } from '../types';
import { TopologyThemeTokens } from '../theme/tokens';
import { BreadcrumbItem } from '../utils/breadcrumb';
import {
  AlertTriangleIcon,
  ChevronRightIcon,
  ClockIcon,
  CloseIcon,
  MaximizeIcon,
  MinimizeIcon,
  MoonIcon,
  RootCauseIcon,
  SearchIcon,
  SunIcon,
  UnlockIcon,
} from './icons/TopologyIcons';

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
  breadcrumbItems: BreadcrumbItem[];
  stats: HeaderStats;
  lastUpdatedMs?: number;
  rings: RingSummary[];
  activeRing: string | null;
  focusedNodeLabel: string | null;
  searchQuery: string;
  isFullscreen: boolean;
  isIncidentsOpen: boolean;
  onSelectLayer: (layer: VisualLayer) => void;
  onSelectRing: (ringId: string | null) => void;
  onClearFocus: () => void;
  onToggleIncidents: (anchorRect: DOMRect) => void;
  onHoverIncidentsStart?: (anchorRect: DOMRect) => void;
  onHoverIncidentsEnd?: () => void;
  onSearchChange: (q: string) => void;
  onSearchSubmit?: () => void;
  onToggleTheme: () => void;
  onToggleFullscreen: () => void;
  onBreadcrumbClick: (item: BreadcrumbItem) => void;
}

const LAYER_OPTIONS: Array<{ id: VisualLayer; label: string }> = [
  { id: 'operation', label: 'Operação' },
  { id: 'media', label: 'Mídia Física' },
  { id: 'traffic', label: 'Tráfego' },
  { id: 'l1', label: 'Saúde L1' },
];

function formatClock(ms: number | undefined): { label: string; isStale: boolean } {
  if (!ms || !Number.isFinite(ms)) {
    return { label: '--:--:--', isStale: false };
  }
  const d = new Date(ms);
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  const ss = String(d.getSeconds()).padStart(2, '0');
  const ageMin = (Date.now() - ms) / 60_000;
  return { label: `${hh}:${mm}:${ss}`, isStale: ageMin > 5 };
}

export const HeaderStrip: React.FC<HeaderStripProps> = ({
  tokens,
  themeMode,
  visualLayer,
  breadcrumbItems,
  stats,
  lastUpdatedMs,
  rings,
  activeRing,
  focusedNodeLabel,
  searchQuery,
  isFullscreen,
  isIncidentsOpen,
  onSelectLayer,
  onSelectRing,
  onClearFocus,
  onToggleIncidents,
  onHoverIncidentsStart,
  onHoverIncidentsEnd,
  onSearchChange,
  onSearchSubmit,
  onToggleTheme,
  onToggleFullscreen,
  onBreadcrumbClick,
}) => {
  const alertsBtnRef = useRef<HTMLButtonElement | null>(null);

  const clockInfo = formatClock(lastUpdatedMs);

  const wrapperClass = css`
    display: flex;
    flex-direction: column;
    background: ${tokens.headerBg};
    box-shadow: ${tokens.headerShadow};
    z-index: 30;
    flex-shrink: 0;
    user-select: none;
  `;

  // Barra Principal: 1 linha única (~46px), acabamento limpo e neutro sem faixa colorida no topo
  const mainBarClass = css`
    height: 46px;
    padding: 0 12px;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    flex-wrap: nowrap;
    border-bottom: 1px solid ${tokens.surfaceBorder};
    background: ${tokens.headerBg};
  `;

  const leftClusterClass = css`
    display: flex;
    align-items: center;
    gap: 10px;
    min-width: 0;
    flex: 1 1 auto;
    overflow: hidden;
  `;

  const breadcrumbNavClass = css`
    display: flex;
    align-items: center;
    gap: 4px;
    min-width: 0;
    overflow: hidden;
    white-space: nowrap;
  `;

  const breadcrumbAncestorBtnClass = css`
    background: transparent;
    border: none;
    padding: 3px 5px;
    border-radius: 5px;
    font-size: 12.5px;
    font-weight: 600;
    letter-spacing: 0.02em;
    color: ${tokens.textSecondary};
    cursor: pointer;
    white-space: nowrap;
    transition: color 120ms ease, background 120ms ease;

    &:hover {
      color: ${tokens.valeAccent};
      text-decoration: underline;
      background: ${tokens.chipBg};
    }
  `;

  const breadcrumbCurrentClass = css`
    display: inline-flex;
    align-items: center;
    padding: 3px 9px;
    border-radius: 6px;
    font-size: 12.5px;
    font-weight: 800;
    letter-spacing: 0.03em;
    color: ${tokens.valeAccent};
    background: ${tokens.chipActiveBg};
    border: 1px solid ${tokens.chipActiveBorder};
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  `;

  const clockClass = css`
    display: inline-flex;
    align-items: center;
    gap: 4px;
    font-size: 11px;
    font-weight: 600;
    font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
    font-variant-numeric: tabular-nums;
    color: ${clockInfo.isStale ? tokens.warning : tokens.textMuted};
    white-space: nowrap;
    flex-shrink: 0;
  `;

  const centerClusterClass = css`
    display: flex;
    align-items: center;
    gap: 8px;
    flex-shrink: 0;
  `;

  const segmentedWrapClass = css`
    display: inline-flex;
    align-items: center;
    padding: 2px;
    border-radius: 7px;
    background: ${tokens.chipBg};
    border: 1px solid ${tokens.chipBorder};
    gap: 2px;
    flex-shrink: 0;
  `;

  const segmentBtnClass = (active: boolean) => css`
    padding: 4px 10px;
    border-radius: 5px;
    font-size: 11.5px;
    font-weight: ${active ? 700 : 600};
    cursor: pointer;
    border: none;
    white-space: nowrap;
    background: ${active ? tokens.chipActiveBg : 'transparent'};
    color: ${active ? tokens.valeAccent : tokens.textSecondary};
    box-shadow: ${active ? `inset 0 0 0 1px ${tokens.chipActiveBorder}` : 'none'};
    transition: all 120ms ease;

    &:hover {
      color: ${active ? tokens.valeAccentHover : tokens.textPrimary};
    }
  `;

  const searchWrapClass = css`
    position: relative;
    display: inline-flex;
    align-items: center;
    width: clamp(148px, 14vw, 210px);
    flex-shrink: 1;
  `;

  const searchInputClass = css`
    width: 100%;
    height: 28px;
    padding: 0 ${searchQuery ? '26px' : '9px'} 0 28px;
    border-radius: 6px;
    font-size: 11.5px;
    border: 1px solid ${searchQuery ? tokens.valeAccent : tokens.chipBorder};
    background: ${tokens.surfaceElevated};
    color: ${tokens.textPrimary};
    outline: none;
    transition: border-color 120ms ease;

    &::placeholder {
      color: ${tokens.textMuted};
    }

    &:focus {
      border-color: ${tokens.valeAccent};
    }
  `;

  const searchClearBtnClass = css`
    position: absolute;
    right: 5px;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 18px;
    height: 18px;
    border-radius: 4px;
    border: none;
    background: transparent;
    color: ${tokens.textMuted};
    cursor: pointer;
    padding: 0;

    &:hover {
      background: ${tokens.chipBg};
      color: ${tokens.textPrimary};
    }
  `;

  const rightClusterClass = css`
    display: flex;
    align-items: center;
    gap: 6px;
    flex-shrink: 0;
  `;

  const alertsBtnClass = (hasCritical: boolean, hasAlerts: boolean) => {
    const alertColor = hasCritical ? tokens.critical : hasAlerts ? tokens.warning : undefined;
    return css`
      display: inline-flex;
      align-items: center;
      gap: 5px;
      height: 28px;
      padding: 0 10px;
      border-radius: 6px;
      font-size: 11.5px;
      font-weight: 700;
      cursor: pointer;
      white-space: nowrap;
      border: 1px solid
        ${isIncidentsOpen
          ? tokens.valeAccent
          : alertColor
          ? `color-mix(in srgb, ${alertColor} 58%, transparent)`
          : tokens.chipBorder};
      background: ${alertColor
        ? `color-mix(in srgb, ${alertColor} 12%, ${tokens.surfaceElevated})`
        : tokens.surfaceElevated};
      color: ${alertColor ?? tokens.textSecondary};
      transition: border-color 120ms ease, background 120ms ease;

      &:hover {
        border-color: ${alertColor ?? tokens.valeAccent};
        color: ${alertColor ?? tokens.textPrimary};
      }
    `;
  };

  const iconOnlyBtnClass = css`
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 28px;
    height: 28px;
    border-radius: 6px;
    border: 1px solid ${tokens.chipBorder};
    background: ${tokens.surfaceElevated};
    color: ${tokens.textSecondary};
    cursor: pointer;
    padding: 0;
    transition: border-color 120ms ease, color 120ms ease, background 120ms ease;

    &:hover {
      border-color: ${tokens.valeAccent};
      color: ${tokens.valeAccent};
    }
  `;

  // Sub-barra contextual fina (~34px)
  const subBarClass = css`
    height: 34px;
    padding: 0 12px;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    flex-wrap: nowrap;
    background: ${tokens.subHeaderBg};
    border-bottom: 1px solid ${tokens.surfaceBorder};
  `;

  const scopeTabsClass = css`
    display: flex;
    align-items: center;
    gap: 5px;
    flex: 1 1 auto;
    min-width: 0;
    overflow-x: auto;
    white-space: nowrap;
    scrollbar-width: none;

    &::-webkit-scrollbar {
      display: none;
    }
  `;

  const scopeTabBtnClass = (active: boolean, alertColor?: string) => css`
    display: inline-flex;
    align-items: center;
    gap: 4px;
    height: 24px;
    padding: 0 8px;
    border-radius: 5px;
    font-size: 11px;
    font-weight: ${active ? 700 : 600};
    cursor: pointer;
    white-space: nowrap;
    flex-shrink: 0;
    border: 1px solid
      ${active
        ? tokens.chipActiveBorder
        : alertColor
        ? `color-mix(in srgb, ${alertColor} 50%, transparent)`
        : 'transparent'};
    background: ${active
      ? tokens.chipActiveBg
      : alertColor
      ? `color-mix(in srgb, ${alertColor} 10%, transparent)`
      : 'transparent'};
    color: ${active ? tokens.valeAccent : alertColor ?? tokens.textSecondary};
    transition: all 120ms ease;

    &:hover {
      background: ${active ? tokens.chipActiveBg : tokens.chipBg};
      color: ${active ? tokens.valeAccentHover : tokens.textPrimary};
    }
  `;

  const statusBarClass = css`
    display: flex;
    align-items: center;
    gap: 10px;
    flex-shrink: 0;
    white-space: nowrap;
    font-size: 11.5px;
    font-weight: 600;
    font-variant-numeric: tabular-nums;
    color: ${tokens.textSecondary};
  `;

  const statusDividerClass = css`
    width: 1px;
    height: 13px;
    background: ${tokens.surfaceBorderStrong};
    opacity: 0.6;
  `;

  return (
    <div className={wrapperClass}>
      <div className={mainBarClass}>
        {/* Esquerda: Breadcrumb dinâmico + relógio discreto */}
        <div className={leftClusterClass}>
          <nav className={breadcrumbNavClass} aria-label="Breadcrumb da topologia">
            {breadcrumbItems.map((item, idx) => (
              <React.Fragment key={item.id}>
                {idx > 0 && <ChevronRightIcon size={13} color={tokens.textMuted} />}
                {item.isCurrent ? (
                  <span className={breadcrumbCurrentClass} aria-current="page">
                    {item.label}
                  </span>
                ) : (
                  <button
                    type="button"
                    className={breadcrumbAncestorBtnClass}
                    onClick={() => onBreadcrumbClick(item)}
                  >
                    {item.label}
                  </button>
                )}
              </React.Fragment>
            ))}
          </nav>

          <span
            className={clockClass}
            title={
              clockInfo.isStale
                ? `Telemetria defasada (última atualização ${clockInfo.label})`
                : `Última atualização de telemetria: ${clockInfo.label}`
            }
          >
            <ClockIcon size={12} />
            <span>{clockInfo.label}</span>
          </span>
        </div>

        {/* Centro: Camada visual + busca compacta */}
        <div className={centerClusterClass}>
          <div className={segmentedWrapClass} role="tablist" aria-label="Camadas visuais">
            {LAYER_OPTIONS.map((layer) => (
              <button
                key={layer.id}
                type="button"
                role="tab"
                aria-selected={visualLayer === layer.id}
                className={segmentBtnClass(visualLayer === layer.id)}
                onClick={() => onSelectLayer(layer.id)}
              >
                {layer.label}
              </button>
            ))}
          </div>

          <div className={searchWrapClass}>
            <SearchIcon
              size={13}
              color={tokens.textMuted}
              style={{ position: 'absolute', left: 9, pointerEvents: 'none' }}
            />
            <input
              type="text"
              className={searchInputClass}
              value={searchQuery}
              onChange={(e) => onSearchChange(e.target.value)}
              onKeyDown={(e) => {
                // Isola teclas (Backspace, Esc, Enter, letras) contra atalhos do Grafana / React Flow
                e.stopPropagation();
                if (e.key === 'Escape') {
                  onSearchChange('');
                } else if (e.key === 'Enter') {
                  onSearchSubmit?.();
                }
              }}
              placeholder="Buscar switch, IP ou borda..."
              aria-label="Buscar switch, IP ou dispositivo de borda"
            />
            {searchQuery.length > 0 && (
              <button
                type="button"
                className={searchClearBtnClass}
                onClick={() => onSearchChange('')}
                title="Limpar busca (Esc)"
                aria-label="Limpar busca"
              >
                <CloseIcon size={12} />
              </button>
            )}
          </div>
        </div>

        {/* Direita: Alertas + Ícones Tema/Tela Cheia */}
        <div className={rightClusterClass}>
          <button
            ref={alertsBtnRef}
            type="button"
            data-vale-popover-trigger="header-alerts"
            className={alertsBtnClass(stats.switchesDown > 0, stats.incidentCount > 0)}
            onMouseEnter={() => {
              if (alertsBtnRef.current) {
                onHoverIncidentsStart?.(alertsBtnRef.current.getBoundingClientRect());
              }
            }}
            onMouseLeave={() => {
              onHoverIncidentsEnd?.();
            }}
            onClick={() => {
              if (alertsBtnRef.current) {
                onToggleIncidents(alertsBtnRef.current.getBoundingClientRect());
              }
            }}
            aria-label="Abrir lista de incidentes agrupados por causa provável e impacto"
          >
            <AlertTriangleIcon size={13} />
            <span>Alertas ({stats.incidentCount})</span>
          </button>

          <button
            type="button"
            className={iconOnlyBtnClass}
            onClick={onToggleTheme}
            title={themeMode === 'dark' ? 'Alternar para Modo Claro (Cinza Vale)' : 'Alternar para Modo Escuro'}
            aria-label={themeMode === 'dark' ? 'Alternar para tema claro' : 'Alternar para tema escuro'}
          >
            {themeMode === 'dark' ? <SunIcon size={14} /> : <MoonIcon size={14} />}
          </button>

          <button
            type="button"
            className={iconOnlyBtnClass}
            onClick={onToggleFullscreen}
            title={isFullscreen ? 'Sair da tela cheia' : 'Tela cheia'}
            aria-label={isFullscreen ? 'Sair da tela cheia' : 'Tela cheia'}
          >
            {isFullscreen ? <MinimizeIcon size={14} /> : <MaximizeIcon size={14} />}
          </button>
        </div>
      </div>

      {/* Sub-barra Contextual Fina: Abas de escopo à esquerda + Barra de status minimalista à direita */}
      <div className={subBarClass}>
        <div className={scopeTabsClass} role="tablist" aria-label="Escopo da topologia">
          <button
            type="button"
            role="tab"
            aria-selected={activeRing === null}
            className={scopeTabBtnClass(activeRing === null)}
            onClick={() => onSelectRing(null)}
          >
            Geral ({stats.switchesTotal})
          </button>

          {rings.map((ring) => (
            <button
              key={ring.ringId}
              type="button"
              role="tab"
              aria-selected={activeRing === ring.ringId}
              className={scopeTabBtnClass(
                activeRing === ring.ringId,
                ring.hasDownNode ? tokens.critical : ring.isOpenRing ? tokens.warning : undefined
              )}
              onClick={() => onSelectRing(ring.ringId)}
            >
              <span>{ring.ringId}</span>
              {ring.isOpenRing ? (
                <UnlockIcon size={11} />
              ) : ring.hasDownNode ? (
                <AlertTriangleIcon size={11} />
              ) : null}
              <span style={{ opacity: 0.78 }}>({ring.nodeCount})</span>
            </button>
          ))}

          {focusedNodeLabel && (
            <button
              type="button"
              className={scopeTabBtnClass(true)}
              onClick={onClearFocus}
              title="Limpar foco (Esc)"
            >
              <RootCauseIcon size={11} />
              <span>Foco: {focusedNodeLabel}</span>
              <CloseIcon size={10} />
            </button>
          )}
        </div>

        <div className={statusBarClass} aria-label="Resumo operacional">
          <span>
            Switches{' '}
            <strong style={{ color: tokens.textPrimary }}>
              {stats.switchesOk}/{stats.switchesTotal}
            </strong>
            {stats.switchesDown > 0 && (
              <span style={{ color: tokens.critical, fontWeight: 700 }}> · {stats.switchesDown} Fora</span>
            )}
            {stats.switchesWarning > 0 && (
              <span style={{ color: tokens.warning, fontWeight: 700 }}> · {stats.switchesWarning} Alerta</span>
            )}
            {stats.switchesNoData > 0 && (
              <span style={{ color: tokens.nodata }}> · {stats.switchesNoData} N/D</span>
            )}
          </span>

          <span className={statusDividerClass} />

          <span>
            Anéis{' '}
            <strong
              style={{
                color: stats.ringsOpen > 0 ? tokens.critical : tokens.textPrimary,
              }}
            >
              {stats.ringsOpen > 0
                ? `${stats.ringsOpen}/${stats.ringsTotal} aberto(s)`
                : `${stats.ringsTotal} OK`}
            </strong>
          </span>

          <span className={statusDividerClass} />

          <span>
            Borda{' '}
            <strong style={{ color: tokens.textPrimary }}>
              {stats.edgeDevicesOk}/{stats.edgeDevicesTotal}
            </strong>
          </span>

          {stats.l1Errors > 0 && (
            <>
              <span className={statusDividerClass} />
              <span style={{ color: tokens.warning, fontWeight: 700 }}>Erros L1: {stats.l1Errors}</span>
            </>
          )}
        </div>
      </div>
    </div>
  );
};

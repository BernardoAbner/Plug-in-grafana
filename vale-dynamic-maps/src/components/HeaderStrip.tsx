import React, { useEffect, useRef, useState } from 'react';
import { css } from '@emotion/css';
import { ThemeMode, VisualLayer } from '../types';
import { TopologyThemeTokens } from '../theme/tokens';
import { BreadcrumbItem } from '../utils/breadcrumb';
import { DetailedSearchMatch } from '../utils/searchMatcher';
import {
  AccessSwitchIcon,
  AlertTriangleIcon,
  ChevronRightIcon,
  ClockIcon,
  CloseIcon,
  CoreSwitchIcon,
  DistSwitchIcon,
  EdgeDeviceIcon,
  MaximizeIcon,
  MinimizeIcon,
  MoonIcon,
  RadioTowerIcon,
  RootCauseIcon,
  SearchIcon,
  SunIcon,
  UnlockIcon,
  WrenchIcon,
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
  switchesMaintenance?: number;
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
  hasQueryError?: boolean;
  rings: RingSummary[];
  activeRing: string | null;
  focusedNodeLabel: string | null;
  searchQuery: string;
  searchResults?: DetailedSearchMatch | null;
  isFullscreen: boolean;
  isIncidentsOpen: boolean;
  isEdgeDevicesSummaryOpen?: boolean;
  isProblemsFilterActive?: boolean;
  onSelectLayer: (layer: VisualLayer) => void;
  onSelectRing: (ringId: string | null) => void;
  onClearFocus: () => void;
  onToggleIncidents: (anchorRect: DOMRect) => void;
  onToggleEdgeDevicesSummary?: (anchorRect: DOMRect) => void;
  onToggleProblemsFilter?: () => void;
  onClickOpenRingsCounter?: () => void;
  onSearchChange: (q: string) => void;
  onSearchSubmit?: () => void;
  onSelectSearchNode?: (nodeId: string) => void;
  onSelectSearchEdgeDevice?: (parentNodeId: string, deviceName: string) => void;
  onToggleTheme: () => void;
  onToggleFullscreen: () => void;
  onBreadcrumbClick: (item: BreadcrumbItem) => void;
}

const LAYER_OPTIONS: Array<{ id: VisualLayer; label: string }> = [
  { id: 'operation', label: 'Operação' },
  { id: 'media', label: 'Mídia Física' },
  { id: 'traffic', label: 'Tráfego' },
];

function formatClock(
  ms: number | undefined,
  nowMs: number
): { label: string; isStale: boolean; isCriticalStale: boolean; ageMinutes: number } {
  if (!ms || !Number.isFinite(ms)) {
    return { label: '--:--:--', isStale: false, isCriticalStale: false, ageMinutes: 0 };
  }
  const d = new Date(ms);
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  const ss = String(d.getSeconds()).padStart(2, '0');
  const ageMinutes = Math.max(0, Math.floor((nowMs - ms) / 60_000));
  return {
    label: `${hh}:${mm}:${ss}`,
    isStale: ageMinutes >= 5,
    isCriticalStale: ageMinutes >= 15,
    ageMinutes,
  };
}

export const HeaderStrip: React.FC<HeaderStripProps> = ({
  tokens,
  themeMode,
  visualLayer,
  breadcrumbItems,
  stats,
  lastUpdatedMs,
  hasQueryError = false,
  rings,
  activeRing,
  focusedNodeLabel,
  searchQuery,
  searchResults,
  isFullscreen,
  isIncidentsOpen,
  isEdgeDevicesSummaryOpen = false,
  isProblemsFilterActive = false,
  onSelectLayer,
  onSelectRing,
  onClearFocus,
  onToggleIncidents,
  onToggleEdgeDevicesSummary,
  onToggleProblemsFilter,
  onClickOpenRingsCounter,
  onSearchChange,
  onSearchSubmit,
  onSelectSearchNode,
  onSelectSearchEdgeDevice,
  onToggleTheme,
  onToggleFullscreen,
  onBreadcrumbClick,
}) => {
  const alertsBtnRef = useRef<HTMLButtonElement | null>(null);
  const edgeSummaryBtnRef = useRef<HTMLButtonElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const searchWrapRef = useRef<HTMLDivElement | null>(null);
  const [searchFocused, setSearchFocused] = useState(false);
  const [nowTickMs, setNowTickMs] = useState(() => Date.now());

  // Reavalia staleness a cada 15s para nunca congelar "verde" silenciosamente em telões 24x7
  useEffect(() => {
    const id = window.setInterval(() => setNowTickMs(Date.now()), 15_000);
    return () => window.clearInterval(id);
  }, []);

  const clockInfo = formatClock(lastUpdatedMs, nowTickMs);
  const clockAlertColor =
    hasQueryError || clockInfo.isCriticalStale
      ? tokens.critical
      : clockInfo.isStale
      ? tokens.warning
      : undefined;

  // Atalho global Ctrl+K / Cmd+K foca o campo de busca (entrando em switches e borda)
  useEffect(() => {
    const onGlobalKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        searchInputRef.current?.focus();
        searchInputRef.current?.select();
      }
    };
    window.addEventListener('keydown', onGlobalKeyDown);
    return () => window.removeEventListener('keydown', onGlobalKeyDown);
  }, []);

  // Fecha o dropdown da busca ao clicar fora
  useEffect(() => {
    if (!searchFocused) {
      return;
    }
    const onOutside = (e: MouseEvent) => {
      if (searchWrapRef.current && !searchWrapRef.current.contains(e.target as Node)) {
        setSearchFocused(false);
      }
    };
    document.addEventListener('mousedown', onOutside);
    return () => document.removeEventListener('mousedown', onOutside);
  }, [searchFocused]);

  const showSearchDropdown = Boolean(searchFocused && searchQuery.trim().length > 0 && searchResults);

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
    gap: 8px;
    min-width: 0;
    flex: 0 1 auto;
    overflow: hidden;
  `;

  const topSummaryClusterClass = css`
    display: flex;
    align-items: center;
    gap: 5px;
    min-width: 0;
    flex: 1 1 auto;
    justify-content: center;
    overflow-x: auto;
    white-space: nowrap;
    scrollbar-width: none;

    &::-webkit-scrollbar {
      display: none;
    }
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
    font-weight: ${clockAlertColor ? 700 : 600};
    font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
    font-variant-numeric: tabular-nums;
    color: ${clockAlertColor ?? tokens.textMuted};
    padding: ${clockAlertColor ? '2px 7px' : '0'};
    border-radius: 5px;
    background: ${clockAlertColor ? `color-mix(in srgb, ${clockAlertColor} 14%, transparent)` : 'transparent'};
    border: ${clockAlertColor ? `1px solid color-mix(in srgb, ${clockAlertColor} 48%, transparent)` : 'none'};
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
    width: clamp(168px, 16vw, 236px);
    flex-shrink: 1;
  `;

  const searchInputClass = css`
    width: 100%;
    height: 28px;
    padding: 0 ${searchQuery ? '26px' : '44px'} 0 28px;
    border-radius: 6px;
    font-size: 11.5px;
    border: 1px solid ${searchQuery || searchFocused ? tokens.valeAccent : tokens.chipBorder};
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

  const searchKbdHintClass = css`
    position: absolute;
    right: 6px;
    padding: 1px 4px;
    border-radius: 4px;
    font-size: 9.5px;
    font-weight: 700;
    font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
    color: ${tokens.textMuted};
    background: ${tokens.chipBg};
    border: 1px solid ${tokens.chipBorder};
    pointer-events: none;
  `;

  const searchDropdownClass = css`
    position: absolute;
    top: calc(100% + 5px);
    left: 0;
    width: 340px;
    max-width: 85vw;
    max-height: 360px;
    overflow-y: auto;
    padding: 6px;
    border-radius: 9px;
    background: ${tokens.surfaceElevated};
    border: 1px solid ${tokens.surfaceBorderStrong};
    box-shadow: ${tokens.popoverShadow};
    z-index: 80;
    display: flex;
    flex-direction: column;
    gap: 4px;
  `;

  const searchSectionLabelClass = css`
    font-size: 10px;
    font-weight: 800;
    letter-spacing: 0.04em;
    text-transform: uppercase;
    color: ${tokens.textMuted};
    padding: 4px 6px 2px;
  `;

  const searchResultItemClass = css`
    width: 100%;
    text-align: left;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 6px 8px;
    border-radius: 6px;
    border: 1px solid transparent;
    background: transparent;
    color: ${tokens.textPrimary};
    cursor: pointer;
    transition: background 110ms ease, border-color 110ms ease;

    &:hover {
      background: ${tokens.chipBg};
      border-color: ${tokens.chipActiveBorder};
    }
  `;

  const statusCounterBtnClass = (active = false, toneColor?: string) => css`
    display: inline-flex;
    align-items: center;
    gap: 4px;
    height: 26px;
    padding: 0 8px;
    border-radius: 6px;
    border: 1px solid ${active ? toneColor ?? tokens.valeAccent : tokens.chipBorder};
    background: ${active
      ? `color-mix(in srgb, ${toneColor ?? tokens.valeAccent} 15%, ${tokens.surfaceElevated})`
      : tokens.surfaceElevated};
    color: ${toneColor ?? tokens.textSecondary};
    font-size: 11px;
    font-weight: 600;
    font-variant-numeric: tabular-nums;
    cursor: pointer;
    white-space: nowrap;
    flex-shrink: 0;
    transition: background 120ms ease, border-color 120ms ease, color 120ms ease;

    &:hover {
      background: ${tokens.chipBg};
      border-color: ${toneColor ?? tokens.valeAccent};
      color: ${toneColor ?? tokens.textPrimary};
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
            data-stale={clockInfo.isStale || hasQueryError ? 'true' : 'false'}
            title={
              hasQueryError
                ? `Erro na última consulta ao datasource (último dado válido ${clockInfo.label})`
                : clockInfo.isStale
                ? `Telemetria defasada há ${clockInfo.ageMinutes} min (última atualização ${clockInfo.label})`
                : `Última atualização de telemetria: ${clockInfo.label}`
            }
          >
            {clockAlertColor ? <AlertTriangleIcon size={12} /> : <ClockIcon size={12} />}
            <span>
              {hasQueryError
                ? `Erro coleta · ${clockInfo.label}`
                : clockInfo.isStale
                ? `Defasado há ${clockInfo.ageMinutes}m (${clockInfo.label})`
                : clockInfo.label}
            </span>
          </span>
        </div>

        {/* Resumo Operacional Clicável no Topo (Unifica Switches Fora/Alerta + Saúde L1, Anéis e Borda) */}
        <div className={topSummaryClusterClass} aria-label="Resumo operacional">
          <button
            type="button"
            aria-pressed={isProblemsFilterActive}
            className={statusCounterBtnClass(
              isProblemsFilterActive,
              isProblemsFilterActive
                ? stats.switchesDown > 0
                  ? tokens.critical
                  : tokens.warning
                : undefined
            )}
            onClick={() => onToggleProblemsFilter?.()}
            title={
              isProblemsFilterActive
                ? 'Limpar filtro de problemas (voltar à visão normal)'
                : 'Destacar switches fora, alertas e erros físicos L1 (CRC / Half-Duplex)'
            }
          >
            <span>Switches</span>
            <strong style={{ color: tokens.textPrimary }}>
              {stats.switchesOk}/{stats.switchesTotal}
            </strong>
            {stats.switchesDown > 0 && (
              <span style={{ color: tokens.critical, fontWeight: 700 }}>· {stats.switchesDown} Fora</span>
            )}
            {stats.switchesWarning > 0 && (
              <span style={{ color: tokens.warning, fontWeight: 700 }}>· {stats.switchesWarning} Alerta</span>
            )}
            {stats.l1Errors > 0 && (
              <span style={{ color: tokens.warning, fontWeight: 700 }}>· {stats.l1Errors} L1</span>
            )}
            {(stats.switchesMaintenance ?? 0) > 0 && (
              <span
                style={{
                  color: tokens.blocked,
                  fontWeight: 700,
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 2,
                }}
                title="Equipamento(s) em Manutenção Programada (OM)"
              >
                · <WrenchIcon size={10} /> {stats.switchesMaintenance} OM
              </span>
            )}
            {stats.switchesNoData > 0 && (
              <span style={{ color: tokens.nodata }}>· {stats.switchesNoData} N/D</span>
            )}
          </button>

          <button
            type="button"
            className={statusCounterBtnClass(false)}
            onClick={() => {
              if (stats.ringsOpen > 0) {
                onClickOpenRingsCounter?.();
              }
            }}
            title={
              stats.ringsTotal === 0
                ? 'Nenhum anel redundante nesta topologia (apenas cascatas/ramais)'
                : stats.ringsOpen > 0
                ? 'Ir para o próximo anel aberto'
                : 'Todos os anéis redundantes estão fechados'
            }
            style={{
              opacity: stats.ringsTotal === 0 ? 0.72 : 1,
              cursor: stats.ringsOpen > 0 ? 'pointer' : 'default',
            }}
          >
            <span>Anéis</span>
            <strong
              style={{
                color:
                  stats.ringsOpen > 0
                    ? tokens.critical
                    : stats.ringsTotal === 0
                    ? tokens.textMuted
                    : tokens.textPrimary,
              }}
            >
              {stats.ringsTotal === 0
                ? '0'
                : stats.ringsOpen > 0
                ? `${stats.ringsOpen}/${stats.ringsTotal} aberto(s)`
                : `${stats.ringsTotal} OK`}
            </strong>
          </button>

          <button
            ref={edgeSummaryBtnRef}
            type="button"
            data-vale-popover-trigger="header-edge-devices"
            className={statusCounterBtnClass(isEdgeDevicesSummaryOpen)}
            disabled={stats.edgeDevicesTotal === 0}
            onClick={() => {
              if (stats.edgeDevicesTotal > 0 && edgeSummaryBtnRef.current) {
                onToggleEdgeDevicesSummary?.(edgeSummaryBtnRef.current.getBoundingClientRect());
              }
            }}
            title={
              stats.edgeDevicesTotal === 0
                ? 'Nenhum dispositivo de borda cadastrado nesta sala'
                : 'Abrir resumo global de dispositivos de borda da sala'
            }
            style={{
              opacity: stats.edgeDevicesTotal === 0 ? 0.65 : 1,
              cursor: stats.edgeDevicesTotal === 0 ? 'default' : 'pointer',
            }}
          >
            <span>Borda</span>
            <strong style={{ color: tokens.textPrimary }}>
              {stats.edgeDevicesTotal === 0
                ? '0'
                : `${stats.edgeDevicesOk}/${stats.edgeDevicesTotal}`}
            </strong>
          </button>
        </div>

        {/* Camada visual (Operação | Mídia Física | Tráfego) + busca compacta */}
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

          <div ref={searchWrapRef} className={searchWrapClass}>
            <SearchIcon
              size={13}
              color={tokens.textMuted}
              style={{ position: 'absolute', left: 9, pointerEvents: 'none' }}
            />
            <input
              ref={searchInputRef}
              type="text"
              className={searchInputClass}
              value={searchQuery}
              onFocus={() => setSearchFocused(true)}
              onChange={(e) => onSearchChange(e.target.value)}
              onKeyDown={(e) => {
                // Isola teclas (Backspace, Esc, Enter, letras) contra atalhos do Grafana / React Flow
                e.stopPropagation();
                if (e.key === 'Escape') {
                  onSearchChange('');
                  setSearchFocused(false);
                  searchInputRef.current?.blur();
                } else if (e.key === 'Enter') {
                  setSearchFocused(false);
                  onSearchSubmit?.();
                }
              }}
              placeholder="Buscar switch, IP ou borda..."
              aria-label="Buscar switch, IP ou dispositivo de borda"
            />
            {searchQuery.length > 0 ? (
              <button
                type="button"
                className={searchClearBtnClass}
                onClick={() => onSearchChange('')}
                title="Limpar busca (Esc)"
                aria-label="Limpar busca"
              >
                <CloseIcon size={12} />
              </button>
            ) : (
              <span className={searchKbdHintClass} aria-hidden="true">
                Ctrl+K
              </span>
            )}

            {showSearchDropdown && searchResults && (
              <div className={searchDropdownClass} role="listbox" aria-label="Resultados da busca">
                {searchResults.nodes.length === 0 && searchResults.edgeDevices.length === 0 ? (
                  <div style={{ fontSize: 11.5, color: tokens.textMuted, padding: '8px 6px', textAlign: 'center' }}>
                    Nenhum switch ou dispositivo de borda encontrado.
                  </div>
                ) : (
                  <>
                    {searchResults.nodes.length > 0 && (
                      <>
                        <div className={searchSectionLabelClass}>
                          Switches / Rádios ({searchResults.nodes.length})
                        </div>
                        {searchResults.nodes.map((node) => (
                          <button
                            key={node.node_id}
                            type="button"
                            role="option"
                            aria-selected={false}
                            className={searchResultItemClass}
                            onClick={() => {
                              setSearchFocused(false);
                              onSelectSearchNode?.(node.node_id);
                            }}
                          >
                            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 7, minWidth: 0 }}>
                              {node.role === 'core' ? (
                                <CoreSwitchIcon size={14} color={tokens.nodeIconCore} />
                              ) : node.role === 'distribution' ? (
                                <DistSwitchIcon size={14} color={tokens.nodeIconCore} />
                              ) : node.role === 'radio' ? (
                                <RadioTowerIcon size={14} color={tokens.nodeIcon} />
                              ) : (
                                <AccessSwitchIcon size={14} color={tokens.nodeIcon} />
                              )}
                              <span style={{ fontSize: 12, fontWeight: 700, overflow: 'hidden', textOverflow: 'ellipsis' }}>
                                {node.label || node.hostname}
                              </span>
                            </span>
                            <span
                              style={{
                                fontSize: 10.5,
                                fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
                                color: tokens.textSecondary,
                                flexShrink: 0,
                              }}
                            >
                              {node.ip} · {node.ring_id}
                            </span>
                          </button>
                        ))}
                      </>
                    )}

                    {searchResults.edgeDevices.length > 0 && (
                      <>
                        <div className={searchSectionLabelClass}>
                          Dispositivos de Borda ({searchResults.edgeDevices.length})
                        </div>
                        {searchResults.edgeDevices.map(({ device, parentNode }) => (
                          <button
                            key={device.device_id}
                            type="button"
                            role="option"
                            aria-selected={false}
                            className={searchResultItemClass}
                            onClick={() => {
                              setSearchFocused(false);
                              onSelectSearchEdgeDevice?.(device.parent_node_id, device.name);
                            }}
                          >
                            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 7, minWidth: 0 }}>
                              <EdgeDeviceIcon size={13} color={tokens.valeAccent} />
                              <span style={{ display: 'flex', flexDirection: 'column', minWidth: 0 }}>
                                <span
                                  style={{
                                    fontSize: 11.5,
                                    fontWeight: 700,
                                    overflow: 'hidden',
                                    textOverflow: 'ellipsis',
                                    whiteSpace: 'nowrap',
                                  }}
                                >
                                  {device.name}
                                </span>
                                <span
                                  style={{
                                    fontSize: 10,
                                    color: tokens.textMuted,
                                    fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
                                  }}
                                >
                                  {device.ip || 'sem IP'} · {device.device_type}
                                </span>
                              </span>
                            </span>
                            <span
                              style={{
                                fontSize: 10.5,
                                fontWeight: 700,
                                fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
                                color: tokens.valeAccent,
                                flexShrink: 0,
                              }}
                            >
                              {parentNode?.label || device.parent_node_id} ({device.switch_port})
                            </span>
                          </button>
                        ))}
                      </>
                    )}
                  </>
                )}
              </div>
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
              onClick={() => onSelectRing(activeRing === ring.ringId ? null : ring.ringId)}
              title={
                activeRing === ring.ringId
                  ? `Desfocar ${ring.ringId} e voltar para visão Geral`
                  : `Focar grupo ${ring.ringId}`
              }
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

          {isProblemsFilterActive && (
            <button
              type="button"
              className={scopeTabBtnClass(true, tokens.warning)}
              onClick={() => onToggleProblemsFilter?.()}
              title="Limpar filtro de switches fora, alertas e erros L1"
            >
              <AlertTriangleIcon size={11} />
              <span>Filtro: Problemas / L1</span>
              <CloseIcon size={10} />
            </button>
          )}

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
      </div>
    </div>
  );
};

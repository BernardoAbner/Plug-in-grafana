import React, { memo } from 'react';
import { Handle, Node, NodeProps, Position, useStore } from '@xyflow/react';
import { css } from '@emotion/css';
import { OperationalStatus, SwitchTelemetry, TopologyNode, VisualLayer } from '../types';
import { TopologyThemeTokens } from '../theme/tokens';

export interface SwitchNodeData extends Record<string, unknown> {
  topologyNode: TopologyNode;
  telemetry?: SwitchTelemetry;
  edgeDeviceCount: number;
  edgeDeviceDownCount: number;
  tokens: TopologyThemeTokens;
  visualLayer: VisualLayer;
  maxCardWidth: number;
  maxCardHeight: number;
  isRootCause: boolean;
  impactedCount: number;
  isImpacted: boolean;
  hasL1Issue: boolean;
  isFocused: boolean;
  isDimmed: boolean;
  onDrillToSala?: (targetSala: string) => void;
}

export type SwitchFlowNode = Node<SwitchNodeData, 'switchNode'>;

const zoomSelector = (s: { transform: [number, number, number] }) => s.transform[2];

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function getStatusColor(status: OperationalStatus, tokens: TopologyThemeTokens): string {
  switch (status) {
    case 'up':
      return tokens.ok;
    case 'warning':
      return tokens.warning;
    case 'down':
      return tokens.critical;
    default:
      return tokens.nodata;
  }
}

function getRoleTag(role: string): string {
  switch (role) {
    case 'core':
      return 'CORE';
    case 'distribution':
      return 'DIST';
    case 'radio':
      return 'RF';
    default:
      return 'SW';
  }
}

const SwitchNodeComponent: React.FC<NodeProps<SwitchFlowNode>> = ({ data, selected }) => {
  const zoom = useStore(zoomSelector);
  const {
    topologyNode,
    telemetry,
    edgeDeviceCount,
    edgeDeviceDownCount,
    tokens,
    visualLayer,
    maxCardWidth,
    maxCardHeight,
    isRootCause,
    impactedCount,
    isImpacted,
    hasL1Issue,
    isFocused,
    isDimmed,
    onDrillToSala,
  } = data;

  const status: OperationalStatus = telemetry?.status ?? 'nodata';
  const statusColor = getStatusColor(status, tokens);
  const isPending = topologyNode.review_status === 'pending';

  // Fator adaptativo baseado no zoom atual:
  // Quanto mais afastado o zoom, maior a fonte e o card (respeitando o espaço livre maxCardWidth/maxCardHeight)
  const boost = zoom < 0.85 ? clamp(0.85 / Math.max(zoom, 0.34), 1, 1.95) : 1;
  const isDetailedZoom = zoom >= 0.85;
  const l1Muted = visualLayer === 'l1' && !hasL1Issue && !isFocused;

  const cardWidth = Math.round(clamp(192 * Math.min(boost, 1.45), 192, maxCardWidth));
  const labelFontSize = +(13.5 * Math.min(boost, 1.72)).toFixed(1); // 13.5px -> até ~23px no zoom afastado
  const ipFontSize = +(11.5 * Math.min(boost, 1.62)).toFixed(1); // 11.5px -> até ~18.6px no zoom afastado
  const badgeFontSize = +(10 * Math.min(boost, 1.42)).toFixed(1);
  const padY = Math.round(clamp(8 * Math.min(boost, 1.35), 8, 12));
  const padX = Math.round(clamp(11 * Math.min(boost, 1.35), 11, 15));

  const effectiveBorderColor = isFocused
    ? tokens.accent
    : visualLayer === 'l1' && hasL1Issue
    ? tokens.warning
    : isRootCause || status === 'down'
    ? tokens.critical
    : status === 'warning'
    ? tokens.warning
    : isPending
    ? tokens.warning
    : tokens.surfaceBorderStrong;

  const cardClass = css`
    width: ${cardWidth}px;
    min-height: ${Math.min(maxCardHeight, Math.round(62 * Math.min(boost, 1.35)))}px;
    border-radius: 10px;
    padding: ${padY}px ${padX}px ${padY}px ${padX + 2}px;
    background: ${isRootCause || status === 'down'
      ? `color-mix(in srgb, ${tokens.critical} 14%, ${tokens.surfaceElevated})`
      : visualLayer === 'l1' && hasL1Issue
      ? `color-mix(in srgb, ${tokens.warning} 14%, ${tokens.surfaceElevated})`
      : tokens.surfaceElevated};
    border: ${isPending && !isRootCause && !isFocused ? '1.5px dashed' : '1.5px solid'} ${effectiveBorderColor};
    border-left: 4.5px solid ${statusColor};
    box-shadow: ${isFocused || selected
      ? `0 0 0 2.5px color-mix(in srgb, ${tokens.accent} 44%, transparent), ${tokens.shadow}`
      : isRootCause
      ? `0 0 0 2px color-mix(in srgb, ${tokens.critical} 44%, transparent), ${tokens.shadow}`
      : tokens.shadow};
    color: ${tokens.textPrimary};
    font-family: Inter, -apple-system, BlinkMacSystemFont, sans-serif;
    opacity: ${isDimmed ? 0.15 : l1Muted ? 0.32 : 1};
    filter: ${isDimmed ? 'blur(1.5px)' : 'none'};
    transition: opacity 200ms ease, filter 200ms ease, border-color 150ms ease, box-shadow 150ms ease;
    cursor: pointer;
    user-select: none;
    position: relative;

    &:hover {
      border-color: ${tokens.accent};
    }
  `;

  const topRowClass = css`
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 6px;
  `;

  const labelClass = css`
    font-size: ${labelFontSize}px;
    font-weight: 800;
    line-height: 1.15;
    letter-spacing: 0.01em;
    color: ${tokens.textPrimary};
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  `;

  const roleBadgeClass = css`
    font-size: ${badgeFontSize}px;
    font-weight: 700;
    padding: 1.5px 6px;
    border-radius: 4px;
    letter-spacing: 0.04em;
    flex-shrink: 0;
    background: color-mix(in srgb, ${statusColor} 15%, transparent);
    border: 1px solid color-mix(in srgb, ${statusColor} 42%, transparent);
    color: ${statusColor};
  `;

  const ipRowClass = css`
    margin-top: 5px;
    font-size: ${ipFontSize}px;
    font-weight: 600;
    line-height: 1.2;
    font-variant-numeric: tabular-nums;
    color: ${tokens.mode === 'dark' ? '#dce4f0' : '#1e293b'};
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 6px;
  `;

  const alertRibbonClass = (bgColor: string) => css`
    display: inline-flex;
    align-items: center;
    gap: 4px;
    margin-bottom: 5px;
    padding: 2px 7px;
    border-radius: 5px;
    font-size: ${badgeFontSize}px;
    font-weight: 800;
    letter-spacing: 0.03em;
    background: color-mix(in srgb, ${bgColor} 22%, transparent);
    border: 1px solid color-mix(in srgb, ${bgColor} 58%, transparent);
    color: ${bgColor};
  `;

  const metricsRowClass = css`
    display: flex;
    align-items: center;
    gap: 8px;
    margin-top: 6px;
    padding-top: 5px;
    border-top: 1px solid ${tokens.surfaceBorder};
    font-size: 10.5px;
    color: ${tokens.textSecondary};
  `;

  const footerRowClass = css`
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 6px;
    margin-top: 6px;
  `;

  const edgeBadgeColor =
    edgeDeviceDownCount > 0 ? tokens.critical : edgeDeviceCount > 0 ? tokens.ok : tokens.nodata;

  const edgeBadgeClass = css`
    display: inline-flex;
    align-items: center;
    gap: 3px;
    font-size: ${badgeFontSize}px;
    font-weight: 700;
    padding: 1.5px 7px;
    border-radius: 999px;
    flex-shrink: 0;
    background: color-mix(in srgb, ${edgeBadgeColor} 15%, transparent);
    border: 1px solid color-mix(in srgb, ${edgeBadgeColor} 45%, transparent);
    color: ${edgeBadgeColor};
  `;

  const drillBtnClass = css`
    display: inline-flex;
    align-items: center;
    gap: 3px;
    font-size: ${badgeFontSize}px;
    font-weight: 700;
    padding: 2px 8px;
    border-radius: 6px;
    border: 1px solid color-mix(in srgb, ${tokens.accent} 52%, transparent);
    background: color-mix(in srgb, ${tokens.accent} 16%, transparent);
    color: ${tokens.accent};
    cursor: pointer;

    &:hover {
      background: color-mix(in srgb, ${tokens.accent} 26%, transparent);
    }
  `;

  const invisibleHandle: React.CSSProperties = {
    width: 6,
    height: 6,
    opacity: 0,
    pointerEvents: 'none',
  };

  return (
    <div className={cardClass} title={`${topologyNode.hostname} (${topologyNode.ip || 'sem IP'})`}>
      <Handle type="target" id="top-t" position={Position.Top} style={invisibleHandle} />
      <Handle type="source" id="top-s" position={Position.Top} style={invisibleHandle} />
      <Handle type="target" id="bottom-t" position={Position.Bottom} style={invisibleHandle} />
      <Handle type="source" id="bottom-s" position={Position.Bottom} style={invisibleHandle} />
      <Handle type="target" id="left-t" position={Position.Left} style={invisibleHandle} />
      <Handle type="source" id="left-s" position={Position.Left} style={invisibleHandle} />
      <Handle type="target" id="right-t" position={Position.Right} style={invisibleHandle} />
      <Handle type="source" id="right-s" position={Position.Right} style={invisibleHandle} />

      {isRootCause && (
        <div className={alertRibbonClass(tokens.critical)}>
          🎯 CAUSA RAIZ{impactedCount > 0 ? ` (+${impactedCount})` : ''}
        </div>
      )}
      {!isRootCause && isImpacted && (
        <div className={alertRibbonClass(tokens.warning)}>↳ Impactado</div>
      )}

      <div className={topRowClass}>
        <span className={labelClass}>{topologyNode.label || topologyNode.hostname}</span>
        <span className={roleBadgeClass}>{getRoleTag(topologyNode.role)}</span>
      </div>

      <div className={ipRowClass}>
        <span>{topologyNode.ip || '—'}</span>
        {edgeDeviceCount > 0 && (
          <span className={edgeBadgeClass}>
            🔌 {edgeDeviceCount}
            {edgeDeviceDownCount > 0 ? ` (${edgeDeviceDownCount}!)` : ''}
          </span>
        )}
      </div>

      {isDetailedZoom && telemetry && (
        <div className={metricsRowClass}>
          <span>CPU: {telemetry.cpuUtil !== undefined ? `${telemetry.cpuUtil.toFixed(0)}%` : '-'}</span>
          <span>Temp: {telemetry.temperature !== undefined ? `${telemetry.temperature.toFixed(0)}°C` : '-'}</span>
          {telemetry.icmpSec !== undefined && <span>RTT: {(telemetry.icmpSec * 1000).toFixed(1)}ms</span>}
        </div>
      )}

      {topologyNode.drill_target_sala && onDrillToSala && (
        <div className={footerRowClass}>
          <span />
          <button
            type="button"
            className={drillBtnClass}
            onClick={(e) => {
              e.stopPropagation();
              onDrillToSala(topologyNode.drill_target_sala);
            }}
            title={`Abrir topologia ${topologyNode.drill_target_sala.toUpperCase()}`}
          >
            Abrir {topologyNode.drill_target_sala.toUpperCase()} ↗
          </button>
        </div>
      )}
    </div>
  );
};

export const SwitchNode = memo(SwitchNodeComponent);

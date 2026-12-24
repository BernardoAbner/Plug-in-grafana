import React, { memo, useState } from 'react';
import { BaseEdge, Edge, EdgeLabelRenderer, EdgeProps, Position, useStore } from '@xyflow/react';
import { css, keyframes } from '@emotion/css';
import { EdgeLineStyle, EdgeTelemetry, TopologyEdge, VisualLayer } from '../types';
import { MEDIA_PALETTE, TopologyThemeTokens } from '../theme/tokens';
import { EdgeRoutingSlot } from '../utils/layoutOrganizer';
import { ObstacleRect, routeEdgeAvoidingObstacles } from '../utils/obstacleRouter';

export interface TopologyEdgeData extends Record<string, unknown> {
  topologyEdge: TopologyEdge;
  telemetry?: EdgeTelemetry;
  tokens: TopologyThemeTokens;
  visualLayer: VisualLayer;
  lineStyle: EdgeLineStyle;
  showPortLabels: boolean;
  routingSlot?: EdgeRoutingSlot;
  obstacles: ObstacleRect[];
  trafficWarnPct: number;
  trafficCritPct: number;
  isDimmed: boolean;
  isHighlighted: boolean;
}

export type TopologyFlowEdge = Edge<TopologyEdgeData, 'topologyEdge'>;

const zoomSelector = (s: { transform: [number, number, number] }) => s.transform[2];

const flowDash = keyframes`
  from {
    stroke-dashoffset: 24;
  }
  to {
    stroke-dashoffset: 0;
  }
`;

function formatBps(bps: number | undefined): string {
  if (bps === undefined || !Number.isFinite(bps)) {
    return '-';
  }
  if (bps >= 1_000_000_000) {
    return `${(bps / 1_000_000_000).toFixed(1)}G`;
  }
  if (bps >= 1_000_000) {
    return `${Math.round(bps / 1_000_000)}M`;
  }
  if (bps >= 1_000) {
    return `${Math.round(bps / 1_000)}K`;
  }
  return `${Math.round(bps)}b`;
}

function formatMediaLabel(mediaType: string): string {
  switch (mediaType) {
    case 'FO_Multimodo_1Gb':
      return 'FO MM 1Gb';
    case 'FO_Multimodo_100Mb':
      return 'FO MM 100Mb';
    case 'FO_Monomodo_10Gb':
      return 'FO SM 10Gb';
    case 'FO_Monomodo_1Gb':
      return 'FO SM 1Gb';
    case 'Cabo_UTP':
      return 'UTP';
    case 'RF':
      return 'Rádio RF';
    default:
      return mediaType || 'N/A';
  }
}

const TopologyEdgeComponent: React.FC<EdgeProps<TopologyFlowEdge>> = ({
  id,
  sourceX,
  sourceY,
  targetX,
  targetY,
  sourcePosition,
  targetPosition,
  data,
}) => {
  const [hovered, setHovered] = useState(false);
  const zoom = useStore(zoomSelector);
  const pillScale = zoom < 0.85 ? Math.min(1.28, Math.max(1, 0.82 / Math.max(zoom, 0.55))) : 1;

  const isHorizontalHandles =
    (sourcePosition === Position.Left || sourcePosition === Position.Right) &&
    (targetPosition === Position.Left || targetPosition === Position.Right);

  const routed = routeEdgeAvoidingObstacles({
    lineStyle: data?.lineStyle ?? 'straight',
    sourceX,
    sourceY,
    targetX,
    targetY,
    isHorizontalHandles,
    slot: data?.routingSlot,
    obstacles: data?.obstacles ?? [],
  });

  const { path: edgePath, labelX, labelY } = routed;

  if (!data) {
    return <BaseEdge id={id} path={edgePath} />;
  }

  const {
    topologyEdge,
    telemetry,
    tokens,
    visualLayer,
    showPortLabels,
    trafficWarnPct,
    trafficCritPct,
    isDimmed,
    isHighlighted,
  } = data;

  const status = telemetry?.status ?? (topologyEdge.is_blocked ? 'blocked' : 'nodata');
  const isBlockedRep = status === 'blocked' || topologyEdge.is_blocked;
  const isAlarming = !isBlockedRep && (status === 'down' || status === 'warning');

  // ALARM BREAK-THROUGH: cabos em queda/alerta NUNCA somem nem borram durante o destaque!
  const effectiveDimmed = isDimmed && !isAlarming;

  // No modo Operação (ISA-101), cabos saudáveis ficam em cinza técnico neutro; cores vibrantes só em alarmes e REP ALT!
  const neutralCableColor = tokens.mode === 'dark' ? 'rgba(148, 163, 184, 0.56)' : '#94a3b8';

  let strokeColor = neutralCableColor;
  let strokeDasharray: string | undefined;
  let strokeWidth = isHighlighted ? 2.8 : 2;
  let edgeOpacity = status === 'nodata' ? 0.5 : 0.9;
  let animateFlow = false;

  if (visualLayer === 'operation') {
    if (isBlockedRep) {
      strokeColor = tokens.blocked;
      strokeDasharray = '7 5';
      strokeWidth = 2.3;
      edgeOpacity = 0.95;
    } else if (status === 'down') {
      strokeColor = tokens.critical;
      strokeDasharray = '6 4';
      strokeWidth = 3.1;
      edgeOpacity = 1;
    } else if (status === 'warning') {
      strokeColor = tokens.warning;
      strokeWidth = 2.6;
      edgeOpacity = 0.96;
    } else if (status === 'nodata') {
      strokeColor = tokens.nodata;
      strokeDasharray = '2 4';
      edgeOpacity = 0.45;
    } else {
      strokeColor = isHighlighted ? tokens.accent : neutralCableColor;
    }
    if (topologyEdge.is_rf && !strokeDasharray) {
      strokeDasharray = '8 4';
    }
  } else if (visualLayer === 'media') {
    if (status === 'down') {
      strokeColor = tokens.critical;
      strokeDasharray = '6 4';
      strokeWidth = 3.1;
    } else if (isBlockedRep) {
      strokeColor = tokens.blocked;
      strokeDasharray = '7 5';
      strokeWidth = 2.4;
    } else {
      strokeColor = MEDIA_PALETTE[topologyEdge.media_type] ?? neutralCableColor;
      strokeWidth = isHighlighted ? 3.1 : 2.3;
    }
    edgeOpacity = 0.95;
    if ((topologyEdge.is_rf || topologyEdge.media_type === 'RF') && !strokeDasharray) {
      strokeDasharray = '8 4';
    }
  } else if (visualLayer === 'traffic') {
    const util = telemetry?.utilizationPct;
    if (isBlockedRep) {
      strokeColor = tokens.blocked;
      strokeDasharray = '7 5';
    } else if (status === 'down') {
      strokeColor = tokens.critical;
      strokeDasharray = '5 4';
      strokeWidth = 3;
    } else if (util !== undefined) {
      if (util >= trafficCritPct) {
        strokeColor = tokens.critical;
        strokeWidth = 3.2;
      } else if (util >= trafficWarnPct) {
        strokeColor = tokens.warning;
        strokeWidth = 2.8;
      } else {
        strokeColor = tokens.ok;
        strokeWidth = 2.3;
      }
      strokeDasharray = '8 4';
      animateFlow = true;
    } else {
      strokeColor = tokens.nodata;
      edgeOpacity = 0.42;
    }
  } else if (visualLayer === 'l1') {
    if (telemetry?.hasL1Error) {
      strokeColor = telemetry.isHalfDuplex ? tokens.critical : tokens.warning;
      strokeWidth = 3.2;
      edgeOpacity = 1;
    } else {
      strokeColor = neutralCableColor;
      strokeWidth = 1.5;
      edgeOpacity = 0.24;
    }
  }

  if (effectiveDimmed) {
    edgeOpacity = 0.11;
  } else if (isDimmed && isAlarming) {
    edgeOpacity = 0.88;
  }

  const animatedClass = animateFlow
    ? css`
        animation: ${flowDash} 1.4s linear infinite;
      `
    : undefined;

  const hasTraffic = telemetry?.rxBps !== undefined || telemetry?.txBps !== undefined;
  const portsPair =
    topologyEdge.source_port || topologyEdge.target_port
      ? `${topologyEdge.source_port || '?'} ↔ ${topologyEdge.target_port || '?'}`
      : null;

  let pillText: string | null = null;
  if (isBlockedRep) {
    pillText = portsPair && showPortLabels ? `🔒 ${portsPair} · REP ALT` : '🔒 REP ALT';
  } else if (status === 'down' && visualLayer !== 'l1') {
    pillText = portsPair && showPortLabels ? `✕ ${portsPair}` : '✕ FORA';
  } else if (topologyEdge.is_rf) {
    const rssi = telemetry?.rfRssi !== undefined ? `${telemetry.rfRssi} dBm` : 'RF';
    const snr = telemetry?.rfSnr !== undefined ? ` | ${telemetry.rfSnr} dB` : '';
    const thr = hasTraffic ? ` | ${formatBps(Math.max(telemetry?.rxBps ?? 0, telemetry?.txBps ?? 0))}` : '';
    pillText = `📡 ${rssi}${snr}${thr}`;
  } else if (visualLayer === 'traffic' && hasTraffic) {
    const pct = telemetry?.utilizationPct !== undefined ? ` (${Math.round(telemetry.utilizationPct)}%)` : '';
    pillText = `↓${formatBps(telemetry?.rxBps)} ↑${formatBps(telemetry?.txBps)}${pct}`;
  } else if (visualLayer === 'l1' && telemetry?.hasL1Error) {
    pillText = telemetry.isHalfDuplex
      ? `⚠ Half-Duplex${telemetry.totalErrors > 0 ? ` · ${telemetry.totalErrors} err` : ''}`
      : `⚠ ${telemetry.totalErrors} err/disc`;
  } else if ((visualLayer === 'media' || visualLayer === 'operation') && showPortLabels && portsPair) {
    pillText = portsPair;
  }

  const pillBorderColor =
    visualLayer === 'operation' && !isAlarming && !isBlockedRep
      ? tokens.surfaceBorderStrong
      : `color-mix(in srgb, ${strokeColor} 68%, transparent)`;

  const pillTextColor =
    isBlockedRep
      ? tokens.blocked
      : status === 'down'
      ? tokens.critical
      : status === 'warning'
      ? tokens.warning
      : visualLayer === 'operation'
      ? tokens.textSecondary
      : tokens.textPrimary;

  const pillClass = css`
    position: absolute;
    transform: translate(-50%, -50%) translate(${labelX}px, ${labelY}px) scale(${pillScale.toFixed(2)});
    pointer-events: all;
    z-index: ${hovered ? 45 : isAlarming ? 22 : 15};
    font-size: 9.5px;
    font-weight: 700;
    font-variant-numeric: tabular-nums;
    padding: 1.5px 6px;
    border-radius: 4px;
    background: ${tokens.pillBg};
    border: 1px ${isBlockedRep ? 'dashed' : 'solid'} ${pillBorderColor};
    color: ${pillTextColor};
    white-space: nowrap;
    box-shadow: 0 2px 6px rgba(0, 0, 0, 0.34);
    opacity: ${effectiveDimmed ? 0.12 : 0.98};
    filter: ${effectiveDimmed ? 'blur(1.2px)' : 'none'};
    transition: opacity 200ms ease, filter 200ms ease;
    cursor: default;
  `;

  const tooltipClass = css`
    position: absolute;
    transform: translate(-50%, -118%) translate(${labelX}px, ${labelY}px);
    pointer-events: none;
    z-index: 100;
    min-width: 220px;
    padding: 8px 10px;
    border-radius: 8px;
    background: ${tokens.surfaceElevated};
    border: 1px solid ${tokens.surfaceBorderStrong};
    box-shadow: ${tokens.shadow};
    color: ${tokens.textPrimary};
    font-size: 11px;
    line-height: 1.45;
  `;

  return (
    <>
      {!effectiveDimmed && (
        <path
          d={edgePath}
          fill="none"
          stroke={tokens.canvasBg}
          strokeWidth={strokeWidth + 4}
          strokeLinecap="round"
          strokeLinejoin="round"
          style={{ pointerEvents: 'none', opacity: 0.92 }}
        />
      )}

      <path
        d={edgePath}
        fill="none"
        stroke="transparent"
        strokeWidth={14}
        onMouseEnter={() => setHovered(true)}
        onMouseLeave={() => setHovered(false)}
      />

      <BaseEdge
        id={id}
        path={edgePath}
        className={animatedClass}
        style={{
          stroke: strokeColor,
          strokeWidth: hovered ? strokeWidth + 1 : strokeWidth,
          strokeDasharray,
          opacity: edgeOpacity,
          filter: effectiveDimmed ? 'blur(1.2px)' : undefined,
          transition: 'opacity 200ms ease, stroke 150ms ease',
        }}
      />

      {(pillText || hovered) && (
        <EdgeLabelRenderer>
          {pillText && (
            <div
              className={`nodrag nopan ${pillClass}`}
              onMouseEnter={() => setHovered(true)}
              onMouseLeave={() => setHovered(false)}
            >
              {pillText}
            </div>
          )}

          {hovered && !effectiveDimmed && (
            <div className={`nodrag nopan ${tooltipClass}`}>
              <div style={{ fontWeight: 700, marginBottom: 4, color: isAlarming || isBlockedRep ? strokeColor : tokens.textPrimary }}>
                {topologyEdge.source_port || '?'} ↔ {topologyEdge.target_port || '?'}
              </div>
              <div style={{ color: tokens.textSecondary }}>
                Mídia: <strong style={{ color: tokens.textPrimary }}>{formatMediaLabel(topologyEdge.media_type)}</strong>{' '}
                · {topologyEdge.speed_mbps || 1000} Mbps
              </div>
              <div style={{ color: tokens.textSecondary }}>
                Estado:{' '}
                <strong style={{ color: pillTextColor }}>
                  {isBlockedRep
                    ? 'REP ALT (Redundância em standby)'
                    : status === 'down'
                    ? 'FORA (Down)'
                    : status === 'warning'
                    ? 'Incidente / Alerta'
                    : status === 'up'
                    ? 'Operacional (OK)'
                    : 'Sem dados'}
                </strong>
              </div>
              {hasTraffic && (
                <div style={{ color: tokens.textSecondary }}>
                  Tráfego: ↓ {formatBps(telemetry?.rxBps)} / ↑ {formatBps(telemetry?.txBps)}
                  {telemetry?.utilizationPct !== undefined ? ` (${telemetry.utilizationPct.toFixed(1)}%)` : ''}
                </div>
              )}
              {topologyEdge.is_rf && (
                <div style={{ color: tokens.accent }}>
                  RF: RSSI {telemetry?.rfRssi ?? '-'} dBm · SNR {telemetry?.rfSnr ?? '-'} dB
                </div>
              )}
              {telemetry && (telemetry.totalErrors > 0 || telemetry.isHalfDuplex) && (
                <div style={{ color: tokens.warning, fontWeight: 600 }}>
                  L1: {telemetry.totalErrors} erros/descartes
                  {telemetry.isHalfDuplex ? ' · Half-Duplex!' : ''}
                </div>
              )}
            </div>
          )}
        </EdgeLabelRenderer>
      )}
    </>
  );
};

export const TopologyEdgeLine = memo(TopologyEdgeComponent);

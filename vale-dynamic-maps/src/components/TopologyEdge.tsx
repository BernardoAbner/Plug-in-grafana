import React, { memo, useState } from 'react';
import {
  BaseEdge,
  Edge,
  EdgeLabelRenderer,
  EdgeProps,
  getBezierPath,
  getStraightPath,
  Position,
  useStore,
} from '@xyflow/react';
import { css, keyframes } from '@emotion/css';
import { EdgeLineStyle, EdgeTelemetry, TopologyEdge, VisualLayer } from '../types';
import { MEDIA_PALETTE, TopologyThemeTokens } from '../theme/tokens';
import { EdgeRoutingSlot } from '../utils/layoutOrganizer';

export interface TopologyEdgeData extends Record<string, unknown> {
  topologyEdge: TopologyEdge;
  telemetry?: EdgeTelemetry;
  tokens: TopologyThemeTokens;
  visualLayer: VisualLayer;
  lineStyle: EdgeLineStyle;
  showPortLabels: boolean;
  routingSlot?: EdgeRoutingSlot;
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

/**
 * Roteador ortogonal Manhattan com trilhos (lanes) paralelos separados e offsets de pino,
 * garantindo que duas linhas nunca corram sobrepostas na mesma reta.
 */
function buildNonOverlappingOrthogonalPath(params: {
  sourceX: number;
  sourceY: number;
  targetX: number;
  targetY: number;
  sourcePosition: Position;
  targetPosition: Position;
  slot?: EdgeRoutingSlot;
}): [string, number, number] {
  const { sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition, slot } = params;
  const isHorizontal =
    (sourcePosition === Position.Left || sourcePosition === Position.Right) &&
    (targetPosition === Position.Left || targetPosition === Position.Right);

  // Conexão lateral limpa (mesma linha horizontal, ex.: DIST-01 <-> DIST-02 ou A03-SW02 <-> A03-SW04)
  if (isHorizontal) {
    const laneOffset = slot && slot.laneCount > 1 ? (slot.laneIndex - (slot.laneCount - 1) / 2) * 14 : 0;
    const midX = (sourceX + targetX) / 2;
    const y1 = sourceY + laneOffset;
    const y2 = targetY + laneOffset;
    if (Math.abs(y1 - y2) < 2) {
      return [`M ${sourceX} ${y1} L ${targetX} ${y2}`, midX, y1];
    }
    const r = Math.min(8, Math.abs(targetX - sourceX) / 4, Math.abs(y2 - y1) / 2);
    const dirX = targetX >= sourceX ? 1 : -1;
    const dirY = y2 >= y1 ? 1 : -1;
    const path = [
      `M ${sourceX} ${y1}`,
      `L ${midX - dirX * r} ${y1}`,
      `Q ${midX} ${y1} ${midX} ${y1 + dirY * r}`,
      `L ${midX} ${y2 - dirY * r}`,
      `Q ${midX} ${y2} ${midX + dirX * r} ${y2}`,
      `L ${targetX} ${y2}`,
    ].join(' ');
    return [path, midX, (y1 + y2) / 2];
  }

  // Conexão vertical hierárquica (CORE -> DIST, DIST -> ANEL, intra-anel)
  const sx = sourceX + (slot?.sourceOffsetX ?? 0);
  const tx = targetX + (slot?.targetOffsetX ?? 0);
  const sy = sourceY;
  const ty = targetY;

  // Se estiverem praticamente alinhados na vertical, linha reta vertical limpa!
  if (Math.abs(sx - tx) < 8) {
    const avgX = (sx + tx) / 2;
    return [`M ${avgX} ${sy} L ${avgX} ${ty}`, avgX, (sy + ty) / 2];
  }

  // Distribui a altura da dobra horizontal (bendY) em trilhos paralelos separados dentro do corredor [sy, ty]
  const dy = ty - sy;
  const absDy = Math.abs(dy);
  const dirY = dy >= 0 ? 1 : -1;
  const dirX = tx >= sx ? 1 : -1;

  const margin = Math.min(28, absDy * 0.18);
  const usableSpan = Math.max(12, absDy - margin * 2);
  const laneCount = Math.max(1, slot?.laneCount ?? 1);
  const laneIndex = slot?.laneIndex ?? 0;

  const fraction = laneCount <= 1 ? 0.5 : (laneIndex + 0.5) / laneCount;
  const bendY = sy + dirY * (margin + usableSpan * fraction);

  const r = Math.min(9, Math.abs(tx - sx) / 3, Math.abs(bendY - sy) / 2, Math.abs(ty - bendY) / 2);

  const path = [
    `M ${sx} ${sy}`,
    `L ${sx} ${bendY - dirY * r}`,
    `Q ${sx} ${bendY} ${sx + dirX * r} ${bendY}`,
    `L ${tx - dirX * r} ${bendY}`,
    `Q ${tx} ${bendY} ${tx} ${bendY + dirY * r}`,
    `L ${tx} ${ty}`,
  ].join(' ');

  // Posiciona a pílula no trecho vertical final (próximo ao destino) quando o corredor tem muitas lanes,
  // evitando colisões de texto no meio do barramento!
  const labelX = laneCount > 3 ? tx : (sx + tx) / 2;
  const labelY = laneCount > 3 ? ty - dirY * Math.min(34, Math.abs(ty - bendY) * 0.5) : bendY;

  return [path, labelX, labelY];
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
  const pillScale = zoom < 0.85 ? Math.min(1.65, Math.max(1, 0.85 / Math.max(zoom, 0.44))) : 1;

  const lineStyle = data?.lineStyle ?? 'smoothstep';

  let edgePath = '';
  let rawLabelX = 0;
  let rawLabelY = 0;

  if (lineStyle === 'bezier') {
    [edgePath, rawLabelX, rawLabelY] = getBezierPath({
      sourceX,
      sourceY,
      sourcePosition,
      targetX,
      targetY,
      targetPosition,
    });
  } else if (lineStyle === 'straight') {
    [edgePath, rawLabelX, rawLabelY] = getStraightPath({
      sourceX,
      sourceY,
      targetX,
      targetY,
    });
  } else {
    [edgePath, rawLabelX, rawLabelY] = buildNonOverlappingOrthogonalPath({
      sourceX,
      sourceY,
      targetX,
      targetY,
      sourcePosition,
      targetPosition,
      slot: data?.routingSlot,
    });
  }

  if (!data) {
    return <BaseEdge id={id} path={edgePath} />;
  }

  // Usa sempre as coordenadas pré-resolvidas sem colisão no modo Orto (e também evita colisão nos outros modos)
  const labelX = data.routingSlot?.labelX !== undefined ? data.routingSlot.labelX : rawLabelX;
  const labelY = data.routingSlot?.labelY !== undefined ? data.routingSlot.labelY : rawLabelY;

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

  let strokeColor = tokens.nodata;
  let strokeDasharray: string | undefined;
  let strokeWidth = isHighlighted ? 2.8 : 2.1;
  let edgeOpacity = status === 'nodata' ? 0.68 : 0.94;
  let animateFlow = false;

  if (visualLayer === 'operation') {
    if (status === 'blocked' || topologyEdge.is_blocked) {
      strokeColor = tokens.blocked;
      strokeDasharray = '6 5';
    } else if (status === 'down') {
      strokeColor = tokens.critical;
      strokeDasharray = '5 4';
      strokeWidth = 3;
    } else if (status === 'warning') {
      strokeColor = tokens.warning;
      strokeWidth = 2.5;
    } else if (status === 'up') {
      strokeColor = tokens.ok;
    }
    if (topologyEdge.is_rf && !strokeDasharray) {
      strokeDasharray = '8 4';
    }
  } else if (visualLayer === 'media') {
    strokeColor = status === 'down' ? tokens.critical : MEDIA_PALETTE[topologyEdge.media_type] ?? tokens.nodata;
    strokeWidth = status === 'down' ? 3 : isHighlighted ? 3.2 : 2.3;
    edgeOpacity = 0.95;
    if (status === 'down') {
      strokeDasharray = '5 4';
    } else if (topologyEdge.is_rf || topologyEdge.media_type === 'RF') {
      strokeDasharray = '8 4';
    } else if (topologyEdge.is_blocked) {
      strokeDasharray = '5 5';
    }
  } else if (visualLayer === 'traffic') {
    const util = telemetry?.utilizationPct;
    if (status === 'blocked' || topologyEdge.is_blocked) {
      strokeColor = tokens.blocked;
      strokeDasharray = '6 5';
    } else if (status === 'down') {
      strokeColor = tokens.critical;
      strokeDasharray = '4 4';
      strokeWidth = 2.8;
    } else if (util !== undefined) {
      if (util >= trafficCritPct) {
        strokeColor = tokens.critical;
        strokeWidth = 3.2;
      } else if (util >= trafficWarnPct) {
        strokeColor = tokens.warning;
        strokeWidth = 2.8;
      } else {
        strokeColor = tokens.ok;
        strokeWidth = 2.4;
      }
      strokeDasharray = '8 4';
      animateFlow = true;
    } else {
      strokeColor = tokens.nodata;
      edgeOpacity = 0.45;
    }
  } else if (visualLayer === 'l1') {
    if (telemetry?.hasL1Error) {
      strokeColor = telemetry.isHalfDuplex ? tokens.critical : tokens.warning;
      strokeWidth = 3.2;
      edgeOpacity = 1;
    } else {
      strokeColor = tokens.nodata;
      strokeWidth = 1.5;
      edgeOpacity = 0.22;
    }
  }

  if (isDimmed) {
    edgeOpacity = 0.1;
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
  if (topologyEdge.is_blocked) {
    pillText = portsPair && showPortLabels ? `${portsPair} · REP ALT` : 'REP ALT';
  } else if (status === 'down' && visualLayer !== 'l1') {
    pillText = portsPair && showPortLabels ? `✕ ${portsPair}` : '✕ DOWN';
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

  const pillClass = css`
    position: absolute;
    transform: translate(-50%, -50%) translate(${labelX}px, ${labelY}px) scale(${pillScale.toFixed(2)});
    pointer-events: all;
    z-index: ${hovered ? 45 : 15};
    font-size: 9.5px;
    font-weight: 700;
    font-variant-numeric: tabular-nums;
    padding: 1.5px 6px;
    border-radius: 4px;
    background: ${tokens.pillBg};
    border: 1px solid color-mix(in srgb, ${strokeColor} 64%, transparent);
    color: ${tokens.textPrimary};
    white-space: nowrap;
    box-shadow: 0 2px 6px rgba(0, 0, 0, 0.34);
    opacity: ${isDimmed ? 0.12 : 0.98};
    filter: ${isDimmed ? 'blur(1.2px)' : 'none'};
    transition: opacity 200ms ease, filter 200ms ease;
    cursor: default;
  `;

  const tooltipClass = css`
    position: absolute;
    transform: translate(-50%, -118%) translate(${labelX}px, ${labelY}px);
    pointer-events: none;
    z-index: 100;
    min-width: 215px;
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
      {/* Halo na cor do fundo cria efeito de "ponte" em cruzamentos de 90°, evitando falso conectado */}
      {!isDimmed && (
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

      {/* Hit area invisível larga para hover */}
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
          filter: isDimmed ? 'blur(1.2px)' : undefined,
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

          {hovered && !isDimmed && (
            <div className={`nodrag nopan ${tooltipClass}`}>
              <div style={{ fontWeight: 700, marginBottom: 4, color: strokeColor }}>
                {topologyEdge.source_port || '?'} ↔ {topologyEdge.target_port || '?'}
              </div>
              <div style={{ color: tokens.textSecondary }}>
                Mídia: <strong style={{ color: tokens.textPrimary }}>{formatMediaLabel(topologyEdge.media_type)}</strong>{' '}
                · {topologyEdge.speed_mbps || 1000} Mbps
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
              {topologyEdge.is_blocked && (
                <div style={{ color: tokens.blocked, fontWeight: 600 }}>
                  Porta bloqueada por redundância (REP ALT)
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

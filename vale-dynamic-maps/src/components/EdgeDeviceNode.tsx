import React, { memo } from 'react';
import { BaseEdge, Edge, EdgeLabelRenderer, EdgeProps, Handle, Node, NodeProps, Position } from '@xyflow/react';
import { css, keyframes } from '@emotion/css';
import { EdgeDevice, EdgeDeviceTelemetry, VisualLayer } from '../types';
import { MEDIA_PALETTE, TopologyThemeTokens } from '../theme/tokens';
import { formatEdgeBps } from '../utils/edgeLabelLayout';
import { EDGE_DEVICE_NODE_HEIGHT, EDGE_DEVICE_NODE_WIDTH } from '../utils/edgeDevicesLayout';
import { classifyEdgeDeviceDuplex } from '../utils/searchMatcher';
import {
  AlertTriangleIcon,
  CheckCircleIcon,
  EdgeDeviceIcon,
  HelpCircleIcon,
  WrenchIcon,
  XCircleIcon,
} from './icons/TopologyIcons';
import { usePopoverActions } from './PopoverContext';

export interface EdgeDeviceNodeData extends Record<string, unknown> {
  device: EdgeDevice;
  telemetry?: EdgeDeviceTelemetry;
  tokens: TopologyThemeTokens;
  isSelected?: boolean;
  onSelectDevice?: (deviceId: string) => void;
}

export type EdgeDeviceFlowNode = Node<EdgeDeviceNodeData, 'edgeDeviceNode'>;

const MONO_FONT = 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';

const EdgeDeviceNodeComponent: React.FC<NodeProps<EdgeDeviceFlowNode>> = ({ data }) => {
  const { device, telemetry, tokens, isSelected, onSelectDevice } = data;
  const status = telemetry?.status ?? 'nodata';
  const inMaintenance = Boolean(telemetry?.inMaintenance || device.in_maintenance);
  const dupClass = classifyEdgeDeviceDuplex(device.speed_mbps, device.duplex);
  const activeProblems = telemetry?.activeProblems ?? [];
  const isMismatch = activeProblems.some((p) => p.severity >= 4);
  const hasWarnTrigger = activeProblems.some((p) => p.severity >= 2);
  const isLegacy10m = dupClass === 'legacy_10m_half' || dupClass === 'legacy_10m_full';
  const isCableMoved = Boolean(telemetry?.cableMovedSuspected);

  const isCritical = !inMaintenance && (status === 'down' || isMismatch);
  const isWarning = !inMaintenance && !isCritical && (status === 'warning' || isCableMoved || hasWarnTrigger);

  let borderStyle = `1.5px solid ${tokens.nodeBorder}`;
  let accentColor = tokens.nodeIcon;
  let haloShadow = '';

  if (inMaintenance) {
    borderStyle = `2px dashed ${tokens.blockedBorder}`;
    accentColor = tokens.blocked;
  } else if (isCritical) {
    borderStyle = `2px solid ${tokens.criticalBorder}`;
    accentColor = tokens.critical;
    if (tokens.criticalHalo !== 'none') {
      haloShadow = `${tokens.criticalHalo}, `;
    }
  } else if (isWarning) {
    borderStyle = `2px solid ${tokens.warningBorder}`;
    accentColor = tokens.warning;
    if (tokens.warningHalo !== 'none') {
      haloShadow = `${tokens.warningHalo}, `;
    }
  } else if (status === 'nodata') {
    borderStyle = `1.5px dashed ${tokens.nodata}`;
    accentColor = tokens.nodata;
  } else if (status === 'up') {
    accentColor = tokens.ok;
  }

  const cardClass = css`
    width: ${EDGE_DEVICE_NODE_WIDTH}px;
    height: ${EDGE_DEVICE_NODE_HEIGHT}px;
    box-sizing: border-box;
    overflow: hidden;
    border-radius: 9px;
    padding: 7px 10px 6px;
    background: ${tokens.surfaceElevated};
    border: ${borderStyle};
    box-shadow: ${isSelected
      ? `0 0 0 3px color-mix(in srgb, ${tokens.valeAccent} 45%, transparent), ${haloShadow}${tokens.nodeShadow}`
      : `${haloShadow}${tokens.nodeShadow}`};
    color: ${tokens.textPrimary};
    font-family: Inter, -apple-system, BlinkMacSystemFont, sans-serif;
    display: flex;
    flex-direction: column;
    justify-content: space-between;
    user-select: none;
    cursor: pointer;
    transition: border-color 140ms ease, box-shadow 140ms ease;

    &:hover {
      border-color: ${tokens.valeAccent};
    }
  `;

  const invisibleHandle: React.CSSProperties = {
    width: 6,
    height: 6,
    opacity: 0,
    pointerEvents: 'none',
  };

  const linkSpeedText = [
    device.speed_mbps > 0 ? `${device.speed_mbps}M` : '',
    device.duplex ? device.duplex : '',
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <div
      className={cardClass}
      onClick={(e) => {
        e.stopPropagation();
        onSelectDevice?.(device.device_id);
      }}
      title={`Abrir métricas e diagnóstico de ${device.name}`}
    >
      <Handle type="target" id="top-t" position={Position.Top} style={invisibleHandle} />
      <Handle type="target" id="bottom-t" position={Position.Bottom} style={invisibleHandle} />
      <Handle type="target" id="left-t" position={Position.Left} style={invisibleHandle} />
      <Handle type="target" id="right-t" position={Position.Right} style={invisibleHandle} />

      <div style={{ display: 'flex', flexDirection: 'column', gap: 2, minWidth: 0 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, minWidth: 0 }}>
          {inMaintenance ? (
            <WrenchIcon size={14} color={tokens.blocked} />
          ) : status === 'down' ? (
            <XCircleIcon size={15} color={tokens.critical} />
          ) : isWarning ? (
            <AlertTriangleIcon size={15} color={tokens.warning} />
          ) : status === 'up' ? (
            <CheckCircleIcon size={15} color={accentColor} />
          ) : (
            <HelpCircleIcon size={15} color={tokens.nodata} />
          )}
          <div
            style={{
              fontSize: 13,
              fontWeight: 800,
              color: tokens.nodeHostname,
              whiteSpace: 'nowrap',
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              flex: 1,
            }}
            title={device.name}
          >
            {device.name}
          </div>
        </div>

        <div
          style={{
            fontSize: 11.5,
            fontWeight: 600,
            fontFamily: MONO_FONT,
            color: tokens.nodeIp,
            whiteSpace: 'nowrap',
            overflow: 'hidden',
            textOverflow: 'ellipsis',
          }}
        >
          {device.ip || 'sem IP'}
        </div>
      </div>

      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 5,
          paddingTop: 4,
          borderTop: `1px solid ${tokens.surfaceBorder}`,
        }}
      >
        <span
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: 4,
            fontSize: 10,
            fontWeight: 700,
            color: tokens.textSecondary,
            whiteSpace: 'nowrap',
            overflow: 'hidden',
            textOverflow: 'ellipsis',
          }}
        >
          <EdgeDeviceIcon size={11} color={tokens.textMuted} />
          <span>{device.device_type || 'Borda'}</span>
        </span>

        {isMismatch ? (
          <span
            style={{
              fontSize: 9.5,
              fontWeight: 800,
              color: tokens.critical,
              whiteSpace: 'nowrap',
            }}
          >
            100M Half · Mismatch
          </span>
        ) : isCableMoved ? (
          <span
            style={{
              fontSize: 9.5,
              fontWeight: 800,
              color: tokens.warning,
              whiteSpace: 'nowrap',
            }}
          >
            Cabo movido?
          </span>
        ) : isLegacy10m ? (
          <span
            style={{
              fontSize: 9.5,
              fontWeight: 700,
              color: tokens.textMuted,
              whiteSpace: 'nowrap',
            }}
          >
            {linkSpeedText || '10M'} · Legado
          </span>
        ) : (
          <span
            style={{
              fontSize: 10,
              fontWeight: 700,
              fontFamily: MONO_FONT,
              color: tokens.textMuted,
              whiteSpace: 'nowrap',
            }}
          >
            {linkSpeedText || 'OK'}
          </span>
        )}
      </div>
    </div>
  );
};

export const EdgeDeviceNode = memo(EdgeDeviceNodeComponent);

const edgeFlowDash = keyframes`
  from {
    stroke-dashoffset: 24;
  }
  to {
    stroke-dashoffset: 0;
  }
`;

function inferEdgeDeviceMediaType(portLabel: string, speedMbps: number): { key: string; shortLabel: string; isRf: boolean } {
  const p = (portLabel || '').trim().toLowerCase();
  if (p.includes('rf') || p.includes('wlan') || p.includes('radio')) {
    return { key: 'RF', shortLabel: 'RF', isRf: true };
  }
  if (speedMbps >= 10_000 || p.startsWith('te') || p.startsWith('tengig')) {
    return { key: 'FO_Monomodo_10Gb', shortLabel: 'FO 10G', isRf: false };
  }
  if (speedMbps >= 1_000 || p.startsWith('gi') || p.startsWith('gigabit')) {
    return { key: 'FO_Multimodo_1Gb', shortLabel: '1G', isRf: false };
  }
  return { key: 'Cabo_UTP', shortLabel: speedMbps > 0 ? `UTP ${speedMbps}M` : 'UTP', isRf: false };
}

export interface EdgeDeviceLinkData extends Record<string, unknown> {
  deviceId: string;
  svgPath: string;
  labelX: number;
  labelY: number;
  portLabel: string;
  speedMbps: number;
  status: 'up' | 'down' | 'warning' | 'nodata';
  rxBps?: number;
  txBps?: number;
  visualLayer: VisualLayer;
  trafficWarnPct: number;
  trafficCritPct: number;
  isMismatch: boolean;
  isCableMoved: boolean;
  tokens: TopologyThemeTokens;
  onSelectDevice?: (deviceId: string) => void;
}

export type EdgeDeviceFlowEdge = Edge<EdgeDeviceLinkData, 'edgeDeviceEdge'>;

function makePointerAnchorRect(clientX: number, clientY: number): DOMRect {
  return {
    x: clientX - 8,
    y: clientY - 8,
    left: clientX - 8,
    top: clientY - 8,
    right: clientX + 8,
    bottom: clientY + 8,
    width: 16,
    height: 16,
    toJSON: () => ({}),
  } as DOMRect;
}

const EdgeDeviceLinkComponent: React.FC<EdgeProps<EdgeDeviceFlowEdge>> = ({ id, data }) => {
  const { togglePin } = usePopoverActions();

  if (!data) {
    return null;
  }
  const {
    deviceId,
    svgPath,
    labelX,
    labelY,
    portLabel,
    speedMbps,
    status,
    rxBps,
    txBps,
    visualLayer,
    trafficWarnPct,
    trafficCritPct,
    isMismatch,
    isCableMoved,
    tokens,
  } = data;

  const linkPopoverId = `edge-dev-link:${deviceId}`;

  const isCrit = status === 'down' || isMismatch;
  const isWarn = !isCrit && (status === 'warning' || isCableMoved);

  let strokeColor = tokens.cableNeutral;
  let strokeWidth = isCrit || isWarn ? 2.4 : 1.9;
  let strokeDasharray: string | undefined =
    status === 'down' ? '5 4' : status === 'nodata' ? '3 4' : undefined;
  let animateFlow = false;
  let badgeText = portLabel;

  if (visualLayer === 'media') {
    const media = inferEdgeDeviceMediaType(portLabel, speedMbps);
    if (status === 'down') {
      strokeColor = tokens.critical;
      strokeDasharray = '5 4';
      strokeWidth = 2.6;
    } else {
      strokeColor = MEDIA_PALETTE[media.key] ?? tokens.cableNeutral;
      strokeWidth = 2.4;
      if (media.isRf) {
        strokeDasharray = '8 4';
      }
    }
    badgeText = portLabel ? `${portLabel} · ${media.shortLabel}` : media.shortLabel;
  } else if (visualLayer === 'traffic') {
    const maxBps =
      rxBps !== undefined || txBps !== undefined ? Math.max(rxBps ?? 0, txBps ?? 0) : undefined;
    const nominalBps = speedMbps > 0 ? speedMbps * 1_000_000 : 100_000_000;
    const utilPct = maxBps !== undefined ? Math.min(100, (maxBps / nominalBps) * 100) : undefined;

    if (status === 'down') {
      strokeColor = tokens.critical;
      strokeDasharray = '5 4';
      strokeWidth = 2.6;
      badgeText = `${portLabel} · 0 bps`;
    } else if (utilPct !== undefined && maxBps !== undefined) {
      if (utilPct >= trafficCritPct) {
        strokeColor = tokens.critical;
        strokeWidth = 2.8;
      } else if (utilPct >= trafficWarnPct) {
        strokeColor = tokens.warning;
        strokeWidth = 2.5;
      } else {
        strokeColor = tokens.ok;
        strokeWidth = 2.2;
      }
      strokeDasharray = '8 4';
      animateFlow = true;
      badgeText = `${portLabel} · ${formatEdgeBps(maxBps)}`;
    } else {
      strokeColor = tokens.nodata;
      strokeDasharray = '3 4';
      badgeText = `${portLabel} · N/D`;
    }
  } else {
    strokeColor = isCrit
      ? tokens.critical
      : isWarn
      ? tokens.warning
      : status === 'nodata'
      ? tokens.nodata
      : tokens.cableNeutral;
  }

  const pillBorder = isCrit
    ? tokens.criticalBorder
    : isWarn
    ? tokens.warningBorder
    : visualLayer === 'media' || visualLayer === 'traffic'
    ? strokeColor
    : tokens.edgeBadgeBorder;

  const pillText = isCrit
    ? tokens.critical
    : isWarn
    ? tokens.warning
    : visualLayer === 'traffic'
    ? strokeColor
    : tokens.edgeBadgeText;

  const animatedClass = animateFlow
    ? css`
        animation: ${edgeFlowDash} 1.4s linear infinite;
      `
    : undefined;

  return (
    <>
      <path
        d={svgPath}
        fill="none"
        stroke="transparent"
        strokeWidth={16}
        style={{ cursor: 'pointer' }}
        data-vale-popover-trigger={linkPopoverId}
        onClick={(e) => {
          e.stopPropagation();
          togglePin(linkPopoverId, makePointerAnchorRect(e.clientX, e.clientY));
        }}
      />
      <BaseEdge
        id={id}
        path={svgPath}
        className={animatedClass}
        style={{
          stroke: strokeColor,
          strokeWidth,
          strokeDasharray,
          pointerEvents: 'none',
        }}
      />
      <EdgeLabelRenderer>
        <div
          className="nodrag nopan"
          data-vale-popover-trigger={linkPopoverId}
          onClick={(e) => {
            e.stopPropagation();
            togglePin(linkPopoverId, e.currentTarget.getBoundingClientRect());
          }}
          style={{
            position: 'absolute',
            transform: `translate(-50%, -50%) translate(${labelX}px, ${labelY}px)`,
            pointerEvents: 'all',
            cursor: 'pointer',
            fontSize: 11.5,
            fontWeight: 700,
            fontFamily: MONO_FONT,
            padding: '2px 7px',
            borderRadius: 5,
            background: tokens.edgeBadgeBg,
            border: `1.5px solid ${pillBorder}`,
            color: pillText,
            boxShadow: tokens.edgeBadgeShadow,
            whiteSpace: 'nowrap',
          }}
        >
          {badgeText}
        </div>
      </EdgeLabelRenderer>
    </>
  );
};

export const EdgeDeviceLinkEdge = memo(EdgeDeviceLinkComponent);

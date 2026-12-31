import React, { memo, useState } from 'react';
import { BaseEdge, Edge, EdgeLabelRenderer, EdgeProps, Position } from '@xyflow/react';
import { css, keyframes } from '@emotion/css';
import { EdgeLineStyle, EdgeTelemetry, TopologyEdge, VisualLayer } from '../types';
import { MEDIA_PALETTE, TopologyThemeTokens } from '../theme/tokens';
import { resolveEdgeBadgeContent } from '../utils/edgeLabelLayout';
import { EdgeRoutingSlot } from '../utils/layoutOrganizer';
import { ObstacleRect, routeEdgeAvoidingObstacles } from '../utils/obstacleRouter';
import { PreRoutedEdge } from '../utils/trackRouter';
import { AlertTriangleIcon, LockIcon, SignalIcon, XCircleIcon } from './icons/TopologyIcons';
import { usePopoverActions } from './PopoverContext';

export interface TopologyEdgeData extends Record<string, unknown> {
  topologyEdge: TopologyEdge;
  telemetry?: EdgeTelemetry;
  tokens: TopologyThemeTokens;
  visualLayer: VisualLayer;
  lineStyle: EdgeLineStyle;
  showPortLabels: boolean;
  preRouted?: PreRoutedEdge;
  routingSlot?: EdgeRoutingSlot;
  obstacles: ObstacleRect[];
  trafficWarnPct: number;
  trafficCritPct: number;
  isDimmed: boolean;
  isHighlighted: boolean;
  isSelectedEdge?: boolean;
  onSelectEdge?: (edgeId: string, keepSelected?: boolean) => void;
  isolatedRelation?: 'upstream' | 'downstream';
}

export type TopologyFlowEdge = Edge<TopologyEdgeData, 'topologyEdge'>;

const flowDash = keyframes`
  from {
    stroke-dashoffset: 24;
  }
  to {
    stroke-dashoffset: 0;
  }
`;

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
  const { togglePin } = usePopoverActions();

  const isHorizontalHandles =
    (sourcePosition === Position.Left || sourcePosition === Position.Right) &&
    (targetPosition === Position.Left || targetPosition === Position.Right);

  const pre = data?.preRouted;
  const isAtPreRoutedPosition =
    pre !== undefined &&
    Math.hypot(sourceX - pre.expectedSourceX, sourceY - pre.expectedSourceY) < 10 &&
    Math.hypot(targetX - pre.expectedTargetX, targetY - pre.expectedTargetY) < 10;

  let edgePath: string;
  let labelX: number;
  let labelY: number;

  if (isAtPreRoutedPosition && pre) {
    edgePath = pre.path;
    labelX = pre.labelX;
    labelY = pre.labelY;
  } else {
    const fallbackRouted = routeEdgeAvoidingObstacles({
      lineStyle: data?.lineStyle ?? 'smoothstep',
      sourceX,
      sourceY,
      targetX,
      targetY,
      isHorizontalHandles,
      slot: data?.routingSlot,
      obstacles: data?.obstacles ?? [],
    });
    edgePath = fallbackRouted.path;
    labelX = fallbackRouted.labelX;
    labelY = fallbackRouted.labelY;
  }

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
    isSelectedEdge = false,
    onSelectEdge,
    isolatedRelation,
  } = data;

  const status = telemetry?.status ?? (topologyEdge.is_blocked ? 'blocked' : 'nodata');
  const isBlockedRep = status === 'blocked' || topologyEdge.is_blocked;
  const isAlarming = !isBlockedRep && (status === 'down' || status === 'warning');
  const effectiveDimmed = isDimmed && !isAlarming;
  const edgePopoverId = `edge:${topologyEdge.edge_id}`;

  const neutralCableColor = tokens.cableNeutral;

  let strokeColor = neutralCableColor;
  let strokeDasharray: string | undefined;
  let strokeWidth = isHighlighted ? 3.2 : 2.4;
  let edgeOpacity = status === 'nodata' ? 0.55 : 0.96;
  let animateFlow = false;

  if (visualLayer === 'operation') {
    if (isBlockedRep) {
      strokeColor = tokens.blocked;
      strokeDasharray = '7 5';
      strokeWidth = 2.5;
      edgeOpacity = 0.96;
    } else if (status === 'down') {
      strokeColor = tokens.critical;
      strokeDasharray = '6 4';
      strokeWidth = 3.3;
      edgeOpacity = 1;
    } else if (status === 'warning') {
      strokeColor = tokens.warning;
      strokeWidth = 2.9;
      edgeOpacity = 0.98;
    } else if (status === 'nodata') {
      strokeColor = tokens.nodata;
      strokeDasharray = '3 4';
      edgeOpacity = 0.5;
    } else if (isHighlighted && telemetry?.hasL1Error) {
      strokeColor = telemetry.isHalfDuplex ? tokens.critical : tokens.warning;
      strokeWidth = 3.2;
      edgeOpacity = 1;
    } else {
      strokeColor = isHighlighted ? tokens.accent : neutralCableColor;
    }
    if ((topologyEdge.is_rf || topologyEdge.media_type === 'RF') && !strokeDasharray) {
      strokeDasharray = '8 4';
    }
  } else if (visualLayer === 'media') {
    if (status === 'down') {
      strokeColor = tokens.critical;
      strokeDasharray = '6 4';
      strokeWidth = 3.3;
    } else if (isBlockedRep) {
      strokeColor = tokens.blocked;
      strokeDasharray = '7 5';
      strokeWidth = 2.5;
    } else {
      strokeColor = MEDIA_PALETTE[topologyEdge.media_type] ?? neutralCableColor;
      strokeWidth = isHighlighted ? 3.3 : 2.5;
    }
    edgeOpacity = 0.96;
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
      strokeWidth = 3.2;
    } else if (util !== undefined) {
      if (util >= trafficCritPct) {
        strokeColor = tokens.critical;
        strokeWidth = 3.3;
      } else if (util >= trafficWarnPct) {
        strokeColor = tokens.warning;
        strokeWidth = 2.9;
      } else {
        strokeColor = tokens.ok;
        strokeWidth = 2.5;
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
      strokeWidth = 3.3;
      edgeOpacity = 1;
    } else {
      strokeColor = neutralCableColor;
      strokeWidth = 1.6;
      edgeOpacity = 0.25;
    }
  }

  if (effectiveDimmed) {
    edgeOpacity = 0.11;
  } else if (isDimmed && isAlarming) {
    edgeOpacity = 0.9;
  } else if (isolatedRelation === 'downstream' && !isAlarming && !isBlockedRep) {
    strokeWidth = Math.max(1.7, strokeWidth - 0.5);
    edgeOpacity = Math.min(edgeOpacity, 0.78);
  }

  const animatedClass = animateFlow
    ? css`
        animation: ${flowDash} 1.4s linear infinite;
      `
    : undefined;

  const badge = resolveEdgeBadgeContent({
    topologyEdge,
    telemetry,
    visualLayer,
    showPortLabels,
  });

  const centerBadgeText = badge.text;
  let centerBadgeIcon: React.ReactNode = null;
  if (badge.iconKind === 'lock') {
    centerBadgeIcon = <LockIcon size={14} />;
  } else if (badge.iconKind === 'down') {
    centerBadgeIcon = <XCircleIcon size={14} />;
  } else if (badge.iconKind === 'rf') {
    centerBadgeIcon = <SignalIcon size={14} />;
  } else if (badge.iconKind === 'warn') {
    centerBadgeIcon = <AlertTriangleIcon size={14} />;
  }

  const pillBorderColor = isSelectedEdge
    ? tokens.accent
    : isBlockedRep
    ? tokens.blockedBorder
    : status === 'down'
    ? tokens.criticalBorder
    : status === 'warning'
    ? tokens.warningBorder
    : visualLayer === 'operation' || topologyEdge.is_rf || topologyEdge.media_type === 'RF'
    ? tokens.edgeBadgeBorder
    : `color-mix(in srgb, ${strokeColor} 84%, transparent)`;

  const pillTextColor = isBlockedRep
    ? tokens.blocked
    : status === 'down'
    ? tokens.critical
    : status === 'warning'
    ? tokens.warning
    : tokens.edgeBadgeText;

  const pillBgColor = tokens.edgeBadgeBg;

  const pillClass = css`
    position: absolute;
    transform: translate(-50%, -50%) translate(${labelX}px, ${labelY}px);
    pointer-events: all;
    z-index: ${hovered ? 45 : isAlarming ? 22 : 15};
    display: inline-flex;
    align-items: center;
    gap: 5px;
    font-size: 18.5px;
    line-height: 1.15;
    letter-spacing: -0.03em;
    font-weight: 700;
    font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
    font-variant-numeric: tabular-nums;
    padding: 4px 9px;
    border-radius: 5px;
    box-sizing: border-box;
    background: ${pillBgColor};
    border: 1.5px ${isBlockedRep ? 'dashed' : 'solid'} ${pillBorderColor};
    color: ${pillTextColor};
    white-space: nowrap;
    box-shadow: ${tokens.edgeBadgeShadow};
    opacity: ${effectiveDimmed ? 0.12 : 1};
    filter: ${effectiveDimmed ? 'blur(1.2px)' : 'none'};
    transition: opacity 200ms ease, filter 200ms ease, border-color 140ms ease;
    cursor: pointer;

    &:hover {
      border-color: ${tokens.accent};
    }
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
          style={{ pointerEvents: 'none', opacity: 0.9 }}
        />
      )}

      <path
        d={edgePath}
        fill="none"
        stroke="transparent"
        strokeWidth={18}
        style={{ cursor: 'pointer' }}
        onMouseEnter={() => setHovered(true)}
        onMouseLeave={() => setHovered(false)}
        onClick={(e) => {
          e.stopPropagation();
          if (onSelectEdge) {
            onSelectEdge(topologyEdge.edge_id, false);
          } else {
            togglePin(edgePopoverId, makePointerAnchorRect(e.clientX, e.clientY));
          }
        }}
      />

      <BaseEdge
        id={id}
        path={edgePath}
        className={animatedClass}
        style={{
          stroke: isSelectedEdge && !isAlarming && !isBlockedRep ? tokens.accent : strokeColor,
          strokeWidth: isSelectedEdge ? strokeWidth + 1.4 : hovered ? strokeWidth + 1.2 : strokeWidth,
          strokeDasharray,
          opacity: isSelectedEdge ? 1 : edgeOpacity,
          filter: effectiveDimmed ? 'blur(1.2px)' : undefined,
          transition: 'opacity 200ms ease, stroke 150ms ease',
        }}
      />

      {centerBadgeText && (
        <EdgeLabelRenderer>
          <div
            className={`nodrag nopan ${pillClass}`}
            data-vale-popover-trigger={edgePopoverId}
            onMouseEnter={() => setHovered(true)}
            onMouseLeave={() => setHovered(false)}
            onClick={(e) => {
              e.stopPropagation();
              onSelectEdge?.(topologyEdge.edge_id, true);
              togglePin(edgePopoverId, e.currentTarget.getBoundingClientRect());
            }}
          >
            {centerBadgeIcon}
            <span>{centerBadgeText}</span>
          </div>
        </EdgeLabelRenderer>
      )}
    </>
  );
};

export const TopologyEdgeLine = memo(TopologyEdgeComponent);

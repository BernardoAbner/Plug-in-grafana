import React, { memo } from 'react';
import { Node, NodeProps, useStore } from '@xyflow/react';
import { css } from '@emotion/css';
import { TopologyThemeTokens } from '../theme/tokens';

const zoomSelector = (s: { transform: [number, number, number] }) => s.transform[2];

export interface RingGroupNodeData extends Record<string, unknown> {
  ringId: string;
  nodeCount: number;
  width: number;
  height: number;
  isOpenRing: boolean;
  hasDownNode: boolean;
  isDimmed: boolean;
  tokens: TopologyThemeTokens;
}

export type RingGroupFlowNode = Node<RingGroupNodeData, 'ringGroup'>;

const RingGroupNodeComponent: React.FC<NodeProps<RingGroupFlowNode>> = ({ data }) => {
  const zoom = useStore(zoomSelector);
  const { ringId, nodeCount, width, height, isOpenRing, hasDownNode, isDimmed, tokens } = data;
  const titleFontSize = zoom < 0.85 ? Math.min(20, Math.max(12, +(11.5 * (0.85 / Math.max(zoom, 0.4))).toFixed(1))) : 11.5;

  const accentColor = hasDownNode
    ? tokens.critical
    : isOpenRing
    ? tokens.warning
    : tokens.mode === 'dark'
    ? 'rgba(255, 255, 255, 0.24)'
    : 'rgba(15, 23, 42, 0.22)';

  const containerClass = css`
    width: ${width}px;
    height: ${height}px;
    border-radius: 16px;
    border: 1.5px dashed
      ${hasDownNode || isOpenRing
        ? `color-mix(in srgb, ${accentColor} 58%, transparent)`
        : accentColor};
    background: ${hasDownNode
      ? `color-mix(in srgb, ${tokens.critical} 4%, transparent)`
      : isOpenRing
      ? `color-mix(in srgb, ${tokens.warning} 4%, transparent)`
      : tokens.mode === 'dark'
      ? 'rgba(255, 255, 255, 0.016)'
      : 'rgba(15, 23, 42, 0.022)'};
    pointer-events: none;
    position: relative;
    opacity: ${isDimmed ? 0.14 : 1};
    filter: ${isDimmed ? 'blur(1.5px)' : 'none'};
    transition: opacity 200ms ease, filter 200ms ease, border-color 200ms ease;
  `;

  const badgeClass = css`
    position: absolute;
    top: -${Math.round(titleFontSize * 0.85)}px;
    left: 14px;
    display: inline-flex;
    align-items: center;
    gap: 6px;
    padding: 2px 11px;
    border-radius: 999px;
    font-size: ${titleFontSize}px;
    font-weight: 800;
    letter-spacing: 0.05em;
    text-transform: uppercase;
    background: ${tokens.canvasBg};
    border: 1px solid
      ${hasDownNode || isOpenRing
        ? `color-mix(in srgb, ${accentColor} 55%, transparent)`
        : tokens.surfaceBorderStrong};
    color: ${hasDownNode ? tokens.critical : isOpenRing ? tokens.warning : tokens.textSecondary};
    white-space: nowrap;
  `;

  return (
    <div className={containerClass}>
      <div className={badgeClass}>
        <span>{ringId}</span>
        <span style={{ opacity: 0.65, fontWeight: 600 }}>· {nodeCount}</span>
        {isOpenRing && <span>· 🔓 ANEL ABERTO</span>}
      </div>
    </div>
  );
};

export const RingGroupNode = memo(RingGroupNodeComponent);

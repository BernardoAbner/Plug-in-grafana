import React, { memo } from 'react';
import { Node, NodeProps, useStore } from '@xyflow/react';
import { css } from '@emotion/css';
import { TopologyThemeTokens } from '../theme/tokens';
import { UnlockIcon } from './icons/TopologyIcons';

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

  // Limita a largura máxima da pílula no espaço do canvas para NUNCA invadir a metade direita
  // do primeiro card (por onde entram os cabos verticais) nem o corredor entre switches DIST, mesmo em zoom out!
  const isDistHeader = ringId.toUpperCase().includes('DISTRIBUI');
  const maxPillWidth = isDistHeader ? 236 : isOpenRing ? 222 : 184;
  const totalChars = ringId.length + String(nodeCount).length + 3 + (isOpenRing ? 14 : 0);
  const maxSafeFontForPill = Math.max(12.5, Math.min(22, +((maxPillWidth - 24) / (totalChars * 0.67)).toFixed(1)));
  const desiredZoomFont =
    zoom < 0.85 ? Math.min(22, Math.max(14.5, +(14.5 * (0.85 / Math.max(zoom, 0.36))).toFixed(1))) : 14.5;
  const titleFontSize = Math.min(desiredZoomFont, maxSafeFontForPill);

  const isAlarmingRing = hasDownNode || isOpenRing;
  const effectiveDimmed = isDimmed && !isAlarmingRing;

  // Moldura cinza sólida claramente visível nos anéis saudáveis;
  // alerta apenas na borda (+ micro-halo sutil no Light), sempre sem pintar o interior do bloco.
  const borderColor = isAlarmingRing ? tokens.criticalBorder : tokens.ringBorder;
  const titleTextColor = isAlarmingRing ? tokens.critical : tokens.ringTitle;

  const containerClass = css`
    width: ${width}px;
    height: ${height}px;
    border-radius: 10px;
    border: ${isAlarmingRing ? '2px solid' : '1.5px solid'} ${borderColor};
    box-shadow: ${isAlarmingRing && tokens.criticalHalo !== 'none' ? tokens.criticalHalo : 'none'};
    background: ${tokens.ringBg};
    pointer-events: none;
    position: relative;
    opacity: ${effectiveDimmed ? 0.14 : isDimmed && isAlarmingRing ? 0.9 : 1};
    filter: ${effectiveDimmed ? 'blur(1.5px)' : 'none'};
    transition: opacity 200ms ease, filter 200ms ease, border-color 200ms ease;
  `;

  const badgeClass = css`
    position: absolute;
    top: -${Math.round(titleFontSize * 0.85)}px;
    left: 10px;
    max-width: ${maxPillWidth}px;
    box-sizing: border-box;
    overflow: hidden;
    text-overflow: ellipsis;
    display: inline-flex;
    align-items: center;
    gap: 5px;
    padding: 2px 10px;
    border-radius: 999px;
    font-size: ${titleFontSize}px;
    font-weight: 700;
    letter-spacing: 0.04em;
    text-transform: uppercase;
    background: ${tokens.ringTitleBg};
    border: 1.5px solid ${borderColor};
    color: ${titleTextColor};
    white-space: nowrap;
  `;

  return (
    <div className={containerClass}>
      <div className={badgeClass}>
        <span>{ringId}</span>
        <span style={{ opacity: 0.72, fontWeight: 600 }}>· {nodeCount}</span>
        {isOpenRing && (
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
            <span>·</span>
            <UnlockIcon size={Math.max(12, Math.round(titleFontSize))} />
            <span>ANEL ABERTO</span>
          </span>
        )}
      </div>
    </div>
  );
};

export const RingGroupNode = memo(RingGroupNodeComponent);

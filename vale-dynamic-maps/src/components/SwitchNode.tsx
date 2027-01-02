import React, { memo } from 'react';
import { Handle, Node, NodeProps, Position } from '@xyflow/react';
import { css } from '@emotion/css';
import { OperationalStatus, SwitchTelemetry, TopologyNode, VisualLayer } from '../types';
import { TopologyThemeTokens } from '../theme/tokens';
import { usePopoverActions } from './PopoverContext';
import {
  AccessSwitchIcon,
  AlertTriangleIcon,
  ArrowDownRightIcon,
  CoreSwitchIcon,
  DistSwitchIcon,
  ExternalLinkIcon,
  HelpCircleIcon,
  LockIcon,
  PlugIcon,
  RadioTowerIcon,
  RootCauseIcon,
  WrenchIcon,
  XCircleIcon,
} from './icons/TopologyIcons';

/**
 * Dimensões estritamente fixas calibradas no teto de legibilidade panorâmica
 * sem sacrificar a organização estrutural nem induzir zoom-out excessivo (nunca inflam em alerta).
 */
export const NODE_WIDTH = 264;
export const NODE_HEIGHT = 162;

export interface SwitchNodeData extends Record<string, unknown> {
  topologyNode: TopologyNode;
  telemetry?: SwitchTelemetry;
  edgeDeviceCount: number;
  edgeDeviceDownCount: number;
  edgeDeviceWarnCount?: number;
  incidentCount: number;
  repAltPorts: string[];
  tokens: TopologyThemeTokens;
  visualLayer: VisualLayer;
  isProbableCause: boolean;
  impactedCount: number;
  isImpacted: boolean;
  hasL1Issue: boolean;
  isFocused: boolean;
  isSpurInRing?: boolean;
  isIsolatedTarget?: boolean;
  isolatedRole?: 'target' | 'upstream' | 'downstream';
  isDimmed: boolean;
  onDrillToSala?: (targetSala: string) => void;
  onOpenSideDrawer?: (nodeId: string) => void;
  onClickIncidentBadge?: (nodeId: string, rect: DOMRect) => void;
  onClickEdgeDevicesBadge?: (nodeId: string, rect: DOMRect) => void;
}

export type SwitchFlowNode = Node<SwitchNodeData, 'switchNode'>;

function renderEquipmentIcon(role: string, color: string): React.ReactNode {
  switch (role) {
    case 'core':
      return <CoreSwitchIcon size={40} color={color} />;
    case 'distribution':
      return <DistSwitchIcon size={38} color={color} />;
    case 'radio':
      return <RadioTowerIcon size={38} color={color} />;
    default:
      return <AccessSwitchIcon size={38} color={color} />;
  }
}

const SwitchNodeComponent: React.FC<NodeProps<SwitchFlowNode>> = ({ data, selected }) => {
  const {
    topologyNode,
    telemetry,
    edgeDeviceCount,
    edgeDeviceDownCount,
    edgeDeviceWarnCount = 0,
    incidentCount,
    repAltPorts,
    tokens,
    visualLayer,
    isProbableCause,
    isImpacted,
    hasL1Issue,
    isFocused,
    isSpurInRing = false,
    isIsolatedTarget,
    isolatedRole,
    isDimmed,
    onDrillToSala,
    onOpenSideDrawer,
    onClickIncidentBadge,
    onClickEdgeDevicesBadge,
  } = data;

  const { togglePin } = usePopoverActions();

  const status: OperationalStatus = telemetry?.status ?? 'nodata';
  const inMaintenance = Boolean(telemetry?.inMaintenance || topologyNode.in_maintenance);
  const isAcknowledged = Boolean(telemetry?.acknowledged || topologyNode.acknowledged);
  const isL1Alert = visualLayer === 'l1' && hasL1Issue;
  const isCritical = !inMaintenance && (isProbableCause || status === 'down');
  const isWarning = !inMaintenance && !isCritical && (status === 'warning' || isL1Alert || isImpacted);
  const isAlarming = isCritical || isWarning;
  const isNoData = status === 'nodata';
  const isRepAlt = repAltPorts.length > 0;

  const effectiveIncidentCount = incidentCount > 0 ? incidentCount : isAlarming ? 1 : 0;

  // Alarm Break-Through: o Modo Foco nunca borra nem apaga alarmes ativos
  const effectiveDimmed = isDimmed && !isAlarming;
  const l1Muted = visualLayer === 'l1' && !hasL1Issue && !isFocused && !isAlarming;
  const cardOpacity = effectiveDimmed ? 0.16 : isDimmed && isAlarming ? 0.92 : l1Muted ? 0.34 : 1;

  // Regra de cor: fundo SEMPRE neutro; destaque exclusivamente na borda (+ micro-halo no Light) e ícones SVG
  let borderStyle = `1.5px solid ${tokens.nodeBorder}`;
  let iconColor = tokens.nodeIcon;
  let alertHaloShadow = '';

  if (inMaintenance) {
    borderStyle = `2px dashed ${tokens.blockedBorder}`;
    iconColor = tokens.blocked;
  } else if (isCritical) {
    borderStyle = `2px solid ${tokens.criticalBorder}`;
    iconColor = tokens.critical;
    if (tokens.criticalHalo !== 'none') {
      alertHaloShadow = `${tokens.criticalHalo}, `;
    }
  } else if (isWarning) {
    borderStyle = `2px solid ${tokens.warningBorder}`;
    iconColor = tokens.warning;
    if (tokens.warningHalo !== 'none') {
      alertHaloShadow = `${tokens.warningHalo}, `;
    }
  } else if (isNoData) {
    borderStyle = `1.5px dashed ${tokens.nodata}`;
    iconColor = tokens.nodata;
  } else if (isRepAlt) {
    borderStyle = `2px dashed ${tokens.blockedBorder}`;
    iconColor = tokens.blocked;
  } else if (topologyNode.role === 'core' || topologyNode.role === 'distribution') {
    iconColor = tokens.nodeIconCore;
  }

  const cardClass = css`
    width: ${NODE_WIDTH}px;
    height: ${NODE_HEIGHT}px;
    box-sizing: border-box;
    overflow: hidden;
    border-radius: 10px;
    padding: 10px 12px 8px;
    background: ${tokens.surfaceElevated};
    border: ${borderStyle};
    box-shadow: ${isIsolatedTarget
      ? `0 0 0 3px color-mix(in srgb, ${tokens.valeAccent} 42%, transparent), ${alertHaloShadow}${tokens.nodeShadow}`
      : isFocused || selected
      ? `0 0 0 2px color-mix(in srgb, ${tokens.valeAccent} 48%, transparent), ${tokens.nodeShadow}`
      : `${alertHaloShadow}${tokens.nodeShadow}`};
    color: ${tokens.textPrimary};
    font-family: Inter, -apple-system, BlinkMacSystemFont, sans-serif;
    display: flex;
    flex-direction: column;
    justify-content: space-between;
    opacity: ${cardOpacity};
    filter: ${effectiveDimmed ? 'blur(1.2px)' : 'none'};
    transition: opacity 180ms ease, filter 180ms ease, border-color 150ms ease, box-shadow 150ms ease;
    cursor: pointer;
    user-select: none;
    position: relative;

    &:hover {
      border-color: ${tokens.accent};
    }
  `;

  // Bloco superior em 2 linhas dedicadas:
  //  Linha 1: Ícone técnico no canto esquerdo + Hostname extragrande (29px)
  //  Linha 2: IP ocupando 100% da largura interna (240px) em 23px bold monoespaçado (zero competição com o ícone!)
  const upperBandClass = css`
    display: flex;
    flex-direction: column;
    justify-content: flex-start;
    gap: 6px;
    flex: 1;
    min-height: 0;
    width: 100%;
  `;

  const topTitleRowClass = css`
    display: flex;
    align-items: center;
    gap: 9px;
    width: 100%;
    min-width: 0;
  `;

  const hostnameClass = css`
    font-size: 29px;
    font-weight: 800;
    line-height: 1.08;
    letter-spacing: -0.03em;
    color: ${tokens.nodeHostname};
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    flex: 1;
    min-width: 0;
  `;

  const ipClass = css`
    font-size: 23px;
    font-weight: 700;
    line-height: 1.12;
    letter-spacing: -0.025em;
    font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
    font-variant-numeric: tabular-nums;
    color: ${tokens.nodeIp};
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    width: 100%;
  `;

  // Barra inferior fixa (50px) com alvos clicáveis amplos e legíveis em visão panorâmica
  const lowerBandClass = css`
    height: 50px;
    flex-shrink: 0;
    width: 100%;
    padding-top: 7px;
    border-top: 1px solid ${tokens.surfaceBorder};
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 6px;
  `;

  const leftBadgesClass = css`
    display: inline-flex;
    align-items: center;
    gap: 5px;
    min-width: 0;
    overflow: hidden;
  `;

  const contextPillClass = (color: string, borderColor?: string) => css`
    display: inline-flex;
    align-items: center;
    gap: 5px;
    height: 34px;
    padding: 0 10px;
    border-radius: 6px;
    font-size: 15.5px;
    font-weight: 800;
    letter-spacing: 0.02em;
    color: ${color};
    background: transparent;
    border: 1.5px solid ${borderColor ?? tokens.nodeBorder};
    white-space: nowrap;
    line-height: 1;
  `;

  const drillPillBtnClass = css`
    display: inline-flex;
    align-items: center;
    gap: 5px;
    height: 34px;
    padding: 0 10px;
    border-radius: 6px;
    font-size: 15px;
    font-weight: 800;
    color: ${tokens.accent};
    background: transparent;
    border: 1.5px solid color-mix(in srgb, ${tokens.accent} 75%, transparent);
    cursor: pointer;
    white-space: nowrap;
    line-height: 1;
    transition: background 120ms ease, border-color 120ms ease;

    &:hover {
      background: color-mix(in srgb, ${tokens.accent} 14%, transparent);
      border-color: ${tokens.accent};
    }
  `;

  const rightActionsClass = css`
    display: inline-flex;
    align-items: center;
    gap: 6px;
    flex-shrink: 0;
  `;

  const clickableActionBtnClass = (accentColor: string, isAlertStyle: boolean) => css`
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 5px;
    min-height: 36px;
    padding: 3px 11px;
    border-radius: 6px;
    font-size: 20px;
    font-weight: 800;
    font-variant-numeric: tabular-nums;
    line-height: 1;
    color: ${isAlertStyle ? accentColor : tokens.textPrimary};
    background: ${tokens.nodeActionPillBg};
    border: 1.5px solid ${isAlertStyle ? accentColor : tokens.nodeActionPillBorder};
    cursor: pointer;
    transition: background 120ms ease, border-color 120ms ease, color 120ms ease;

    &:hover {
      background: color-mix(in srgb, ${accentColor} 16%, transparent);
      border-color: ${accentColor};
      color: ${isAlertStyle ? accentColor : tokens.textPrimary};
    }
  `;

  const invisibleHandle: React.CSSProperties = {
    width: 6,
    height: 6,
    opacity: 0,
    pointerEvents: 'none',
  };

  let leftContextBadge: React.ReactNode = null;
  if (inMaintenance) {
    leftContextBadge = (
      <span
        className={contextPillClass(tokens.blocked, tokens.blockedBorder)}
        title="Equipamento em Manutenção Programada (OM)"
      >
        <WrenchIcon size={15} />
        OM
      </span>
    );
  } else if (isProbableCause) {
    leftContextBadge = (
      <span className={contextPillClass(tokens.critical, tokens.critical)}>
        <RootCauseIcon size={16} />
        {isAcknowledged ? 'RAIZ·ACK' : 'RAIZ'}
      </span>
    );
  } else if (isImpacted) {
    leftContextBadge = (
      <span className={contextPillClass(tokens.warning, tokens.warning)}>
        <ArrowDownRightIcon size={16} />
        IMP
      </span>
    );
  } else if (isAlarming && isAcknowledged) {
    leftContextBadge = (
      <span
        className={contextPillClass(tokens.textSecondary, tokens.surfaceBorderStrong)}
        title="Alerta reconhecido pelo turno (Ack)"
      >
        ACK
      </span>
    );
  } else if (isNoData) {
    leftContextBadge = (
      <span className={contextPillClass(tokens.nodata, tokens.nodata)}>
        <HelpCircleIcon size={16} />
        N/D
      </span>
    );
  } else if (isRepAlt) {
    leftContextBadge = (
      <span className={contextPillClass(tokens.blocked, tokens.blocked)}>
        <LockIcon size={16} />
        REP
      </span>
    );
  } else if (topologyNode.drill_target_sala && onDrillToSala) {
    leftContextBadge = (
      <button
        type="button"
        className={drillPillBtnClass}
        onClick={(e) => {
          e.stopPropagation();
          onDrillToSala(topologyNode.drill_target_sala);
        }}
        title={`Abrir topologia ${topologyNode.drill_target_sala.toUpperCase()}`}
      >
        <span>{topologyNode.drill_target_sala.toUpperCase()}</span>
        <ExternalLinkIcon size={16} />
      </button>
    );
  } else if (isolatedRole === 'target') {
    leftContextBadge = (
      <span className={contextPillClass(tokens.valeAccent, tokens.valeAccent)}>ALVO</span>
    );
  } else if (isolatedRole === 'downstream') {
    leftContextBadge = <span className={contextPillClass(tokens.textMuted)}>DEP</span>;
  } else if (topologyNode.role === 'core') {
    leftContextBadge = <span className={contextPillClass(tokens.textSecondary)}>CORE</span>;
  } else if (topologyNode.role === 'distribution') {
    leftContextBadge = <span className={contextPillClass(tokens.textSecondary)}>DIST</span>;
  } else if (topologyNode.role === 'radio') {
    leftContextBadge = <span className={contextPillClass(tokens.textSecondary)}>RF</span>;
  } else if (isSpurInRing) {
    leftContextBadge = (
      <span
        className={contextPillClass(tokens.warning, `color-mix(in srgb, ${tokens.warningBorder} 65%, transparent)`)}
        title="Switch em ramificação/cauda fora do ciclo — sem redundância de anel"
      >
        RAMAL
      </span>
    );
  }

  const incidentAccent = isCritical ? tokens.critical : tokens.warning;
  const hasEdgeAlert = edgeDeviceDownCount > 0 || edgeDeviceWarnCount > 0;
  const edgeAccent =
    edgeDeviceDownCount > 0 ? tokens.critical : edgeDeviceWarnCount > 0 ? tokens.warning : tokens.accent;
  const nodePopoverId = `node:${topologyNode.node_id}`;
  const incidentsPopoverId = `node-incidents:${topologyNode.node_id}`;
  const devicesPopoverId = `node-devices:${topologyNode.node_id}`;

  const equipmentIconBtnClass = css`
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: ${tokens.mode === 'light' ? '44px' : '42px'};
    height: ${tokens.mode === 'light' ? '44px' : '42px'};
    border-radius: 7px;
    background: ${tokens.mode === 'light' ? '#F1F5F9' : 'transparent'};
    border: 1px solid ${tokens.mode === 'light' ? '#E2E8F0' : 'transparent'};
    padding: 0;
    flex-shrink: 0;
    cursor: pointer;
    transition: background 120ms ease, border-color 120ms ease, transform 120ms ease;

    &:hover {
      background: color-mix(in srgb, ${tokens.valeAccent} 14%, ${tokens.mode === 'light' ? '#F1F5F9' : 'transparent'});
      border-color: color-mix(in srgb, ${tokens.valeAccent} 60%, transparent);
    }
  `;

  return (
    <div className={cardClass}>
      <Handle type="target" id="top-t" position={Position.Top} style={invisibleHandle} />
      <Handle type="source" id="top-s" position={Position.Top} style={invisibleHandle} />
      <Handle type="target" id="bottom-t" position={Position.Bottom} style={invisibleHandle} />
      <Handle type="source" id="bottom-s" position={Position.Bottom} style={invisibleHandle} />
      <Handle type="target" id="left-t" position={Position.Left} style={invisibleHandle} />
      <Handle type="source" id="left-s" position={Position.Left} style={invisibleHandle} />
      <Handle type="target" id="right-t" position={Position.Right} style={invisibleHandle} />
      <Handle type="source" id="right-s" position={Position.Right} style={invisibleHandle} />

      <div className={upperBandClass}>
        <div className={topTitleRowClass}>
          <button
            type="button"
            className={`nodrag nopan ${equipmentIconBtnClass}`}
            data-vale-popover-trigger={nodePopoverId}
            title={`Ver detalhes de ${topologyNode.label || topologyNode.hostname}`}
            aria-label={`Ver detalhes de ${topologyNode.label || topologyNode.hostname}`}
            onClick={(e) => {
              e.stopPropagation();
              if (onOpenSideDrawer) {
                onOpenSideDrawer(topologyNode.node_id);
              } else {
                togglePin(nodePopoverId, e.currentTarget.getBoundingClientRect());
              }
            }}
          >
            {renderEquipmentIcon(topologyNode.role, iconColor)}
          </button>
          <div className={hostnameClass}>{topologyNode.label || topologyNode.hostname}</div>
        </div>
        <div className={ipClass}>{topologyNode.ip || '—'}</div>
      </div>

      <div className={lowerBandClass}>
        <div className={leftBadgesClass}>{leftContextBadge}</div>

        <div className={rightActionsClass}>
          {effectiveIncidentCount > 0 && (
            <button
              type="button"
              className={clickableActionBtnClass(incidentAccent, true)}
              data-vale-popover-trigger={incidentsPopoverId}
              onClick={(e) => {
                e.stopPropagation();
                const rect = e.currentTarget.getBoundingClientRect();
                togglePin(incidentsPopoverId, rect);
                onClickIncidentBadge?.(topologyNode.node_id, rect);
              }}
              aria-label={`Ver ${effectiveIncidentCount} incidente(s)`}
            >
              {isCritical ? <XCircleIcon size={20} /> : <AlertTriangleIcon size={20} />}
              <span>{effectiveIncidentCount}</span>
            </button>
          )}

          {edgeDeviceCount > 0 && (
            <button
              type="button"
              className={clickableActionBtnClass(edgeAccent, hasEdgeAlert)}
              data-vale-popover-trigger={devicesPopoverId}
              onClick={(e) => {
                e.stopPropagation();
                const rect = e.currentTarget.getBoundingClientRect();
                togglePin(devicesPopoverId, rect);
                onClickEdgeDevicesBadge?.(topologyNode.node_id, rect);
              }}
              aria-label={`Ver ${edgeDeviceCount} dispositivos de borda`}
            >
              <PlugIcon size={20} />
              <span>{edgeDeviceCount}</span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
};

export const SwitchNode = memo(SwitchNodeComponent);

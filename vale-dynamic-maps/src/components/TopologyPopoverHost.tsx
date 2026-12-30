import React, { useEffect, useRef } from 'react';
import { useStore } from '@xyflow/react';
import { css } from '@emotion/css';
import {
  EdgeDevice,
  EdgeDeviceTelemetry,
  EdgeTelemetry,
  SwitchTelemetry,
  TopologyEdge,
  TopologyNode,
} from '../types';
import { TopologyThemeTokens } from '../theme/tokens';
import { formatEdgeBps } from '../utils/edgeLabelLayout';
import { GraphAnalysisResult, TopologyIncident } from '../utils/graphIntelligence';
import { FloatingPopover } from './FloatingPopover';
import { IncidentsPopover } from './IncidentsPopover';
import { usePopoverActions, usePopoverState } from './PopoverContext';
import {
  AccessSwitchIcon,
  AlertTriangleIcon,
  ArrowDownRightIcon,
  BranchIcon,
  CheckCircleIcon,
  CoreSwitchIcon,
  DistSwitchIcon,
  EdgeDeviceIcon,
  ExternalLinkIcon,
  HelpCircleIcon,
  LockIcon,
  PlugIcon,
  RadioTowerIcon,
  RootCauseIcon,
  RouteIcon,
  SignalIcon,
  XCircleIcon,
} from './icons/TopologyIcons';

interface TopologyPopoverHostProps {
  canvasContainerRef?: React.RefObject<HTMLDivElement | null>;
  nodes: TopologyNode[];
  edges: TopologyEdge[];
  edgeDevices: EdgeDevice[];
  byNodeId: Record<string, SwitchTelemetry>;
  byEdgeId: Record<string, EdgeTelemetry>;
  byDeviceId: Record<string, EdgeDeviceTelemetry>;
  graphAnalysis: GraphAnalysisResult;
  tokens: TopologyThemeTokens;
  onSelectIncident: (incident: TopologyIncident) => void;
  onFocusNode: (nodeId: string) => void;
  onIsolatePath?: (nodeId: string) => void;
  canIsolateNode?: (nodeId: string) => boolean;
  onDrillToSala: (targetSala: string) => void;
}

const MONO_FONT = 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';

function formatMediaLabel(mediaType: string): string {
  switch (mediaType) {
    case 'FO_Multimodo_1Gb':
      return 'FO Multimodo 1Gb';
    case 'FO_Multimodo_100Mb':
      return 'FO Multimodo 100Mb';
    case 'FO_Monomodo_10Gb':
      return 'FO Monomodo 10Gb';
    case 'FO_Monomodo_1Gb':
      return 'FO Monomodo 1Gb';
    case 'Cabo_UTP':
      return 'Cabo UTP';
    case 'RF':
      return 'Rádio RF';
    default:
      return mediaType || 'N/A';
  }
}

function formatUptime(sec: number | undefined): string {
  if (sec === undefined || !Number.isFinite(sec) || sec <= 0) {
    return '—';
  }
  const days = Math.floor(sec / 86400);
  const hours = Math.floor((sec % 86400) / 3600);
  if (days > 0) {
    return `${days}d ${hours}h`;
  }
  const mins = Math.floor((sec % 3600) / 60);
  return `${hours}h ${mins}m`;
}

function renderRoleIcon(role: string, color: string): React.ReactNode {
  switch (role) {
    case 'core':
      return <CoreSwitchIcon size={18} color={color} />;
    case 'distribution':
      return <DistSwitchIcon size={18} color={color} />;
    case 'radio':
      return <RadioTowerIcon size={18} color={color} />;
    default:
      return <AccessSwitchIcon size={18} color={color} />;
  }
}

const transformSelector = (s: { transform: [number, number, number] }) => s.transform;

export const TopologyPopoverHost: React.FC<TopologyPopoverHostProps> = ({
  canvasContainerRef,
  nodes,
  edges,
  edgeDevices,
  byNodeId,
  byEdgeId,
  byDeviceId,
  graphAnalysis,
  tokens,
  onSelectIncident,
  onFocusNode,
  onIsolatePath,
  canIsolateNode,
  onDrillToSala,
}) => {
  const active = usePopoverState();
  const { cancelClosePreview, scheduleClosePreview, closePopover } = usePopoverActions();
  const transform = useStore(transformSelector);

  // Salva a âncora em coordenadas do mundo do mapa no momento em que o popover é aberto,
  // para que ele acompanhe fisicamente o elemento no mapa durante pan/zoom em vez de seguir a tela.
  const worldAnchorRef = useRef<{
    id: string;
    rawRect: DOMRect;
    left: number;
    top: number;
    right: number;
    bottom: number;
  } | null>(null);

  const isCanvasAnchored = Boolean(active && active.id !== 'header-alerts' && canvasContainerRef?.current);

  if (active && isCanvasAnchored && canvasContainerRef?.current) {
    if (
      !worldAnchorRef.current ||
      worldAnchorRef.current.id !== active.id ||
      worldAnchorRef.current.rawRect !== active.anchorRect
    ) {
      const cRect = canvasContainerRef.current.getBoundingClientRect();
      const [tx, ty, zoom] = transform;
      const safeZoom = zoom || 1;
      worldAnchorRef.current = {
        id: active.id,
        rawRect: active.anchorRect,
        left: (active.anchorRect.left - cRect.left - tx) / safeZoom,
        top: (active.anchorRect.top - cRect.top - ty) / safeZoom,
        right: (active.anchorRect.right - cRect.left - tx) / safeZoom,
        bottom: (active.anchorRect.bottom - cRect.top - ty) / safeZoom,
      };
    }
  } else if (!active) {
    worldAnchorRef.current = null;
  }

  let effectiveAnchorRect = active?.anchorRect ?? null;
  let anchorOutsideCanvas = false;

  if (active && isCanvasAnchored && worldAnchorRef.current && canvasContainerRef?.current) {
    const cRect = canvasContainerRef.current.getBoundingClientRect();
    const [tx, ty, zoom] = transform;
    const left = cRect.left + worldAnchorRef.current.left * zoom + tx;
    const top = cRect.top + worldAnchorRef.current.top * zoom + ty;
    const right = cRect.left + worldAnchorRef.current.right * zoom + tx;
    const bottom = cRect.top + worldAnchorRef.current.bottom * zoom + ty;
    effectiveAnchorRect = {
      x: left,
      y: top,
      left,
      top,
      right,
      bottom,
      width: Math.max(0, right - left),
      height: Math.max(0, bottom - top),
      toJSON: () => ({}),
    } as DOMRect;

    // Se o ponto ancorado saiu completamente da área visível do canvas, oculta/fecha
    if (
      right < cRect.left - 40 ||
      left > cRect.right + 40 ||
      bottom < cRect.top - 40 ||
      top > cRect.bottom + 40
    ) {
      anchorOutsideCanvas = true;
    }
  }

  useEffect(() => {
    if (anchorOutsideCanvas && active) {
      closePopover(active.id);
    }
  }, [anchorOutsideCanvas, active, closePopover]);

  if (!active || !effectiveAnchorRect || anchorOutsideCanvas) {
    return null;
  }

  const handleMouseEnter = () => cancelClosePreview(active.id);
  const handleMouseLeave = () => scheduleClosePreview(active.id);
  const handleClose = () => closePopover(active.id);

  const metricGridClass = css`
    display: grid;
    grid-template-columns: repeat(2, minmax(78px, 1fr));
    gap: 4px;
  `;

  const metricBoxClass = css`
    padding: 4px 6px;
    border-radius: 5px;
    background: ${tokens.surfaceBg};
    border: 1px solid ${tokens.surfaceBorder};
    display: flex;
    flex-direction: column;
    gap: 1px;
  `;

  const metricLabelClass = css`
    font-size: 9px;
    font-weight: 600;
    color: ${tokens.textMuted};
    text-transform: uppercase;
    letter-spacing: 0.03em;
  `;

  const metricValClass = css`
    font-size: 10.5px;
    font-weight: 700;
    color: ${tokens.textPrimary};
    font-variant-numeric: tabular-nums;
    line-height: 1.25;
  `;

  const metricMonoValClass = css`
    font-size: 10.5px;
    font-weight: 700;
    font-family: ${MONO_FONT};
    font-variant-numeric: tabular-nums;
    color: ${tokens.textPrimary};
    line-height: 1.25;
    white-space: nowrap;
  `;

  const calloutClass = (color: string, dashed = false) => css`
    padding: 5px 7px;
    border-radius: 5px;
    font-size: 10.5px;
    font-weight: 600;
    line-height: 1.32;
    background: color-mix(in srgb, ${color} 12%, transparent);
    border: 1px ${dashed ? 'dashed' : 'solid'} color-mix(in srgb, ${color} 48%, transparent);
    color: ${color};
    display: flex;
    align-items: flex-start;
    gap: 5px;
  `;

  // 1) POPOVER DE ALERTAS DO HEADER
  if (active.id === 'header-alerts') {
    return (
      <IncidentsPopover
        open
        mode={active.mode}
        anchorRect={active.anchorRect}
        incidents={graphAnalysis.incidents}
        tokens={tokens}
        onSelectIncident={(inc) => {
          closePopover();
          onSelectIncident(inc);
        }}
        onClose={handleClose}
        onMouseEnter={handleMouseEnter}
        onMouseLeave={handleMouseLeave}
      />
    );
  }

  // 2) POPOVER DE ENLACE (edge:<edgeId>)
  if (active.id.startsWith('edge:')) {
    const edgeId = active.id.slice('edge:'.length);
    const edge = edges.find((e) => e.edge_id === edgeId);
    if (!edge) {
      return null;
    }
    const tel = byEdgeId[edge.edge_id];
    const srcNode = nodes.find((n) => n.node_id === edge.source_id);
    const dstNode = nodes.find((n) => n.node_id === edge.target_id);
    const status = tel?.status ?? (edge.is_blocked ? 'blocked' : 'nodata');
    const isBlockedRep = status === 'blocked' || edge.is_blocked;
    const isRf = edge.is_rf || edge.media_type === 'RF';
    const hasTraffic = tel?.rxBps !== undefined || tel?.txBps !== undefined;

    const accent = isBlockedRep
      ? tokens.blocked
      : status === 'down'
      ? tokens.critical
      : status === 'warning' || tel?.hasL1Error
      ? tokens.warning
      : status === 'up'
      ? tokens.ok
      : tokens.nodata;

    const statusLabel = isBlockedRep
      ? 'REP ALT (Standby)'
      : status === 'down'
      ? 'FORA (Down)'
      : status === 'warning'
      ? 'Alerta / Degradação'
      : status === 'up'
      ? 'Operacional (OK)'
      : 'Sem dados';

    const icon = isBlockedRep ? (
      <LockIcon size={16} color={accent} />
    ) : status === 'down' ? (
      <XCircleIcon size={16} color={accent} />
    ) : isRf ? (
      <SignalIcon size={16} color={accent} />
    ) : status === 'warning' || tel?.hasL1Error ? (
      <AlertTriangleIcon size={16} color={accent} />
    ) : (
      <CheckCircleIcon size={16} color={accent} />
    );

    const duplexLabel =
      tel?.isHalfDuplex ? 'Half-Duplex' : status === 'up' || status === 'warning' ? 'Full-Duplex' : '—';

    return (
      <FloatingPopover
        id={active.id}
        open
        mode={active.mode}
        anchorRect={effectiveAnchorRect}
        followMapAnchor={isCanvasAnchored}
        preferredPlacement="top"
        minWidth={190}
        maxWidth={260}
        maxHeightVh={45}
        title={
          <span style={{ fontFamily: MONO_FONT }}>
            {edge.source_port || '?'} ↔ {edge.target_port || '?'}
          </span>
        }
        subtitle={`${srcNode?.label || edge.source_id} ↔ ${dstNode?.label || edge.target_id}`}
        titleIcon={icon}
        accentColor={accent}
        tokens={tokens}
        onClose={handleClose}
        onMouseEnter={handleMouseEnter}
        onMouseLeave={handleMouseLeave}
      >
        <div className={metricGridClass}>
          <div className={metricBoxClass}>
            <span className={metricLabelClass}>Estado</span>
            <span className={metricValClass} style={{ color: accent }}>
              {statusLabel}
            </span>
          </div>
          <div className={metricBoxClass}>
            <span className={metricLabelClass}>Mídia Física</span>
            <span className={metricValClass}>{formatMediaLabel(edge.media_type)}</span>
          </div>
          <div className={metricBoxClass}>
            <span className={metricLabelClass}>Velocidade / Duplex</span>
            <span
              className={metricMonoValClass}
              style={{ color: tel?.isHalfDuplex ? tokens.critical : tokens.textPrimary }}
            >
              {edge.speed_mbps || 1000} Mbps · {duplexLabel}
            </span>
          </div>
          <div className={metricBoxClass}>
            <span className={metricLabelClass}>Grupo / Anel</span>
            <span className={metricMonoValClass}>{edge.ring_id || 'BACKBONE'}</span>
          </div>
        </div>

        {hasTraffic && (
          <div className={metricBoxClass}>
            <span className={metricLabelClass}>Tráfego RX / TX</span>
            <span className={metricMonoValClass}>
              RX {formatEdgeBps(tel?.rxBps)} · TX {formatEdgeBps(tel?.txBps)}
              {tel?.utilizationPct !== undefined ? ` (${tel.utilizationPct.toFixed(1)}%)` : ''}
            </span>
          </div>
        )}

        {isRf && (
          <div className={calloutClass(tokens.accent)}>
            <SignalIcon size={15} style={{ marginTop: 2 }} />
            <span style={{ fontFamily: MONO_FONT, fontSize: 12.5 }}>
              Rádio RF · RSSI {tel?.rfRssi !== undefined ? `${tel.rfRssi} dBm` : 'N/D'} · SNR{' '}
              {tel?.rfSnr !== undefined ? `${tel.rfSnr} dB` : 'N/D'}
            </span>
          </div>
        )}

        {isBlockedRep && (
          <div className={calloutClass(tokens.blocked, true)}>
            <LockIcon size={15} style={{ marginTop: 2 }} />
            <span>Porta em bloqueio lógico REP ALT (redundância saudável em standby).</span>
          </div>
        )}

        {tel && (tel.totalErrors > 0 || tel.isHalfDuplex) && (
          <div className={calloutClass(tel.isHalfDuplex ? tokens.critical : tokens.warning)}>
            <AlertTriangleIcon size={15} style={{ marginTop: 2 }} />
            <span>
              Saúde L1:{' '}
              <strong style={{ fontFamily: MONO_FONT, fontSize: 12.5 }}>{tel.totalErrors}</strong>{' '}
              erros/descartes
              {tel.isHalfDuplex ? ' · Negociação Half-Duplex detectada!' : ''}
            </span>
          </div>
        )}
      </FloatingPopover>
    );
  }

  // 3) POPOVER DE INCIDENTES DO NÓ (node-incidents:<nodeId>)
  if (active.id.startsWith('node-incidents:')) {
    const nodeId = active.id.slice('node-incidents:'.length);
    const node = nodes.find((n) => n.node_id === nodeId);
    if (!node) {
      return null;
    }

    const isProbableCause = graphAnalysis.probableCauseMap[nodeId] !== undefined;
    const impactedDownstream = graphAnalysis.probableCauseMap[nodeId] ?? 0;
    const impactedByCauseId = graphAnalysis.impactedByMap[nodeId];
    const impactedByNode = impactedByCauseId ? nodes.find((n) => n.node_id === impactedByCauseId) : undefined;
    const nodeIncidents = graphAnalysis.incidents.filter((inc) => inc.focusNodeIds.includes(nodeId));
    const openRingRisk = node.ring_id ? graphAnalysis.openRingRisks[node.ring_id] : undefined;
    const nodeDevices = edgeDevices.filter((d) => d.parent_node_id === nodeId);
    const downDevices = nodeDevices.filter((d) => byDeviceId[d.device_id]?.status === 'down').length;
    const tel = byNodeId[nodeId];
    const isCrit = isProbableCause || tel?.status === 'down' || nodeIncidents.some((i) => i.severity === 'critical');
    const accent = isCrit ? tokens.critical : tokens.warning;

    return (
      <FloatingPopover
        id={active.id}
        open
        mode={active.mode}
        anchorRect={effectiveAnchorRect}
        followMapAnchor={isCanvasAnchored}
        preferredPlacement="right"
        minWidth={210}
        maxWidth={280}
        maxHeightVh={45}
        title={`Incidentes — ${node.label || node.hostname}`}
        subtitle={`${node.ip || 'sem IP'} · ${node.ring_id}`}
        titleIcon={isCrit ? <XCircleIcon size={16} color={accent} /> : <AlertTriangleIcon size={16} color={accent} />}
        accentColor={accent}
        tokens={tokens}
        onClose={handleClose}
        onMouseEnter={handleMouseEnter}
        onMouseLeave={handleMouseLeave}
      >
        {isProbableCause && (
          <div className={calloutClass(tokens.critical)}>
            <RootCauseIcon size={15} style={{ marginTop: 2 }} />
            <div>
              <div style={{ fontWeight: 800 }}>Causa Provável (RAIZ)</div>
              <div style={{ fontWeight: 500, color: tokens.textPrimary, marginTop: 3 }}>
                Impacto: {impactedDownstream + 1} switch(es) e {nodeDevices.length} ativo(s) de borda vinculados
                {downDevices > 0 ? ` (${downDevices} fora)` : ''}.
              </div>
            </div>
          </div>
        )}

        {impactedByNode && (
          <div className={calloutClass(tokens.warning)}>
            <ArrowDownRightIcon size={15} style={{ marginTop: 2 }} />
            <span>
              Inacessível a jusante — causa provável em{' '}
              <strong>{impactedByNode.label || impactedByNode.hostname}</strong>.
            </span>
          </div>
        )}

        {nodeIncidents.length > 0 ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {nodeIncidents.map((inc) => {
              const sevColor = inc.severity === 'critical' ? tokens.critical : tokens.warning;
              return (
                <div
                  key={inc.id}
                  style={{
                    padding: '9px 11px',
                    borderRadius: 7,
                    background: tokens.surfaceBg,
                    border: `1px solid color-mix(in srgb, ${sevColor} 42%, ${tokens.surfaceBorder})`,
                    borderLeft: `4px solid ${sevColor}`,
                  }}
                >
                  <div style={{ fontSize: 13, fontWeight: 700, color: tokens.textPrimary, lineHeight: 1.35 }}>
                    {inc.title}
                  </div>
                  <div style={{ fontSize: 12.5, color: tokens.textSecondary, marginTop: 4, lineHeight: 1.45 }}>
                    {inc.detail}
                  </div>
                </div>
              );
            })}
          </div>
        ) : (
          <div style={{ fontSize: 13, color: tokens.textSecondary }}>
            Alerta local detectado em {node.label || node.hostname} (CPU/L1/telemetria).
          </div>
        )}

        {openRingRisk && (
          <div className={calloutClass(tokens.warning, true)}>
            <AlertTriangleIcon size={15} style={{ marginTop: 2 }} />
            <span>
              <strong>Anel Aberto ({openRingRisk.ringId}):</strong> 2ª falha em{' '}
              <span style={{ fontFamily: MONO_FONT, fontSize: 12.5 }}>{openRingRisk.criticalNextEdgeLabel}</span>{' '}
              isolará até {openRingRisk.maxIsolatedSwitches} switch(es) e {openRingRisk.maxIsolatedEdgeDevices}{' '}
              ativo(s) de borda.
            </span>
          </div>
        )}
      </FloatingPopover>
    );
  }

  // 4) POPOVER DE DISPOSITIVOS DE BORDA DO NÓ (node-devices:<nodeId>)
  if (active.id.startsWith('node-devices:')) {
    const nodeId = active.id.slice('node-devices:'.length);
    const node = nodes.find((n) => n.node_id === nodeId);
    if (!node) {
      return null;
    }

    const devices = edgeDevices.filter((d) => d.parent_node_id === nodeId);
    let okCount = 0;
    let downCount = 0;
    const byCategory = new Map<string, number>();

    for (const dev of devices) {
      const st = byDeviceId[dev.device_id]?.status ?? 'nodata';
      if (st === 'up') {
        okCount += 1;
      } else if (st === 'down') {
        downCount += 1;
      }
      const cat = (dev.device_type || 'Outro').trim();
      byCategory.set(cat, (byCategory.get(cat) ?? 0) + 1);
    }

    const sortedDevices = [...devices].sort((a, b) => {
      const sa = byDeviceId[a.device_id]?.status ?? 'nodata';
      const sb = byDeviceId[b.device_id]?.status ?? 'nodata';
      const rank = (s: string) => (s === 'down' ? 0 : s === 'warning' ? 1 : s === 'nodata' ? 2 : 3);
      return rank(sa) - rank(sb) || a.switch_port.localeCompare(b.switch_port, undefined, { numeric: true });
    });

    const accent = downCount > 0 ? tokens.critical : tokens.accent;

    return (
      <FloatingPopover
        id={active.id}
        open
        mode={active.mode}
        anchorRect={effectiveAnchorRect}
        followMapAnchor={isCanvasAnchored}
        preferredPlacement="right"
        minWidth={220}
        maxWidth={300}
        maxHeightVh={45}
        title={`Dispositivos de Borda — ${node.label || node.hostname}`}
        subtitle={`${devices.length} ativo(s) · ${okCount} OK${downCount > 0 ? ` · ${downCount} Fora` : ''}`}
        titleIcon={<PlugIcon size={16} color={accent} />}
        accentColor={accent}
        tokens={tokens}
        onClose={handleClose}
        onMouseEnter={handleMouseEnter}
        onMouseLeave={handleMouseLeave}
      >
        {byCategory.size > 0 && (
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
            {Array.from(byCategory.entries())
              .sort((a, b) => b[1] - a[1])
              .map(([cat, count]) => (
                <span
                  key={cat}
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 5,
                    padding: '3px 9px',
                    borderRadius: 999,
                    fontSize: 12,
                    fontWeight: 700,
                    background: tokens.surfaceBg,
                    border: `1px solid ${tokens.surfaceBorderStrong}`,
                    color: tokens.textSecondary,
                  }}
                >
                  <EdgeDeviceIcon size={12} />
                  <span>
                    {cat}: {count}
                  </span>
                </span>
              ))}
          </div>
        )}

        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          {sortedDevices.map((dev) => {
            const dTel = byDeviceId[dev.device_id];
            const st = dTel?.status ?? 'nodata';
            const stColor =
              st === 'down' ? tokens.critical : st === 'up' ? tokens.ok : st === 'warning' ? tokens.warning : tokens.nodata;
            return (
              <div
                key={dev.device_id}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 10,
                  padding: '8px 10px',
                  borderRadius: 7,
                  background: tokens.surfaceBg,
                  border: `1px solid ${st === 'down' ? `color-mix(in srgb, ${tokens.critical} 48%, ${tokens.surfaceBorder})` : tokens.surfaceBorder}`,
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0, flex: 1 }}>
                  {st === 'down' ? (
                    <XCircleIcon size={15} color={stColor} />
                  ) : st === 'up' ? (
                    <CheckCircleIcon size={15} color={stColor} />
                  ) : (
                    <HelpCircleIcon size={15} color={stColor} />
                  )}
                  <div style={{ minWidth: 0, flex: 1 }}>
                    <div
                      style={{
                        fontSize: 13,
                        fontWeight: 700,
                        color: tokens.textPrimary,
                        lineHeight: 1.3,
                        wordBreak: 'break-word',
                      }}
                    >
                      {dev.name}
                    </div>
                    <div
                      style={{
                        fontSize: 12.5,
                        color: tokens.textSecondary,
                        fontFamily: MONO_FONT,
                        marginTop: 1,
                      }}
                    >
                      {dev.ip || 'sem IP'} · {dev.device_type || 'Borda'}
                    </div>
                  </div>
                </div>

                <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: 3, flexShrink: 0 }}>
                  <span
                    style={{
                      fontSize: 12.5,
                      fontWeight: 700,
                      fontFamily: MONO_FONT,
                      padding: '2px 7px',
                      borderRadius: 5,
                      background: tokens.chipBg,
                      border: `1px solid ${tokens.chipBorder}`,
                      color: tokens.textPrimary,
                      whiteSpace: 'nowrap',
                    }}
                  >
                    {dev.switch_port || 'porta?'}
                  </span>
                  {dTel?.cableMovedSuspected && (
                    <span style={{ fontSize: 11, fontWeight: 700, color: tokens.warning }}>Cabo movido?</span>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </FloatingPopover>
    );
  }

  // 5) POPOVER DO NÓ / SWITCH (node:<nodeId>)
  if (active.id.startsWith('node:')) {
    const nodeId = active.id.slice('node:'.length);
    const node = nodes.find((n) => n.node_id === nodeId);
    if (!node) {
      return null;
    }
    const tel = byNodeId[nodeId];
    const status = tel?.status ?? 'nodata';
    const isProbableCause = graphAnalysis.probableCauseMap[nodeId] !== undefined;
    const isImpacted = graphAnalysis.impactedByMap[nodeId] !== undefined;
    const isSpur = graphAnalysis.spurNodeIds.has(nodeId);
    const repAltPorts = graphAnalysis.repAltPortsByNode[nodeId] ?? [];
    const devCount = edgeDevices.filter((d) => d.parent_node_id === nodeId).length;

    const accent =
      isProbableCause || status === 'down'
        ? tokens.critical
        : status === 'warning' || isImpacted
        ? tokens.warning
        : repAltPorts.length > 0
        ? tokens.blocked
        : status === 'up'
        ? tokens.ok
        : tokens.nodata;

    const statusText =
      status === 'down'
        ? 'FORA (Offline)'
        : status === 'warning'
        ? 'Alerta / Degradação'
        : status === 'up'
        ? 'Operacional (OK)'
        : 'Sem dados';

    return (
      <FloatingPopover
        id={active.id}
        open
        mode={active.mode}
        anchorRect={effectiveAnchorRect}
        followMapAnchor={isCanvasAnchored}
        preferredPlacement="right"
        minWidth={200}
        maxWidth={270}
        maxHeightVh={45}
        title={node.label || node.hostname}
        subtitle={`${node.hostname} · ${node.ip || 'sem IP'}`}
        titleIcon={renderRoleIcon(node.role, accent)}
        accentColor={accent}
        tokens={tokens}
        onClose={handleClose}
        onMouseEnter={handleMouseEnter}
        onMouseLeave={handleMouseLeave}
      >
        <div className={metricGridClass}>
          <div className={metricBoxClass}>
            <span className={metricLabelClass}>Estado</span>
            <span className={metricValClass} style={{ color: accent }}>
              {statusText}
            </span>
          </div>
          <div className={metricBoxClass}>
            <span className={metricLabelClass}>Grupo / Papel</span>
            <span className={metricMonoValClass}>
              {node.ring_id} · {node.role.toUpperCase()}
            </span>
          </div>
          {tel && status !== 'nodata' && tel.cpuUtil !== undefined && (
            <div className={metricBoxClass}>
              <span className={metricLabelClass}>CPU / Memória</span>
              <span className={metricMonoValClass}>
                {tel.cpuUtil.toFixed(0)}%
                {tel.memUtil !== undefined ? ` / ${tel.memUtil.toFixed(0)}%` : ''}
              </span>
            </div>
          )}
          {tel && status !== 'nodata' && (tel.temperature !== undefined || tel.icmpSec !== undefined) && (
            <div className={metricBoxClass}>
              <span className={metricLabelClass}>Temp / RTT</span>
              <span className={metricMonoValClass}>
                {tel.temperature !== undefined ? `${tel.temperature.toFixed(0)}°C` : '—'} ·{' '}
                {tel.icmpSec !== undefined ? `${(tel.icmpSec * 1000).toFixed(1)} ms` : '—'}
              </span>
            </div>
          )}
          {tel && status !== 'nodata' && tel.uptimeSec !== undefined && tel.uptimeSec > 0 && (
            <div className={metricBoxClass}>
              <span className={metricLabelClass}>Uptime</span>
              <span className={metricMonoValClass}>{formatUptime(tel.uptimeSec)}</span>
            </div>
          )}
          <div className={metricBoxClass}>
            <span className={metricLabelClass}>Equipamento</span>
            <span className={metricValClass} style={{ fontSize: 12.5 }}>
              {node.vendor_model || 'Switch Industrial'}
            </span>
          </div>
        </div>

        {tel?.rfRssi !== undefined && (
          <div className={calloutClass(tokens.accent)}>
            <SignalIcon size={15} style={{ marginTop: 2 }} />
            <span style={{ fontFamily: MONO_FONT, fontSize: 12.5 }}>
              Sinal RF · RSSI {tel.rfRssi} dBm{tel.rfSnr !== undefined ? ` · SNR ${tel.rfSnr} dB` : ''}
            </span>
          </div>
        )}

        {repAltPorts.length > 0 && (
          <div className={calloutClass(tokens.blocked, true)}>
            <LockIcon size={15} style={{ marginTop: 2 }} />
            <span>
              Porta(s) REP ALT em standby:{' '}
              <strong style={{ fontFamily: MONO_FONT, fontSize: 12.5 }}>{repAltPorts.join(', ')}</strong>
            </span>
          </div>
        )}

        {isSpur && (
          <div className={calloutClass(tokens.warning, true)}>
            <BranchIcon size={15} style={{ marginTop: 2 }} />
            <span>Ramificação (cauda de anel) sem caminho redundante próprio.</span>
          </div>
        )}

        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, paddingTop: 2 }}>
          <span style={{ fontSize: 13, color: tokens.textSecondary }}>
            Borda: <strong style={{ color: tokens.textPrimary, fontFamily: MONO_FONT, fontSize: 12.5 }}>{devCount}</strong> ativo(s)
          </span>
          <div style={{ display: 'inline-flex', gap: 6, flexWrap: 'wrap', justifyContent: 'flex-end' }}>
            <button
              type="button"
              onClick={() => {
                onFocusNode(nodeId);
              }}
              style={{
                padding: '3px 7px',
                borderRadius: 5,
                fontSize: 10.5,
                fontWeight: 700,
                background: tokens.chipBg,
                border: `1px solid ${tokens.chipBorder}`,
                color: tokens.textPrimary,
                cursor: 'pointer',
              }}
            >
              Focar
            </button>
            {onIsolatePath && (!canIsolateNode || canIsolateNode(nodeId)) && (
              <button
                type="button"
                onClick={() => {
                  closePopover();
                  onIsolatePath(nodeId);
                }}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 4,
                  padding: '3px 7px',
                  borderRadius: 5,
                  fontSize: 10.5,
                  fontWeight: 700,
                  background: tokens.chipActiveBg,
                  border: `1px solid ${tokens.chipActiveBorder}`,
                  color: tokens.valeAccent,
                  cursor: 'pointer',
                }}
              >
                <RouteIcon size={11} />
                <span>Isolar caminho</span>
              </button>
            )}
            {node.drill_target_sala && (
              <button
                type="button"
                onClick={() => {
                  closePopover();
                  onDrillToSala(node.drill_target_sala);
                }}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 4,
                  padding: '3px 7px',
                  borderRadius: 5,
                  fontSize: 10.5,
                  fontWeight: 700,
                  background: `color-mix(in srgb, ${tokens.accent} 16%, transparent)`,
                  border: `1px solid ${tokens.accent}`,
                  color: tokens.accent,
                  cursor: 'pointer',
                }}
              >
                <span>{node.drill_target_sala.toUpperCase()}</span>
                <ExternalLinkIcon size={11} />
              </button>
            )}
          </div>
        </div>
      </FloatingPopover>
    );
  }

  return null;
};

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import type { PanelData } from '@grafana/data';
import { css } from '@emotion/css';
import {
  EdgeDevice,
  EdgeDeviceTelemetry,
  EdgeTelemetry,
  SimulationPreset,
  SwitchTelemetry,
  TopologyEdge,
  TopologyNode,
  ZabbixPatternOptions,
} from '../types';
import { TopologyThemeTokens } from '../theme/tokens';
import { formatEdgeBps } from '../utils/edgeLabelLayout';
import { GraphAnalysisResult } from '../utils/graphIntelligence';
import { normalizeInterfaceName } from '../utils/interfaceNormalizer';
import { buildOmDiagnosticSummary } from '../utils/omSummaryBuilder';
import { classifyEdgeDeviceDuplex } from '../utils/searchMatcher';
import {
  fetchOnDemandSwitchHistory,
  SwitchHistoryBundle,
} from '../utils/zabbixHistoryFetcher';
import { DrawerUplotChart } from './DrawerUplotChart';
import {
  AccessSwitchIcon,
  AlertTriangleIcon,
  ArrowDownRightIcon,
  BranchIcon,
  ChartLineIcon,
  CheckCircleIcon,
  CloseIcon,
  CopyIcon,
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
  SearchIcon,
  SignalIcon,
  WrenchIcon,
  XCircleIcon,
} from './icons/TopologyIcons';

interface SwitchSideDrawerProps {
  salaId: string;
  node: TopologyNode;
  allNodes: TopologyNode[];
  edges: TopologyEdge[];
  edgeDevices: EdgeDevice[];
  byNodeId: Record<string, SwitchTelemetry>;
  byEdgeId: Record<string, EdgeTelemetry>;
  byDeviceId: Record<string, EdgeDeviceTelemetry>;
  graphAnalysis: GraphAnalysisResult;
  panelData: PanelData;
  zabbixPatterns?: Partial<ZabbixPatternOptions>;
  simulationPreset?: SimulationPreset;
  switchDrilldownUrl?: string;
  replaceVariables?: (value: string) => string;
  tokens: TopologyThemeTokens;
  canIsolatePath: boolean;
  lastUpdatedMs?: number;
  onIsolatePath: (nodeId: string) => void;
  onOpenEdgeTopology: (nodeId: string) => void;
  onSelectSwitch: (nodeId: string) => void;
  onSelectEdgeDevice?: (deviceId: string) => void;
  onClose: () => void;
}

type DrawerTab = 'health' | 'links' | 'edge';
type EdgeStatusFilter = 'all' | 'down' | 'mismatch' | 'cable_moved' | 'legacy_10m';

const MONO_FONT = 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';

function renderRoleIcon(role: string, color: string): React.ReactNode {
  switch (role) {
    case 'core':
      return <CoreSwitchIcon size={22} color={color} />;
    case 'distribution':
      return <DistSwitchIcon size={22} color={color} />;
    case 'radio':
      return <RadioTowerIcon size={22} color={color} />;
    default:
      return <AccessSwitchIcon size={22} color={color} />;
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

function formatBpsAxis(val: number): string {
  const abs = Math.abs(val);
  if (abs >= 1_000_000_000) {
    return `${(val / 1_000_000_000).toFixed(1)}G`;
  }
  if (abs >= 1_000_000) {
    return `${(val / 1_000_000).toFixed(1)}M`;
  }
  if (abs >= 1_000) {
    return `${(val / 1_000).toFixed(0)}k`;
  }
  return `${Math.round(val)}`;
}

async function copyTextToClipboard(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fallback para execCommand abaixo
  }
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.left = '-9999px';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(ta);
    return ok;
  } catch {
    return false;
  }
}

export const SwitchSideDrawer: React.FC<SwitchSideDrawerProps> = ({
  salaId,
  node,
  allNodes,
  edges,
  edgeDevices,
  byNodeId,
  byEdgeId,
  byDeviceId,
  graphAnalysis,
  panelData,
  zabbixPatterns,
  simulationPreset,
  switchDrilldownUrl,
  replaceVariables,
  tokens,
  canIsolatePath,
  lastUpdatedMs,
  onIsolatePath,
  onOpenEdgeTopology,
  onSelectSwitch,
  onSelectEdgeDevice,
  onClose,
}) => {
  const [activeTab, setActiveTab] = useState<DrawerTab>('health');
  const [selectedPortKey, setSelectedPortKey] = useState<string>('ALL');
  const [historyState, setHistoryState] = useState<{
    nodeId: string;
    data: SwitchHistoryBundle | null;
  }>({ nodeId: '', data: null });
  const [copiedOm, setCopiedOm] = useState<boolean>(false);
  const [edgeSearch, setEdgeSearch] = useState<string>('');
  const [edgeFilter, setEdgeFilter] = useState<EdgeStatusFilter>('all');
  const [prevNodeId, setPrevNodeId] = useState<string>(node.node_id);
  if (prevNodeId !== node.node_id) {
    setPrevNodeId(node.node_id);
    setSelectedPortKey('ALL');
    setEdgeSearch('');
    setEdgeFilter('all');
    setCopiedOm(false);
  }
  const history = historyState.nodeId === node.node_id ? historyState.data : null;
  const loadingHistory = historyState.nodeId !== node.node_id;

  const nodeMap = useMemo(() => new Map(allNodes.map((n) => [n.node_id, n])), [allNodes]);
  const tel = byNodeId[node.node_id];
  const status = tel?.status ?? 'nodata';
  const inMaint = Boolean(tel?.inMaintenance || node.in_maintenance);
  const isAck = Boolean(tel?.acknowledged || node.acknowledged);
  const isProbableCause = graphAnalysis.probableCauseMap[node.node_id] !== undefined;
  const impactedCount = graphAnalysis.probableCauseMap[node.node_id] ?? 0;
  const impactedById = graphAnalysis.impactedByMap[node.node_id];
  const impactedByNode = impactedById ? nodeMap.get(impactedById) : undefined;
  const openRingRisk = node.ring_id ? graphAnalysis.openRingRisks[node.ring_id] : undefined;
  const repAltPorts = graphAnalysis.repAltPortsByNode[node.node_id] ?? [];

  const myEdges = useMemo(
    () => edges.filter((e) => e.source_id === node.node_id || e.target_id === node.node_id),
    [edges, node.node_id]
  );

  const myDevices = useMemo(
    () => edgeDevices.filter((d) => d.parent_node_id === node.node_id),
    [edgeDevices, node.node_id]
  );

  // Consulta sob demanda via getDataSourceSrv() apenas para o switch aberto no Drawer
  useEffect(() => {
    let cancelled = false;

    fetchOnDemandSwitchHistory({
      node,
      edges,
      panelData,
      telemetry: tel,
      patterns: zabbixPatterns,
      simulationPreset,
    })
      .then((res) => {
        if (!cancelled) {
          setHistoryState({ nodeId: node.node_id, data: res });
        }
      })
      .catch(() => {
        if (!cancelled) {
          setHistoryState({ nodeId: node.node_id, data: null });
        }
      });

    return () => {
      cancelled = true;
    };
  }, [node, edges, panelData, tel, zabbixPatterns, simulationPreset]);

  const handleCopyOm = useCallback(async () => {
    const text = buildOmDiagnosticSummary({
      salaId,
      node,
      allNodes,
      edges,
      edgeDevices,
      byNodeId,
      byEdgeId,
      byDeviceId,
      graphAnalysis,
    });
    const ok = await copyTextToClipboard(text);
    if (ok) {
      setCopiedOm(true);
      window.setTimeout(() => setCopiedOm(false), 2600);
    }
  }, [salaId, node, allNodes, edges, edgeDevices, byNodeId, byEdgeId, byDeviceId, graphAnalysis]);

  const resolvedDrilldownHref = useMemo(() => {
    const tpl = (switchDrilldownUrl || '').trim();
    if (!tpl) {
      return '';
    }
    const withHost = tpl
      .replace(/\$\{hostname\}/gi, encodeURIComponent(node.hostname))
      .replace(/\$\{ip\}/gi, encodeURIComponent(node.ip || ''))
      .replace(/\$\{sala\}/gi, encodeURIComponent(salaId));
    return replaceVariables ? replaceVariables(withHost) : withHost;
  }, [switchDrilldownUrl, node.hostname, node.ip, salaId, replaceVariables]);

  const accent =
    inMaint
      ? tokens.blocked
      : isProbableCause || status === 'down'
      ? tokens.critical
      : status === 'warning' || Boolean(impactedByNode)
      ? tokens.warning
      : repAltPorts.length > 0
      ? tokens.blocked
      : status === 'up'
      ? tokens.ok
      : tokens.nodata;

  const statusLabel = inMaint
    ? 'EM MANUTENÇÃO (OM)'
    : isProbableCause
    ? 'CAUSA PROVÁVEL (RAIZ)'
    : status === 'down'
    ? 'FORA (OFFLINE)'
    : status === 'warning'
    ? 'ALERTA / DEGRADAÇÃO'
    : status === 'up'
    ? 'OPERACIONAL (OK)'
    : 'SEM DADOS';

  const switchL1Summary = useMemo(() => {
    let totalErrors = 0;
    let halfDuplexLinks = 0;
    for (const e of myEdges) {
      const et = byEdgeId[e.edge_id];
      if (et) {
        totalErrors += et.totalErrors ?? 0;
        if (et.isHalfDuplex) {
          halfDuplexLinks += 1;
        }
      }
    }
    return { totalErrors, halfDuplexLinks };
  }, [myEdges, byEdgeId]);

  const portOptions = useMemo(() => {
    const opts: Array<{ key: string; label: string }> = [
      { key: 'ALL', label: 'Todos os enlaces (Agregado)' },
    ];
    const seen = new Set<string>();
    for (const e of myEdges) {
      const isSrc = e.source_id === node.node_id;
      const rawPort = isSrc ? e.source_port : e.target_port;
      const peerId = isSrc ? e.target_id : e.source_id;
      const peerLabel = nodeMap.get(peerId)?.label || peerId;
      if (!rawPort) {
        continue;
      }
      const norm = normalizeInterfaceName(rawPort);
      if (seen.has(norm)) {
        continue;
      }
      seen.add(norm);
      opts.push({ key: norm, label: `${rawPort} → ${peerLabel}` });
    }
    return opts;
  }, [myEdges, node.node_id, nodeMap]);

  const activeTrafficSeries = useMemo(() => {
    if (!history) {
      return { rx: [], tx: [] };
    }
    if (selectedPortKey !== 'ALL' && history.byPort[selectedPortKey]) {
      return {
        rx: history.byPort[selectedPortKey].rxBps,
        tx: history.byPort[selectedPortKey].txBps,
      };
    }
    return {
      rx: history.uplinkTotalRxBps,
      tx: history.uplinkTotalTxBps,
    };
  }, [history, selectedPortKey]);

  const edgeStats = useMemo(() => {
    let down = 0;
    let mismatch = 0;
    let moved = 0;
    let legacy = 0;
    for (const d of myDevices) {
      const dt = byDeviceId[d.device_id];
      if (dt?.status === 'down') {
        down += 1;
      }
      if (dt?.cableMovedSuspected) {
        moved += 1;
      }
      const dc = classifyEdgeDeviceDuplex(d.speed_mbps, d.duplex);
      if (dc === 'duplex_mismatch') {
        mismatch += 1;
      } else if (dc === 'legacy_10m_half' || dc === 'legacy_10m_full') {
        legacy += 1;
      }
    }
    return { down, mismatch, moved, legacy };
  }, [myDevices, byDeviceId]);

  const filteredDevices = useMemo(() => {
    const q = edgeSearch.trim().toLowerCase();
    return [...myDevices]
      .filter((d) => {
        const dt = byDeviceId[d.device_id];
        const st = dt?.status ?? 'nodata';
        const dc = classifyEdgeDeviceDuplex(d.speed_mbps, d.duplex);
        if (edgeFilter === 'down' && st !== 'down') {
          return false;
        }
        if (edgeFilter === 'mismatch' && dc !== 'duplex_mismatch') {
          return false;
        }
        if (edgeFilter === 'cable_moved' && !dt?.cableMovedSuspected) {
          return false;
        }
        if (edgeFilter === 'legacy_10m' && dc !== 'legacy_10m_half' && dc !== 'legacy_10m_full') {
          return false;
        }
        if (q) {
          const hit =
            d.name.toLowerCase().includes(q) ||
            d.ip.toLowerCase().includes(q) ||
            d.switch_port.toLowerCase().includes(q) ||
            (d.device_type || '').toLowerCase().includes(q);
          if (!hit) {
            return false;
          }
        }
        return true;
      })
      .sort((a, b) => {
        const ta = byDeviceId[a.device_id];
        const tb = byDeviceId[b.device_id];
        const rank = (dev: EdgeDevice, dt?: EdgeDeviceTelemetry) => {
          if (dt?.status === 'down') {
            return 0;
          }
          if (dt?.cableMovedSuspected) {
            return 1;
          }
          if (classifyEdgeDeviceDuplex(dev.speed_mbps, dev.duplex) === 'duplex_mismatch') {
            return 2;
          }
          return 3;
        };
        return (
          rank(a, ta) - rank(b, tb) ||
          a.switch_port.localeCompare(b.switch_port, undefined, { numeric: true })
        );
      });
  }, [myDevices, byDeviceId, edgeFilter, edgeSearch]);

  const drawerClass = css`
    width: 444px;
    max-width: 92vw;
    height: 100%;
    margin-left: auto;
    flex-shrink: 0;
    display: flex;
    flex-direction: column;
    background: ${tokens.surfaceElevated};
    border-left: 1px solid ${tokens.surfaceBorderStrong};
    box-shadow: -8px 0 24px rgba(0, 0, 0, 0.24);
    z-index: 28;
    overflow: hidden;
  `;

  const actionBtnClass = (primary = false) => css`
    display: inline-flex;
    align-items: center;
    gap: 5px;
    height: 27px;
    padding: 0 9px;
    border-radius: 6px;
    font-size: 11px;
    font-weight: 700;
    cursor: pointer;
    text-decoration: none;
    white-space: nowrap;
    border: 1px solid ${primary ? tokens.valeAccent : tokens.surfaceBorderStrong};
    background: ${primary ? tokens.valeAccent : tokens.surfaceBg};
    color: ${primary ? '#ffffff' : tokens.textPrimary};
    transition: all 120ms ease;

    &:hover {
      border-color: ${tokens.valeAccentHover};
      background: ${primary ? tokens.valeAccentHover : tokens.chipBg};
      color: ${primary ? '#ffffff' : tokens.valeAccent};
    }
  `;

  const tabBtnClass = (active: boolean) => css`
    flex: 1;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 5px;
    height: 32px;
    border: none;
    border-bottom: 2px solid ${active ? tokens.valeAccent : 'transparent'};
    background: transparent;
    color: ${active ? tokens.valeAccent : tokens.textSecondary};
    font-size: 11.5px;
    font-weight: ${active ? 800 : 600};
    cursor: pointer;
    transition: color 120ms ease, border-color 120ms ease;

    &:hover {
      color: ${active ? tokens.valeAccent : tokens.textPrimary};
    }
  `;

  const kpiBoxClass = css`
    padding: 7px 9px;
    border-radius: 7px;
    background: ${tokens.surfaceBg};
    border: 1px solid ${tokens.surfaceBorder};
    display: flex;
    flex-direction: column;
    gap: 2px;
  `;

  return (
    <aside
      className={drawerClass}
      aria-label={`Painel lateral do equipamento ${node.label || node.hostname}`}
    >
      {/* Cabeçalho Fixo */}
      <div
        style={{
          padding: '11px 13px 9px',
          borderBottom: `1px solid ${tokens.surfaceBorder}`,
          borderTop: `2px solid ${accent}`,
          display: 'flex',
          flexDirection: 'column',
          gap: 8,
          flexShrink: 0,
        }}
      >
        <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 8 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 9, minWidth: 0 }}>
            {renderRoleIcon(node.role, accent)}
            <div style={{ minWidth: 0 }}>
              <div
                style={{
                  fontSize: 15.5,
                  fontWeight: 800,
                  color: tokens.textPrimary,
                  lineHeight: 1.2,
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  whiteSpace: 'nowrap',
                }}
              >
                {node.label || node.hostname}
              </div>
              <div
                style={{
                  fontSize: 11.5,
                  fontFamily: MONO_FONT,
                  color: tokens.textSecondary,
                  marginTop: 2,
                }}
              >
                {node.ip || 'sem IP'} · {node.ring_id} · {node.role.toUpperCase()}
              </div>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar painel lateral"
            title="Fechar painel lateral (Esc)"
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              width: 26,
              height: 26,
              borderRadius: 6,
              border: `1px solid ${tokens.surfaceBorder}`,
              background: tokens.surfaceBg,
              color: tokens.textSecondary,
              cursor: 'pointer',
              flexShrink: 0,
            }}
          >
            <CloseIcon size={13} />
          </button>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
          <span
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 5,
              padding: '2px 8px',
              borderRadius: 5,
              fontSize: 10.5,
              fontWeight: 800,
              color: accent,
              background: `color-mix(in srgb, ${accent} 14%, transparent)`,
              border: `1px solid color-mix(in srgb, ${accent} 48%, transparent)`,
            }}
          >
            {inMaint ? (
              <WrenchIcon size={12} />
            ) : isProbableCause ? (
              <RootCauseIcon size={12} />
            ) : status === 'down' ? (
              <XCircleIcon size={12} />
            ) : status === 'warning' ? (
              <AlertTriangleIcon size={12} />
            ) : status === 'up' ? (
              <CheckCircleIcon size={12} />
            ) : (
              <HelpCircleIcon size={12} />
            )}
            <span>{statusLabel}{isAck ? ' · ACK' : ''}</span>
          </span>

          <span style={{ fontSize: 11, color: tokens.textMuted, fontFamily: MONO_FONT }}>
            {node.vendor_model || 'Switch Industrial'} · Up {formatUptime(tel?.uptimeSec)}
          </span>
        </div>

        {/* Ações Rápidas do Turno (Copiar Resumo OM + Isolar caminho + Mini-topologia + Dashboard) */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
          <button
            type="button"
            onClick={handleCopyOm}
            className={actionBtnClass(true)}
            title="Copiar resumo de diagnóstico completo"
          >
            {copiedOm ? <CheckCircleIcon size={12} color="#ffffff" /> : <CopyIcon size={12} color="#ffffff" />}
            <span>{copiedOm ? 'Resumo copiado!' : 'Copiar Resumo'}</span>
          </button>

          {canIsolatePath && (
            <button
              type="button"
              onClick={() => onIsolatePath(node.node_id)}
              className={actionBtnClass(false)}
              title="Isolar caminho completo deste equipamento até o Core"
            >
              <RouteIcon size={12} />
              <span>Isolar caminho</span>
            </button>
          )}

          {myDevices.length > 0 && (
            <button
              type="button"
              onClick={() => onOpenEdgeTopology(node.node_id)}
              className={actionBtnClass(false)}
              title="Abrir mini-topologia em estrela deste switch com seus dispositivos de borda"
            >
              <BranchIcon size={12} />
              <span>Mini-topologia ({myDevices.length})</span>
            </button>
          )}

          {resolvedDrilldownHref && (
            <a
              href={resolvedDrilldownHref}
              target="_blank"
              rel="noopener noreferrer"
              className={actionBtnClass(false)}
              title={`Abrir dashboard detalhado de ${node.hostname}`}
            >
              <span>Dashboard</span>
              <ExternalLinkIcon size={11} />
            </a>
          )}
        </div>
      </div>

      {/* Abas do Drawer */}
      <div
        role="tablist"
        aria-label="Seções do equipamento"
        style={{
          display: 'flex',
          borderBottom: `1px solid ${tokens.surfaceBorder}`,
          background: tokens.subHeaderBg,
          flexShrink: 0,
        }}
      >
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'health'}
          className={tabBtnClass(activeTab === 'health')}
          onClick={() => setActiveTab('health')}
        >
          <ChartLineIcon size={12} />
          <span>Saúde & Gráficos</span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'links'}
          className={tabBtnClass(activeTab === 'links')}
          onClick={() => setActiveTab('links')}
        >
          <RouteIcon size={12} />
          <span>Enlaces ({myEdges.length})</span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'edge'}
          className={tabBtnClass(activeTab === 'edge')}
          onClick={() => setActiveTab('edge')}
        >
          <PlugIcon size={12} />
          <span>Borda ({myDevices.length})</span>
        </button>
      </div>

      {/* Corpo Rolável */}
      <div
        style={{
          flex: 1,
          minHeight: 0,
          overflowY: 'auto',
          padding: '10px 12px 14px',
          display: 'flex',
          flexDirection: 'column',
          gap: 10,
        }}
      >
        {activeTab === 'health' && (
          <>
            {isProbableCause && (
              <div
                style={{
                  padding: '7px 9px',
                  borderRadius: 7,
                  fontSize: 11.5,
                  fontWeight: 600,
                  background: `color-mix(in srgb, ${tokens.critical} 12%, transparent)`,
                  border: `1px solid color-mix(in srgb, ${tokens.critical} 45%, transparent)`,
                  color: tokens.critical,
                  display: 'flex',
                  alignItems: 'flex-start',
                  gap: 6,
                }}
              >
                <RootCauseIcon size={14} style={{ marginTop: 1 }} />
                <span>
                  <strong>Causa Provável (RAIZ):</strong> impacto direto em {impactedCount + 1} switch(es) e{' '}
                  {myDevices.length} ativo(s) de borda vinculados.
                </span>
              </div>
            )}

            {impactedByNode && (
              <div
                style={{
                  padding: '7px 9px',
                  borderRadius: 7,
                  fontSize: 11.5,
                  fontWeight: 600,
                  background: `color-mix(in srgb, ${tokens.warning} 12%, transparent)`,
                  border: `1px solid color-mix(in srgb, ${tokens.warning} 45%, transparent)`,
                  color: tokens.warning,
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 8,
                }}
              >
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                  <ArrowDownRightIcon size={14} />
                  <span>
                    Impactado a jusante por{' '}
                    <strong>{impactedByNode.label || impactedByNode.hostname}</strong>
                  </span>
                </span>
                <button
                  type="button"
                  onClick={() => onSelectSwitch(impactedByNode.node_id)}
                  style={{
                    padding: '2px 7px',
                    borderRadius: 4,
                    fontSize: 10.5,
                    fontWeight: 700,
                    background: tokens.surfaceElevated,
                    border: `1px solid ${tokens.warningBorder}`,
                    color: tokens.warning,
                    cursor: 'pointer',
                  }}
                >
                  Ir para raiz
                </button>
              </div>
            )}

            {openRingRisk && (
              <div
                style={{
                  padding: '7px 9px',
                  borderRadius: 7,
                  fontSize: 11,
                  fontWeight: 600,
                  background: `color-mix(in srgb, ${tokens.warning} 10%, transparent)`,
                  border: `1px dashed color-mix(in srgb, ${tokens.warning} 48%, transparent)`,
                  color: tokens.warning,
                  display: 'flex',
                  alignItems: 'flex-start',
                  gap: 6,
                }}
              >
                <AlertTriangleIcon size={13} style={{ marginTop: 1 }} />
                <span>
                  <strong>{openRingRisk.ringId} Aberto:</strong> 2ª falha em{' '}
                  <span style={{ fontFamily: MONO_FONT }}>{openRingRisk.criticalNextEdgeLabel}</span> isolará
                  até {openRingRisk.maxIsolatedSwitches} switch(es) e {openRingRisk.maxIsolatedEdgeDevices}{' '}
                  ativo(s) de borda.
                </span>
              </div>
            )}

            {/* 6 KPI Cards Completos de Saúde — Rádio RF prioriza RSSI/SNR; Switch prioriza CPU/Mem/Temp/L1 */}
            {node.role === 'radio' ? (
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 6 }}>
                <div className={kpiBoxClass}>
                  <span style={{ fontSize: 9.5, fontWeight: 700, color: tokens.textMuted, textTransform: 'uppercase' }}>
                    Sinal RF (RSSI)
                  </span>
                  <span
                    style={{
                      fontSize: 13,
                      fontWeight: 800,
                      fontFamily: MONO_FONT,
                      color:
                        tel?.rfRssi !== undefined && tel.rfRssi <= -80
                          ? tokens.critical
                          : tel?.rfRssi !== undefined && tel.rfRssi <= -72
                          ? tokens.warning
                          : tokens.valeAccent,
                    }}
                  >
                    {tel?.rfRssi !== undefined ? `${tel.rfRssi.toFixed(1)} dBm` : 'N/D'}
                  </span>
                </div>

                <div className={kpiBoxClass}>
                  <span style={{ fontSize: 9.5, fontWeight: 700, color: tokens.textMuted, textTransform: 'uppercase' }}>
                    Qualidade RF (SNR)
                  </span>
                  <span
                    style={{
                      fontSize: 13,
                      fontWeight: 800,
                      fontFamily: MONO_FONT,
                      color:
                        tel?.rfSnr !== undefined && tel.rfSnr < 12
                          ? tokens.critical
                          : tel?.rfSnr !== undefined && tel.rfSnr < 18
                          ? tokens.warning
                          : tokens.textPrimary,
                    }}
                  >
                    {tel?.rfSnr !== undefined ? `${tel.rfSnr.toFixed(1)} dB` : 'N/D'}
                  </span>
                </div>

                <div className={kpiBoxClass}>
                  <span style={{ fontSize: 9.5, fontWeight: 700, color: tokens.textMuted, textTransform: 'uppercase' }}>
                    Ping ICMP / Perda
                  </span>
                  <span
                    style={{
                      fontSize: 12.5,
                      fontWeight: 800,
                      fontFamily: MONO_FONT,
                      color: tel?.icmpPing === 0 ? tokens.critical : tokens.textPrimary,
                    }}
                  >
                    {tel?.icmpPing === 0 ? 'DOWN (0)' : tel?.icmpPing !== undefined ? 'UP (1)' : 'N/D'}
                    {' · '}
                    <span style={{ color: (tel?.icmpLoss ?? 0) > 0 ? tokens.warning : tokens.textSecondary }}>
                      {tel?.icmpLoss !== undefined ? `${tel.icmpLoss.toFixed(0)}% perda` : '—'}
                    </span>
                  </span>
                </div>

                <div className={kpiBoxClass}>
                  <span style={{ fontSize: 9.5, fontWeight: 700, color: tokens.textMuted, textTransform: 'uppercase' }}>
                    Latência RTT
                  </span>
                  <span style={{ fontSize: 12.5, fontWeight: 800, fontFamily: MONO_FONT, color: tokens.textPrimary }}>
                    {tel?.icmpSec !== undefined ? `${(tel.icmpSec * 1000).toFixed(1)} ms` : '—'}
                  </span>
                </div>

                <div className={kpiBoxClass}>
                  <span style={{ fontSize: 9.5, fontWeight: 700, color: tokens.textMuted, textTransform: 'uppercase' }}>
                    SNMP & Uptime
                  </span>
                  <span style={{ fontSize: 12, fontWeight: 800, fontFamily: MONO_FONT, color: tokens.textPrimary }}>
                    {tel?.snmpAvailable === 0 ? 'SNMP Indisp.' : 'SNMP OK'} · {formatUptime(tel?.uptimeSec)}
                  </span>
                </div>

                <div className={kpiBoxClass}>
                  <span style={{ fontSize: 9.5, fontWeight: 700, color: tokens.textMuted, textTransform: 'uppercase' }}>
                    Erros L1 / Temp
                  </span>
                  <span
                    style={{
                      fontSize: 12,
                      fontWeight: 800,
                      fontFamily: MONO_FONT,
                      color:
                        switchL1Summary.totalErrors > 0 || (tel?.temperature ?? 0) >= 65
                          ? tokens.warning
                          : tokens.textPrimary,
                    }}
                  >
                    CRC {switchL1Summary.totalErrors}
                    {tel?.temperature !== undefined ? ` · ${tel.temperature.toFixed(0)} °C` : ''}
                  </span>
                </div>
              </div>
            ) : (
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 6 }}>
              <div className={kpiBoxClass}>
                <span style={{ fontSize: 9.5, fontWeight: 700, color: tokens.textMuted, textTransform: 'uppercase' }}>
                  Ping ICMP / Perda
                </span>
                <span
                  style={{
                    fontSize: 12.5,
                    fontWeight: 800,
                    fontFamily: MONO_FONT,
                    color: tel?.icmpPing === 0 ? tokens.critical : tokens.textPrimary,
                  }}
                >
                  {tel?.icmpPing === 0 ? 'DOWN (0)' : tel?.icmpPing !== undefined ? 'UP (1)' : 'N/D'}
                  {' · '}
                  <span style={{ color: (tel?.icmpLoss ?? 0) > 0 ? tokens.warning : tokens.textSecondary }}>
                    {tel?.icmpLoss !== undefined ? `${tel.icmpLoss.toFixed(0)}% perda` : '—'}
                  </span>
                </span>
              </div>

              <div className={kpiBoxClass}>
                <span style={{ fontSize: 9.5, fontWeight: 700, color: tokens.textMuted, textTransform: 'uppercase' }}>
                  Latência RTT
                </span>
                <span style={{ fontSize: 12.5, fontWeight: 800, fontFamily: MONO_FONT, color: tokens.textPrimary }}>
                  {tel?.icmpSec !== undefined ? `${(tel.icmpSec * 1000).toFixed(1)} ms` : '—'}
                </span>
              </div>

              <div className={kpiBoxClass}>
                <span style={{ fontSize: 9.5, fontWeight: 700, color: tokens.textMuted, textTransform: 'uppercase' }}>
                  CPU / Memória
                </span>
                <span style={{ fontSize: 12.5, fontWeight: 800, fontFamily: MONO_FONT, color: tokens.textPrimary }}>
                  {tel?.cpuUtil !== undefined ? `${tel.cpuUtil.toFixed(0)}%` : '—'}
                  {' / '}
                  {tel?.memUtil !== undefined ? `${tel.memUtil.toFixed(0)}%` : '—'}
                </span>
              </div>

              <div className={kpiBoxClass}>
                <span style={{ fontSize: 9.5, fontWeight: 700, color: tokens.textMuted, textTransform: 'uppercase' }}>
                  Temperatura
                </span>
                <span
                  style={{
                    fontSize: 12.5,
                    fontWeight: 800,
                    fontFamily: MONO_FONT,
                    color: (tel?.temperature ?? 0) >= 65 ? tokens.warning : tokens.textPrimary,
                  }}
                >
                  {tel?.temperature !== undefined ? `${tel.temperature.toFixed(0)} °C` : '—'}
                </span>
              </div>

              <div className={kpiBoxClass}>
                <span style={{ fontSize: 9.5, fontWeight: 700, color: tokens.textMuted, textTransform: 'uppercase' }}>
                  SNMP & Uptime
                </span>
                <span style={{ fontSize: 12, fontWeight: 800, fontFamily: MONO_FONT, color: tokens.textPrimary }}>
                  {tel?.snmpAvailable === 0 ? 'SNMP Indisp.' : 'SNMP OK'} · {formatUptime(tel?.uptimeSec)}
                </span>
              </div>

              <div className={kpiBoxClass}>
                <span style={{ fontSize: 9.5, fontWeight: 700, color: tokens.textMuted, textTransform: 'uppercase' }}>
                  {tel?.rfRssi !== undefined ? 'Sinal RF (RSSI/SNR)' : 'Saúde L1 & REP'}
                </span>
                <span
                  style={{
                    fontSize: 12,
                    fontWeight: 800,
                    fontFamily: MONO_FONT,
                    color:
                      switchL1Summary.halfDuplexLinks > 0
                        ? tokens.critical
                        : switchL1Summary.totalErrors > 0
                        ? tokens.warning
                        : tokens.textPrimary,
                  }}
                >
                  {tel?.rfRssi !== undefined
                    ? `${tel.rfRssi} dBm / ${tel.rfSnr ?? '—'} dB`
                    : `CRC ${switchL1Summary.totalErrors}${
                        switchL1Summary.halfDuplexLinks > 0
                          ? ` · ${switchL1Summary.halfDuplexLinks} Half`
                          : repAltPorts.length > 0
                          ? ` · REP ${repAltPorts.join(',')}`
                          : ''
                      }`}
                </span>
              </div>
            </div>
            )}

            <div
              style={{
                padding: '7px 9px',
                borderRadius: 7,
                background: tokens.surfaceBg,
                border: `1px solid ${tokens.surfaceBorder}`,
                display: 'flex',
                flexDirection: 'column',
                gap: 3,
                fontSize: 10.5,
              }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
                <span style={{ color: tokens.textMuted }}>Host Zabbix / Match:</span>
                <span style={{ fontFamily: MONO_FONT, fontWeight: 700, color: tokens.textPrimary }}>
                  {node.hostname} ({tel?.matchedBy ? `via ${tel.matchedBy}` : 'sem série'})
                </span>
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
                <span style={{ color: tokens.textMuted }}>Enlaces / Ativos Borda:</span>
                <span style={{ fontFamily: MONO_FONT, fontWeight: 700, color: tokens.textPrimary }}>
                  {myEdges.length} enlaces · {myDevices.length} ativos ({edgeStats.down} fora)
                </span>
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
                <span style={{ color: tokens.textMuted }}>Baseline / Revisão:</span>
                <span
                  style={{
                    fontWeight: 700,
                    color: node.review_status === 'pending' ? tokens.warning : tokens.textSecondary,
                  }}
                >
                  {node.review_status === 'pending' ? 'Revisão Pendente (Novo)' : 'Topologia Confirmada'}
                  {lastUpdatedMs
                    ? ` · ${new Date(lastUpdatedMs).toTimeString().slice(0, 8)}`
                    : ''}
                </span>
              </div>
            </div>

            {/* Seletor de Interface para o Gráfico de Tráfego */}
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
              <span style={{ fontSize: 10.5, fontWeight: 700, color: tokens.textSecondary }}>
                Gráficos Temporais (uPlot)
              </span>
              <span style={{ fontSize: 10, color: tokens.textMuted, fontFamily: MONO_FONT }}>
                {loadingHistory
                  ? 'Consultando host...'
                  : history?.source === 'ondemand_datasource'
                  ? 'Zabbix sob demanda (1 host)'
                  : history?.source === 'simulated'
                  ? 'Telemetria Lab'
                  : history?.source === 'panel_series'
                  ? 'Série ativa do painel'
                  : 'Sem histórico'}
              </span>
            </div>

            <DrawerUplotChart
              title="Latência ICMP & Perda"
              unitLabel="ms / %"
              tokens={tokens}
              minY={0}
              formatValue={(v) => `${v.toFixed(1)}`}
              series={[
                { label: 'RTT (ms)', color: tokens.valeAccent, points: history?.rttMs ?? [], fillOpacity: 0.18 },
                {
                  label: 'Perda (%)',
                  color: tokens.critical,
                  points: history?.lossPct ?? [],
                  fillOpacity: 0.12,
                  stepped: true,
                },
              ]}
            />

            {node.role === 'radio' ? (
              <DrawerUplotChart
                title="Sinal RF — RSSI & SNR"
                unitLabel="dBm / dB"
                tokens={tokens}
                formatValue={(v) => `${v.toFixed(1)}`}
                series={[
                  {
                    label: 'RSSI (dBm)',
                    color: '#38BDF8',
                    points: history?.rfRssiDbm ?? [],
                    fillOpacity: 0.18,
                  },
                  {
                    label: 'SNR (dB)',
                    color: tokens.valeAccent,
                    points: history?.rfSnrDb ?? [],
                    fillOpacity: 0.14,
                  },
                ]}
              />
            ) : (
              <DrawerUplotChart
                title="CPU & Temperatura"
                unitLabel="% / °C"
                tokens={tokens}
                minY={0}
                maxY={100}
                formatValue={(v) => `${v.toFixed(0)}`}
                series={[
                  { label: 'CPU %', color: '#38BDF8', points: history?.cpuPct ?? [], fillOpacity: 0.18 },
                  { label: 'Temp °C', color: tokens.warning, points: history?.tempC ?? [], fillOpacity: 0.08 },
                ]}
              />
            )}

            <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
              {portOptions.length > 1 && (
                <select
                  aria-label="Selecionar interface para gráfico de tráfego"
                  value={selectedPortKey}
                  onChange={(e) => setSelectedPortKey(e.target.value)}
                  style={{
                    height: 26,
                    padding: '0 8px',
                    borderRadius: 6,
                    fontSize: 11,
                    fontFamily: MONO_FONT,
                    background: tokens.surfaceBg,
                    color: tokens.textPrimary,
                    border: `1px solid ${tokens.surfaceBorderStrong}`,
                    outline: 'none',
                  }}
                >
                  {portOptions.map((opt) => (
                    <option key={opt.key} value={opt.key}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              )}

              <DrawerUplotChart
                title="Tráfego RX / TX"
                unitLabel="bps"
                tokens={tokens}
                minY={0}
                formatValue={formatBpsAxis}
                series={[
                  { label: 'RX', color: tokens.valeAccent, points: activeTrafficSeries.rx, fillOpacity: 0.2 },
                  { label: 'TX', color: '#818CF8', points: activeTrafficSeries.tx, fillOpacity: 0.12 },
                ]}
              />
            </div>
          </>
        )}

        {activeTab === 'links' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            {myEdges.length === 0 ? (
              <div style={{ fontSize: 11.5, color: tokens.textMuted, padding: 12, textAlign: 'center' }}>
                Nenhum enlace de infraestrutura vinculado a este equipamento.
              </div>
            ) : (
              myEdges.map((e) => {
                const isSrc = e.source_id === node.node_id;
                const localPort = (isSrc ? e.source_port : e.target_port) || '?';
                const peerId = isSrc ? e.target_id : e.source_id;
                const peerPort = (isSrc ? e.target_port : e.source_port) || '?';
                const peerNode = nodeMap.get(peerId);
                const eTel = byEdgeId[e.edge_id];
                const eStatus = eTel?.status ?? (e.is_blocked ? 'blocked' : 'nodata');
                const isRep = eStatus === 'blocked' || e.is_blocked;
                const linkAccent = isRep
                  ? tokens.blocked
                  : eStatus === 'down'
                  ? tokens.critical
                  : eStatus === 'warning' || eTel?.hasL1Error
                  ? tokens.warning
                  : eStatus === 'up'
                  ? tokens.ok
                  : tokens.nodata;

                return (
                  <div
                    key={e.edge_id}
                    style={{
                      padding: '8px 10px',
                      borderRadius: 7,
                      background: tokens.surfaceBg,
                      border: `1px ${isRep ? 'dashed' : 'solid'} ${
                        eStatus === 'down' || eTel?.hasL1Error
                          ? `color-mix(in srgb, ${linkAccent} 55%, ${tokens.surfaceBorder})`
                          : tokens.surfaceBorder
                      }`,
                      display: 'flex',
                      flexDirection: 'column',
                      gap: 4,
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                      <span
                        style={{
                          fontSize: 12,
                          fontWeight: 800,
                          fontFamily: MONO_FONT,
                          color: tokens.textPrimary,
                        }}
                      >
                        {localPort} ↔ {peerPort}
                      </span>

                      <span
                        style={{
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: 4,
                          fontSize: 10.5,
                          fontWeight: 800,
                          color: linkAccent,
                        }}
                      >
                        {isRep ? (
                          <LockIcon size={11} />
                        ) : eStatus === 'down' ? (
                          <XCircleIcon size={11} />
                        ) : e.is_rf ? (
                          <SignalIcon size={11} />
                        ) : eTel?.hasL1Error ? (
                          <AlertTriangleIcon size={11} />
                        ) : (
                          <CheckCircleIcon size={11} />
                        )}
                        <span>
                          {isRep
                            ? 'REP ALT'
                            : eStatus === 'down'
                            ? 'FORA'
                            : eTel?.isHalfDuplex
                            ? 'HALF-DUPLEX'
                            : eTel?.hasL1Error
                            ? 'ERRO L1'
                            : eStatus === 'up'
                            ? 'OK'
                            : 'N/D'}
                        </span>
                      </span>
                    </div>

                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                      <button
                        type="button"
                        onClick={() => onSelectSwitch(peerId)}
                        title="Inspecionar equipamento vizinho"
                        style={{
                          background: 'transparent',
                          border: 'none',
                          padding: 0,
                          fontSize: 11.5,
                          fontWeight: 700,
                          color: tokens.valeAccent,
                          cursor: 'pointer',
                          textAlign: 'left',
                        }}
                      >
                        → {peerNode?.label || peerId} ({peerNode?.ip || '—'})
                      </button>

                      <span style={{ fontSize: 10.5, fontFamily: MONO_FONT, color: tokens.textMuted }}>
                        {e.speed_mbps || 1000}M · {e.media_type}
                      </span>
                    </div>

                    {(eTel?.rxBps !== undefined || eTel?.txBps !== undefined || (eTel?.totalErrors ?? 0) > 0) && (
                      <div
                        style={{
                          fontSize: 10.5,
                          fontFamily: MONO_FONT,
                          color: tokens.textSecondary,
                          display: 'flex',
                          justifyContent: 'space-between',
                        }}
                      >
                        <span>
                          RX {formatEdgeBps(eTel?.rxBps)} · TX {formatEdgeBps(eTel?.txBps)}
                          {eTel?.trafficFromPeerFallback ? ' (via ponta remota)' : ''}
                        </span>
                        {(eTel?.totalErrors ?? 0) > 0 && (
                          <span style={{ color: tokens.warning, fontWeight: 700 }}>
                            CRC/Err: {eTel?.totalErrors}
                          </span>
                        )}
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </div>
        )}

        {activeTab === 'edge' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {myDevices.length === 0 ? (
              <div style={{ fontSize: 11.5, color: tokens.textMuted, padding: 12, textAlign: 'center' }}>
                Nenhum dispositivo de borda cadastrado neste switch (ex.: switch Core/Backbone ou Zona Safety).
              </div>
            ) : (
              <>
                <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                  <div style={{ position: 'relative', flex: 1, display: 'flex', alignItems: 'center' }}>
                    <SearchIcon
                      size={12}
                      color={tokens.textMuted}
                      style={{ position: 'absolute', left: 8, pointerEvents: 'none' }}
                    />
                    <input
                      type="text"
                      value={edgeSearch}
                      onChange={(e) => setEdgeSearch(e.target.value)}
                      onKeyDown={(e) => e.stopPropagation()}
                      placeholder="Pesquisar ativo, IP, porta..."
                      aria-label="Pesquisar dispositivos de borda no painel lateral"
                      style={{
                        width: '100%',
                        height: 27,
                        padding: edgeSearch ? '0 24px 0 26px' : '0 8px 0 26px',
                        borderRadius: 6,
                        fontSize: 11.5,
                        border: `1px solid ${edgeSearch ? tokens.valeAccent : tokens.surfaceBorderStrong}`,
                        background: tokens.surfaceBg,
                        color: tokens.textPrimary,
                        outline: 'none',
                      }}
                    />
                    {edgeSearch && (
                      <button
                        type="button"
                        onClick={() => setEdgeSearch('')}
                        aria-label="Limpar pesquisa de borda"
                        style={{
                          position: 'absolute',
                          right: 5,
                          background: 'transparent',
                          border: 'none',
                          padding: 0,
                          color: tokens.textMuted,
                          cursor: 'pointer',
                        }}
                      >
                        <CloseIcon size={11} />
                      </button>
                    )}
                  </div>

                  <button
                    type="button"
                    onClick={() => onOpenEdgeTopology(node.node_id)}
                    className={actionBtnClass(false)}
                    title="Ver mini-topologia em estrela no canvas"
                  >
                    <BranchIcon size={11} />
                    <span>Estrela</span>
                  </button>
                </div>

                {(edgeStats.down > 0 ||
                  edgeStats.mismatch > 0 ||
                  edgeStats.moved > 0 ||
                  edgeStats.legacy > 0) && (
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }}>
                    <button
                      type="button"
                      onClick={() => setEdgeFilter('all')}
                      style={{
                        padding: '2px 7px',
                        borderRadius: 999,
                        fontSize: 10.5,
                        fontWeight: 700,
                        cursor: 'pointer',
                        border: `1px solid ${
                          edgeFilter === 'all' ? tokens.valeAccent : tokens.surfaceBorderStrong
                        }`,
                        background: tokens.surfaceBg,
                        color: edgeFilter === 'all' ? tokens.valeAccent : tokens.textSecondary,
                      }}
                    >
                      Todos ({myDevices.length})
                    </button>
                    {edgeStats.down > 0 && (
                      <button
                        type="button"
                        onClick={() => setEdgeFilter((p) => (p === 'down' ? 'all' : 'down'))}
                        style={{
                          padding: '2px 7px',
                          borderRadius: 999,
                          fontSize: 10.5,
                          fontWeight: 700,
                          cursor: 'pointer',
                          border: `1px solid ${tokens.critical}`,
                          background:
                            edgeFilter === 'down'
                              ? `color-mix(in srgb, ${tokens.critical} 16%, transparent)`
                              : tokens.surfaceBg,
                          color: tokens.critical,
                        }}
                      >
                        Fora ({edgeStats.down})
                      </button>
                    )}
                    {edgeStats.mismatch > 0 && (
                      <button
                        type="button"
                        onClick={() => setEdgeFilter((p) => (p === 'mismatch' ? 'all' : 'mismatch'))}
                        style={{
                          padding: '2px 7px',
                          borderRadius: 999,
                          fontSize: 10.5,
                          fontWeight: 700,
                          cursor: 'pointer',
                          border: `1px solid ${tokens.critical}`,
                          background:
                            edgeFilter === 'mismatch'
                              ? `color-mix(in srgb, ${tokens.critical} 16%, transparent)`
                              : tokens.surfaceBg,
                          color: tokens.critical,
                        }}
                      >
                        100M Half ({edgeStats.mismatch})
                      </button>
                    )}
                    {edgeStats.moved > 0 && (
                      <button
                        type="button"
                        onClick={() => setEdgeFilter((p) => (p === 'cable_moved' ? 'all' : 'cable_moved'))}
                        style={{
                          padding: '2px 7px',
                          borderRadius: 999,
                          fontSize: 10.5,
                          fontWeight: 700,
                          cursor: 'pointer',
                          border: `1px solid ${tokens.warning}`,
                          background:
                            edgeFilter === 'cable_moved'
                              ? `color-mix(in srgb, ${tokens.warning} 16%, transparent)`
                              : tokens.surfaceBg,
                          color: tokens.warning,
                        }}
                      >
                        Cabo movido? ({edgeStats.moved})
                      </button>
                    )}
                    {edgeStats.legacy > 0 && (
                      <button
                        type="button"
                        onClick={() => setEdgeFilter((p) => (p === 'legacy_10m' ? 'all' : 'legacy_10m'))}
                        style={{
                          padding: '2px 7px',
                          borderRadius: 999,
                          fontSize: 10.5,
                          fontWeight: 700,
                          cursor: 'pointer',
                          border: `1px solid ${tokens.surfaceBorderStrong}`,
                          background: tokens.surfaceBg,
                          color: tokens.textSecondary,
                        }}
                      >
                        10M Legado ({edgeStats.legacy})
                      </button>
                    )}
                  </div>
                )}

                <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
                  {filteredDevices.map((dev) => {
                    const dt = byDeviceId[dev.device_id];
                    const st = dt?.status ?? 'nodata';
                    const dc = classifyEdgeDeviceDuplex(dev.speed_mbps, dev.duplex);
                    const isMismatch = dc === 'duplex_mismatch';
                    const isLegacy = dc === 'legacy_10m_half' || dc === 'legacy_10m_full';
                    const stColor =
                      st === 'down'
                        ? tokens.critical
                        : st === 'up'
                        ? tokens.ok
                        : st === 'warning'
                        ? tokens.warning
                        : tokens.nodata;

                    return (
                      <div
                        key={dev.device_id}
                        onClick={
                          onSelectEdgeDevice
                            ? () => onSelectEdgeDevice(dev.device_id)
                            : undefined
                        }
                        title={
                          onSelectEdgeDevice
                            ? `Abrir métricas e gráficos de ${dev.name} no painel lateral`
                            : undefined
                        }
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          gap: 8,
                          padding: '6px 8px',
                          borderRadius: 6,
                          background: tokens.surfaceBg,
                          border: `1px solid ${
                            st === 'down' || isMismatch
                              ? `color-mix(in srgb, ${tokens.critical} 48%, ${tokens.surfaceBorder})`
                              : dt?.cableMovedSuspected
                              ? `color-mix(in srgb, ${tokens.warning} 48%, ${tokens.surfaceBorder})`
                              : tokens.surfaceBorder
                          }`,
                          cursor: onSelectEdgeDevice ? 'pointer' : 'default',
                        }}
                      >
                        <div style={{ display: 'flex', alignItems: 'center', gap: 7, minWidth: 0, flex: 1 }}>
                          {st === 'down' ? (
                            <XCircleIcon size={14} color={stColor} />
                          ) : st === 'up' ? (
                            <CheckCircleIcon size={14} color={stColor} />
                          ) : (
                            <HelpCircleIcon size={14} color={stColor} />
                          )}
                          <div style={{ minWidth: 0, flex: 1 }}>
                            <div
                              style={{
                                fontSize: 11.5,
                                fontWeight: 700,
                                color: tokens.textPrimary,
                                overflow: 'hidden',
                                textOverflow: 'ellipsis',
                                whiteSpace: 'nowrap',
                              }}
                            >
                              {dev.name}
                            </div>
                            <div style={{ fontSize: 10.5, fontFamily: MONO_FONT, color: tokens.textSecondary }}>
                              {dev.ip || 'sem IP'} · {dev.device_type || 'Borda'}
                            </div>
                          </div>
                        </div>

                        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: 2 }}>
                          <span
                            style={{
                              fontSize: 10.5,
                              fontWeight: 700,
                              fontFamily: MONO_FONT,
                              padding: '1px 6px',
                              borderRadius: 4,
                              background: tokens.chipBg,
                              border: `1px solid ${tokens.chipBorder}`,
                              color: tokens.textPrimary,
                            }}
                          >
                            {dev.switch_port || 'porta?'}
                          </span>
                          {isMismatch ? (
                            <span style={{ fontSize: 9.5, fontWeight: 800, color: tokens.critical }}>
                              100M Half · Mismatch
                            </span>
                          ) : dt?.cableMovedSuspected ? (
                            <span style={{ fontSize: 9.5, fontWeight: 800, color: tokens.warning }}>
                              Cabo movido?
                            </span>
                          ) : isLegacy ? (
                            <span style={{ fontSize: 9.5, fontWeight: 700, color: tokens.textMuted }}>
                              10M · Legado
                            </span>
                          ) : (
                            <span style={{ fontSize: 9.5, fontFamily: MONO_FONT, color: tokens.textMuted }}>
                              <EdgeDeviceIcon size={10} /> {dev.speed_mbps > 0 ? `${dev.speed_mbps}M` : 'OK'}
                            </span>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </>
            )}
          </div>
        )}
      </div>
    </aside>
  );
};

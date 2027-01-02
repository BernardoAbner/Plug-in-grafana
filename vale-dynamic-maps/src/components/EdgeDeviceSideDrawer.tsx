import React, { useCallback, useEffect, useMemo, useState } from 'react';
import type { PanelData } from '@grafana/data';
import { css } from '@emotion/css';
import {
  EdgeDevice,
  EdgeDeviceTelemetry,
  SimulationPreset,
  SwitchTelemetry,
  TopologyNode,
  ZabbixPatternOptions,
} from '../types';
import { TopologyThemeTokens } from '../theme/tokens';
import { formatEdgeBps } from '../utils/edgeLabelLayout';
import { resolveDeviceTypeProfile } from '../utils/deviceMetricProfiles';
import { buildEdgeDeviceOmSummary } from '../utils/omSummaryBuilder';
import { classifyEdgeDeviceDuplex } from '../utils/searchMatcher';
import {
  EdgeDeviceHistoryBundle,
  fetchOnDemandEdgeDeviceHistory,
} from '../utils/zabbixHistoryFetcher';
import { DrawerUplotChart } from './DrawerUplotChart';
import {
  AlertTriangleIcon,
  ArrowLeftIcon,
  BranchIcon,
  CheckCircleIcon,
  CloseIcon,
  CopyIcon,
  EdgeDeviceIcon,
  HelpCircleIcon,
  WrenchIcon,
  XCircleIcon,
} from './icons/TopologyIcons';

interface EdgeDeviceSideDrawerProps {
  salaId: string;
  device: EdgeDevice;
  parentNode?: TopologyNode;
  deviceTelemetry?: EdgeDeviceTelemetry;
  parentTelemetry?: SwitchTelemetry;
  panelData: PanelData;
  zabbixPatterns?: Partial<ZabbixPatternOptions>;
  simulationPreset?: SimulationPreset;
  edgeDeviceGroupFilter?: string;
  edgeDeviceProfilesJson?: string;
  tokens: TopologyThemeTokens;
  isEdgeTopologyActive: boolean;
  onInspectParentSwitch: (parentNodeId: string) => void;
  onOpenEdgeTopology: (parentNodeId: string) => void;
  onClose: () => void;
}

const MONO_FONT = 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';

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

function inferCollectionZoneLabel(device: EdgeDevice, tel?: EdgeDeviceTelemetry): string {
  const nameUpper = `${device.name} ${device.device_type}`.toUpperCase();
  if (nameUpper.includes('SAFETY') || nameUpper.includes('SIS')) {
    return 'Zona D — Safety / SIS (Isolamento sem polling ativo)';
  }
  const dupClass = classifyEdgeDeviceDuplex(device.speed_mbps, device.duplex);
  if (
    (dupClass === 'legacy_10m_half' || dupClass === 'legacy_10m_full') &&
    tel?.icmpPing === undefined
  ) {
    return 'Zona C — Escravo 1:1 Legado (Saúde via porta do switch)';
  }
  return 'Zona B — Borda IP / Ativo Monitorado (ICMP + Cascata)';
}

async function copyTextToClipboard(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // fallback abaixo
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

export const EdgeDeviceSideDrawer: React.FC<EdgeDeviceSideDrawerProps> = ({
  salaId,
  device,
  parentNode,
  deviceTelemetry: tel,
  parentTelemetry,
  panelData,
  zabbixPatterns,
  simulationPreset,
  edgeDeviceGroupFilter,
  edgeDeviceProfilesJson,
  tokens,
  isEdgeTopologyActive,
  onInspectParentSwitch,
  onOpenEdgeTopology,
  onClose,
}) => {
  const [historyState, setHistoryState] = useState<{
    deviceId: string;
    data: EdgeDeviceHistoryBundle | null;
  }>({ deviceId: '', data: null });
  const [copiedOm, setCopiedOm] = useState<boolean>(false);
  const [prevDeviceId, setPrevDeviceId] = useState<string>(device.device_id);
  if (prevDeviceId !== device.device_id) {
    setPrevDeviceId(device.device_id);
    setCopiedOm(false);
  }
  const history = historyState.deviceId === device.device_id ? historyState.data : null;
  const loadingHistory = historyState.deviceId !== device.device_id;

  const status = tel?.status ?? 'nodata';
  const inMaint = Boolean(tel?.inMaintenance || device.in_maintenance);
  const isAck = Boolean(tel?.acknowledged || device.acknowledged);
  const activeProblems = tel?.activeProblems ?? [];
  const hasCritTrigger = activeProblems.some((p) => p.severity >= 4);
  const hasWarnTrigger = activeProblems.some((p) => p.severity >= 2);
  const dupClass = classifyEdgeDeviceDuplex(device.speed_mbps, device.duplex);
  const isMismatch = hasCritTrigger;
  const isLegacy10m = dupClass === 'legacy_10m_half' || dupClass === 'legacy_10m_full';
  const isCableMoved = Boolean(tel?.cableMovedSuspected);

  const deviceProfile = useMemo(
    () => resolveDeviceTypeProfile(device.device_type, edgeDeviceProfilesJson),
    [device.device_type, edgeDeviceProfilesJson]
  );

  useEffect(() => {
    let cancelled = false;

    fetchOnDemandEdgeDeviceHistory({
      device,
      parentNode,
      panelData,
      telemetry: tel,
      patterns: zabbixPatterns,
      simulationPreset,
      edgeDeviceGroupFilter,
      edgeDeviceProfilesJson,
    })
      .then((res) => {
        if (!cancelled) {
          setHistoryState({ deviceId: device.device_id, data: res });
        }
      })
      .catch(() => {
        if (!cancelled) {
          setHistoryState({ deviceId: device.device_id, data: null });
        }
      });

    return () => {
      cancelled = true;
    };
  }, [
    device,
    parentNode,
    panelData,
    tel,
    zabbixPatterns,
    simulationPreset,
    edgeDeviceGroupFilter,
    edgeDeviceProfilesJson,
  ]);

  const handleCopyOm = useCallback(async () => {
    const summary = buildEdgeDeviceOmSummary({
      salaId,
      device,
      parentNode,
      deviceTelemetry: tel,
      parentTelemetry,
    });
    const ok = await copyTextToClipboard(summary);
    if (ok) {
      setCopiedOm(true);
      window.setTimeout(() => setCopiedOm(false), 2600);
    }
  }, [salaId, device, parentNode, tel, parentTelemetry]);

  const accent = inMaint
    ? tokens.blocked
    : status === 'down' || hasCritTrigger
    ? tokens.critical
    : status === 'warning' || isCableMoved || hasWarnTrigger
    ? tokens.warning
    : status === 'up'
    ? tokens.ok
    : tokens.nodata;

  const statusLabel = inMaint
    ? 'EM MANUTENÇÃO (OM)'
    : status === 'down'
    ? 'FORA (OFFLINE)'
    : hasCritTrigger
    ? `TRIGGER CRÍTICA ZABBIX (${activeProblems.length})`
    : isCableMoved
    ? 'ALERTA L2/L3 (CABO MOVIDO?)'
    : hasWarnTrigger
    ? `ALERTA ZABBIX (${activeProblems.length})`
    : status === 'warning'
    ? 'ALERTA / DEGRADAÇÃO'
    : status === 'up'
    ? 'OPERACIONAL (OK)'
    : 'SEM DADOS';

  const zoneLabel = useMemo(() => inferCollectionZoneLabel(device, tel), [device, tel]);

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
      aria-label={`Painel lateral do dispositivo de borda ${device.name}`}
    >
      {/* Cabeçalho Fixo no Lado Direito */}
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
            <EdgeDeviceIcon size={22} color={accent} />
            <div style={{ minWidth: 0 }}>
              <div
                style={{
                  fontSize: 15,
                  fontWeight: 800,
                  color: tokens.textPrimary,
                  lineHeight: 1.2,
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  whiteSpace: 'nowrap',
                }}
                title={device.name}
              >
                {device.name}
              </div>
              <div
                style={{
                  fontSize: 11.5,
                  fontFamily: MONO_FONT,
                  color: tokens.textSecondary,
                  marginTop: 2,
                }}
              >
                {device.ip || 'sem IP'} · {device.device_type || 'ot_borda'} · Porta{' '}
                {device.switch_port || '?'}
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
          <div style={{ display: 'inline-flex', alignItems: 'center', gap: 5, flexWrap: 'wrap' }}>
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
              ) : status === 'down' || isMismatch ? (
                <XCircleIcon size={12} />
              ) : status === 'warning' || isCableMoved ? (
                <AlertTriangleIcon size={12} />
              ) : status === 'up' ? (
                <CheckCircleIcon size={12} />
              ) : (
                <HelpCircleIcon size={12} />
              )}
              <span>{statusLabel}</span>
            </span>

            {isAck && (
              <span
                style={{
                  padding: '2px 6px',
                  borderRadius: 4,
                  fontSize: 10,
                  fontWeight: 800,
                  color: tokens.textSecondary,
                  background: tokens.surfaceBg,
                  border: `1px solid ${tokens.surfaceBorderStrong}`,
                }}
              >
                ACK
              </span>
            )}
          </div>

          <span style={{ fontSize: 11, color: tokens.textMuted, fontFamily: MONO_FONT }}>
            Up {formatUptime(tel?.uptimeSec)}
          </span>
        </div>

        {/* Barra de Ações do Dispositivo de Borda */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
          <button
            type="button"
            onClick={handleCopyOm}
            className={actionBtnClass(true)}
            title="Copiar resumo de diagnóstico deste ativo de borda"
          >
            {copiedOm ? (
              <CheckCircleIcon size={12} color="#ffffff" />
            ) : (
              <CopyIcon size={12} color="#ffffff" />
            )}
            <span>{copiedOm ? 'Resumo copiado!' : 'Copiar Resumo'}</span>
          </button>

          <button
            type="button"
            onClick={() => onInspectParentSwitch(device.parent_node_id)}
            className={actionBtnClass(false)}
            title="Abrir painel do switch pai onde este dispositivo está conectado"
          >
            <ArrowLeftIcon size={12} />
            <span>
              Switch: {parentNode ? parentNode.label || parentNode.hostname : device.parent_node_id}
            </span>
          </button>

          {!isEdgeTopologyActive && (
            <button
              type="button"
              onClick={() => onOpenEdgeTopology(device.parent_node_id)}
              className={actionBtnClass(false)}
              title="Visualizar este ativo na mini-topologia em estrela do switch pai"
            >
              <BranchIcon size={12} />
              <span>Mini-topologia</span>
            </button>
          )}
        </div>
      </div>

      {/* Corpo Rolável de Diagnóstico & Métricas do Dispositivo de Borda */}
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
        {/* Alertas Físicos / L2-L3 */}
        {activeProblems.length > 0 && (
          <div
            style={{
              padding: '7px 9px',
              borderRadius: 7,
              fontSize: 11.5,
              fontWeight: 600,
              background: `color-mix(in srgb, ${hasCritTrigger ? tokens.critical : tokens.warning} 12%, transparent)`,
              border: `1px solid color-mix(in srgb, ${hasCritTrigger ? tokens.critical : tokens.warning} 48%, transparent)`,
              color: hasCritTrigger ? tokens.critical : tokens.warning,
              display: 'flex',
              flexDirection: 'column',
              gap: 4,
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <AlertTriangleIcon size={14} />
              <strong>Triggers Ativas no Zabbix ({activeProblems.length})</strong>
            </div>
            {activeProblems.slice(0, 4).map((p, i) => (
              <div key={`${p.eventId ?? i}-${p.problem}`} style={{ fontSize: 11, fontWeight: 500, paddingLeft: 20 }}>
                • {p.problem}
                {p.opdata ? ` (${p.opdata})` : ''}
                {p.acknowledged ? ' [ACK]' : ''}
              </div>
            ))}
          </div>
        )}

        {isCableMoved && (
          <div
            style={{
              padding: '7px 9px',
              borderRadius: 7,
              fontSize: 11.5,
              fontWeight: 600,
              background: `color-mix(in srgb, ${tokens.warning} 12%, transparent)`,
              border: `1px solid color-mix(in srgb, ${tokens.warning} 48%, transparent)`,
              color: tokens.warning,
              display: 'flex',
              alignItems: 'flex-start',
              gap: 6,
            }}
          >
            <AlertTriangleIcon size={14} style={{ marginTop: 1 }} />
            <span>
              <strong>Cabo movido ou desvio de porta L2/L3:</strong> o ativo responde em camada IP, mas a
              porta cadastrada (<span style={{ fontFamily: MONO_FONT }}>{device.switch_port}</span>) está{' '}
              <code>DOWN</code> no switch pai.
            </span>
          </div>
        )}

        {/* Vínculo Físico & Inventário OT */}
        <div
          style={{
            padding: '8px 10px',
            borderRadius: 8,
            background: tokens.surfaceBg,
            border: `1px solid ${tokens.surfaceBorder}`,
            display: 'flex',
            flexDirection: 'column',
            gap: 5,
            fontSize: 11,
          }}
        >
          <div style={{ fontSize: 10, fontWeight: 800, color: tokens.textMuted, textTransform: 'uppercase' }}>
            Vínculo Físico L1/L2 & Governança OT
          </div>
          <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
            <span style={{ color: tokens.textSecondary }}>Switch Pai / Porta:</span>
            <span style={{ fontFamily: MONO_FONT, fontWeight: 700, color: tokens.textPrimary }}>
              {parentNode ? parentNode.label || parentNode.hostname : device.parent_node_id} ·{' '}
              {device.switch_port || 'N/D'}
            </span>
          </div>
          <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
            <span style={{ color: tokens.textSecondary }}>Host Zabbix:</span>
            <span style={{ fontFamily: MONO_FONT, fontWeight: 600, color: tokens.textPrimary }}>
              {device.zabbix_host || device.name}
            </span>
          </div>
          <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
            <span style={{ color: tokens.textSecondary }}>Negociação Ethernet:</span>
            <span
              style={{
                fontFamily: MONO_FONT,
                fontWeight: 700,
                color: isMismatch ? tokens.critical : tokens.textPrimary,
              }}
            >
              {device.speed_mbps > 0 ? `${device.speed_mbps} Mbps` : 'Auto'} ·{' '}
              {device.duplex || 'N/D'}
              {isLegacy10m ? ' (Legado 10Base-T)' : ''}
            </span>
          </div>
          <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
            <span style={{ color: tokens.textSecondary }}>Cascata de Alarme:</span>
            <span style={{ fontFamily: MONO_FONT, fontWeight: 600, color: tokens.textPrimary }}>
              Nível: {device.dep_nivel || 'porta'}
            </span>
          </div>
          <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
            <span style={{ color: tokens.textSecondary }}>Zona de Coleta:</span>
            <span style={{ fontWeight: 600, color: tokens.valeAccent, textAlign: 'right' }}>
              {zoneLabel}
            </span>
          </div>
          <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
            <span style={{ color: tokens.textSecondary }}>Perfil de Gráficos:</span>
            <span style={{ fontFamily: MONO_FONT, fontWeight: 700, color: tokens.textPrimary }}>
              {deviceProfile.label}
            </span>
          </div>
        </div>

        {/* 4 KPIs Principais do Dispositivo de Borda */}
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 6 }}>
          <div className={kpiBoxClass}>
            <span style={{ fontSize: 9.5, fontWeight: 700, color: tokens.textMuted, textTransform: 'uppercase' }}>
              Status IP / ICMP
            </span>
            <span style={{ fontSize: 12.5, fontWeight: 800, fontFamily: MONO_FONT, color: accent }}>
              {tel?.icmpPing !== undefined
                ? tel.icmpPing > 0
                  ? 'ICMP UP (1)'
                  : 'ICMP DOWN (0)'
                : 'Via Porta Switch'}
            </span>
          </div>

          <div className={kpiBoxClass}>
            <span style={{ fontSize: 9.5, fontWeight: 700, color: tokens.textMuted, textTransform: 'uppercase' }}>
              Latência RTT / Perda
            </span>
            <span style={{ fontSize: 12.5, fontWeight: 800, fontFamily: MONO_FONT, color: tokens.textPrimary }}>
              {tel?.icmpSec !== undefined ? `${(tel.icmpSec * 1000).toFixed(1)} ms` : '—'}
              {' · '}
              <span style={{ color: (tel?.icmpLoss ?? 0) > 0 ? tokens.warning : tokens.textSecondary }}>
                {tel?.icmpLoss !== undefined ? `${tel.icmpLoss.toFixed(0)}%` : '—'}
              </span>
            </span>
          </div>

          <div className={kpiBoxClass}>
            <span style={{ fontSize: 9.5, fontWeight: 700, color: tokens.textMuted, textTransform: 'uppercase' }}>
              Tráfego na Porta ({device.switch_port || '?'})
            </span>
            <span style={{ fontSize: 12, fontWeight: 800, fontFamily: MONO_FONT, color: tokens.textPrimary }}>
              {formatEdgeBps(tel?.portRxBps)} / {formatEdgeBps(tel?.portTxBps)}
            </span>
          </div>

          <div className={kpiBoxClass}>
            <span style={{ fontSize: 9.5, fontWeight: 700, color: tokens.textMuted, textTransform: 'uppercase' }}>
              Link Físico / Erros L1
            </span>
            <span
              style={{
                fontSize: 12,
                fontWeight: 800,
                fontFamily: MONO_FONT,
                color: (tel?.portErrors ?? 0) > 0 ? tokens.warning : tokens.textPrimary,
              }}
            >
              {tel?.portOperStatus === 1
                ? 'L1 UP'
                : tel?.portOperStatus === 2
                ? 'L1 DOWN'
                : 'L1 N/D'}
              {' · '}CRC {tel?.portErrors ?? 0}
            </span>
          </div>
        </div>

        {/* Catálogo Extensível de Métricas Específicas da Classe do Ativo (PLC, UPS, Câmera, Preditiva...) */}
        {tel?.customMetrics && tel.customMetrics.length > 0 && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
            <span style={{ fontSize: 10.5, fontWeight: 700, color: tokens.textSecondary }}>
              Métricas Específicas do Ativo ({device.device_type || 'Borda'})
            </span>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 6 }}>
              {tel.customMetrics.map((m) => (
                <div key={m.name} className={kpiBoxClass}>
                  <span
                    style={{
                      fontSize: 9.5,
                      fontWeight: 700,
                      color: tokens.textMuted,
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                      whiteSpace: 'nowrap',
                    }}
                    title={m.name}
                  >
                    {m.name}
                  </span>
                  <span style={{ fontSize: 12.5, fontWeight: 800, fontFamily: MONO_FONT, color: tokens.textPrimary }}>
                    {Number.isInteger(m.value) ? m.value : m.value.toFixed(2)}
                    {m.unit ? ` ${m.unit}` : ''}
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Gráficos Temporais uPlot Sob Demanda do Dispositivo de Borda */}
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
          <span style={{ fontSize: 10.5, fontWeight: 700, color: tokens.textSecondary }}>
            Histórico Temporal do Dispositivo (uPlot)
          </span>
          <span style={{ fontSize: 10, color: tokens.textMuted, fontFamily: MONO_FONT }}>
            {loadingHistory
              ? 'Consultando ativo...'
              : history?.source === 'ondemand_datasource'
              ? 'Zabbix sob demanda'
              : history?.source === 'simulated'
              ? 'Telemetria Lab'
              : history?.source === 'panel_series'
              ? 'Série do painel'
              : 'Sem histórico'}
          </span>
        </div>

        {/* Gráficos Específicos do Perfil do Tipo de Equipamento (PLC, GPS, Câmera, custom JSON...) */}
        {(history?.profiledCharts ?? []).map((chart) => (
          <DrawerUplotChart
            key={chart.id}
            title={chart.title}
            unitLabel={chart.unit}
            tokens={tokens}
            minY={chart.minY}
            maxY={chart.maxY}
            formatValue={(v) => (Number.isInteger(v) ? `${v}` : `${v.toFixed(1)}`)}
            series={chart.series.map((s) => ({
              label: s.label,
              color: s.color,
              points: s.points,
              fillOpacity: 0.16,
              stepped: s.stepped,
            }))}
          />
        ))}

        {(deviceProfile.includeIcmpChart ||
          (history?.rttMs?.length ?? 0) >= 2 ||
          (history?.lossPct?.length ?? 0) >= 2) &&
          ((history?.rttMs?.length ?? 0) >= 2 || (history?.lossPct?.length ?? 0) >= 2 ? (
            <DrawerUplotChart
              title="Latência ICMP & Perda do Ativo"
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
          ) : (
            <DrawerUplotChart
              title="Disponibilidade do Ativo"
              unitLabel="0=Fora / 1=OK"
              tokens={tokens}
              minY={0}
              maxY={1.1}
              formatValue={(v) => (Math.abs(v - 1) < 0.01 ? 'UP' : Math.abs(v) < 0.01 ? 'DOWN' : '')}
              series={[
                {
                  label: 'Status',
                  color: status === 'down' ? tokens.critical : tokens.valeAccent,
                  points: history?.pingStatus ?? [],
                  fillOpacity: 0.2,
                  stepped: true,
                },
              ]}
            />
          ))}

        {deviceProfile.includeParentPortTrafficChart && (
          <DrawerUplotChart
            title={`Tráfego Físico na Porta ${device.switch_port || 'do Switch Pai'}`}
            unitLabel="bps"
            tokens={tokens}
            minY={0}
            formatValue={formatBpsAxis}
            series={[
              { label: 'RX', color: '#38BDF8', points: history?.portRxBps ?? [], fillOpacity: 0.2 },
              { label: 'TX', color: '#818CF8', points: history?.portTxBps ?? [], fillOpacity: 0.12 },
            ]}
          />
        )}

        {(history?.customSeries ?? []).map((cs) => (
          <DrawerUplotChart
            key={cs.name}
            title={cs.name}
            tokens={tokens}
            formatValue={(v) => `${v.toFixed(2)}`}
            series={[{ label: cs.name, color: tokens.valeAccent, points: cs.points, fillOpacity: 0.18 }]}
          />
        ))}
      </div>
    </aside>
  );
};

import type { DataFrame, PanelData } from '@grafana/data';
import { getDataSourceSrv } from '@grafana/runtime';
import {
  DEFAULT_ZABBIX_PATTERNS,
  EdgeDevice,
  EdgeDeviceTelemetry,
  SimulationPreset,
  SwitchTelemetry,
  TopologyEdge,
  TopologyNode,
  ZabbixPatternOptions,
} from '../types';
import {
  buildEdgeProfileZabbixItemFilter,
  DeviceTypeMetricProfile,
  resolveDeviceTypeProfile,
} from './deviceMetricProfiles';
import { extractInterfaceFromMetricName, interfacesMatch, normalizeInterfaceName } from './interfaceNormalizer';
import { TimeValuePoint } from './uplotGapEngine';

export interface PortTrafficHistory {
  portNormalized: string;
  rxBps: TimeValuePoint[];
  txBps: TimeValuePoint[];
}

export interface EdgeDeviceCustomHistorySeries {
  name: string;
  points: TimeValuePoint[];
}

export interface ProfiledChartSeries {
  label: string;
  color: string;
  unit?: string;
  stepped?: boolean;
  points: TimeValuePoint[];
}

export interface ProfiledHistoryChart {
  id: string;
  title: string;
  unit: string;
  minY?: number;
  maxY?: number;
  series: ProfiledChartSeries[];
}

export interface EdgeDeviceHistoryBundle {
  deviceId: string;
  profileId?: string;
  profileLabel?: string;
  source: 'ondemand_datasource' | 'panel_series' | 'simulated' | 'empty';
  pingStatus: TimeValuePoint[];
  rttMs: TimeValuePoint[];
  lossPct: TimeValuePoint[];
  portRxBps: TimeValuePoint[];
  portTxBps: TimeValuePoint[];
  profiledCharts: ProfiledHistoryChart[];
  customSeries: EdgeDeviceCustomHistorySeries[];
}

export interface SwitchHistoryBundle {
  nodeId: string;
  source: 'ondemand_datasource' | 'panel_series' | 'simulated' | 'empty';
  cpuPct: TimeValuePoint[];
  memPct: TimeValuePoint[];
  tempC: TimeValuePoint[];
  rfRssiDbm: TimeValuePoint[];
  rfSnrDb: TimeValuePoint[];
  rttMs: TimeValuePoint[];
  lossPct: TimeValuePoint[];
  pingStatus: TimeValuePoint[];
  uplinkTotalRxBps: TimeValuePoint[];
  uplinkTotalTxBps: TimeValuePoint[];
  byPort: Record<string, PortTrafficHistory>;
}

function compileRegex(pattern: string): RegExp | null {
  if (!pattern) {
    return null;
  }
  try {
    return new RegExp(pattern, 'i');
  } catch {
    return null;
  }
}

function escapeRegexLiteral(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function isTopologyTableFrame(frame: DataFrame): boolean {
  const names = new Set(frame.fields.map((f) => f.name.toLowerCase()));
  return (
    names.has('nodes') ||
    names.has('edges') ||
    names.has('edge_devices') ||
    (names.has('node_id') && names.has('x') && names.has('y')) ||
    (names.has('source_id') && names.has('target_id')) ||
    (names.has('parent_node_id') && names.has('device_id'))
  );
}

/**
 * Extrai séries temporais completas de um conjunto de DataFrames filtrando estritamente
 * pelo `node` alvo (match por hostname case-insensitive com fallback por IP).
 */
export function extractSwitchHistoryFromFrames(params: {
  frames: DataFrame[];
  node: TopologyNode;
  edges: TopologyEdge[];
  patterns?: Partial<ZabbixPatternOptions>;
}): SwitchHistoryBundle {
  const { frames, node, edges, patterns: customPatterns } = params;
  const patterns: ZabbixPatternOptions = { ...DEFAULT_ZABBIX_PATTERNS, ...(customPatterns ?? {}) };

  const rx = {
    ping: compileRegex(patterns.pingPattern),
    loss: compileRegex(patterns.lossPattern),
    rtt: compileRegex(patterns.rttPattern),
    cpu: compileRegex(patterns.cpuPattern),
    mem: compileRegex(patterns.memPattern),
    temp: compileRegex(patterns.tempPattern),
    rfRssi: compileRegex(patterns.rfRssiPattern),
    rfSnr: compileRegex(patterns.rfSnrPattern),
    rxBits: compileRegex(patterns.rxPattern),
    txBits: compileRegex(patterns.txPattern),
  };

  const hostLower = (node.hostname || '').trim().toLowerCase();
  const ipLower = (node.ip || '').trim().toLowerCase();

  const bundle: SwitchHistoryBundle = {
    nodeId: node.node_id,
    source: 'empty',
    cpuPct: [],
    memPct: [],
    tempC: [],
    rfRssiDbm: [],
    rfSnrDb: [],
    rttMs: [],
    lossPct: [],
    pingStatus: [],
    uplinkTotalRxBps: [],
    uplinkTotalTxBps: [],
    byPort: {},
  };

  let matchedSeriesCount = 0;

  for (const frame of frames) {
    if (!frame || frame.length === 0 || isTopologyTableFrame(frame)) {
      continue;
    }

    const timeField = frame.fields.find(
      (f) => f.type === 'time' || f.name.toLowerCase() === 'time' || f.name.toLowerCase() === 'timestamp'
    );
    if (!timeField || timeField.values.length < 2) {
      continue;
    }

    for (const field of frame.fields) {
      if (field === timeField || field.type !== 'number') {
        continue;
      }
      const lowerName = field.name.toLowerCase();
      if (lowerName === 'time' || lowerName === 'timestamp') {
        continue;
      }

      const labels: Record<string, string> = {};
      if (field.labels) {
        for (const [k, v] of Object.entries(field.labels)) {
          labels[k.toLowerCase()] = String(v);
        }
      }

      const rawDisplay = (
        field.config?.displayNameFromDS ||
        field.config?.displayName ||
        frame.name ||
        field.name ||
        ''
      )
        .replace(/\s*\[(avg|min|max)\]\s*$/i, '')
        .trim();

      let hostCandidate = labels.host || labels.hostname || labels.instance || '';
      let metricName = labels.item || labels.metric || rawDisplay;

      if (!hostCandidate && rawDisplay.includes(':')) {
        const idx = rawDisplay.indexOf(':');
        const left = rawDisplay.slice(0, idx).trim();
        const right = rawDisplay.slice(idx + 1).trim();
        if (left && right && !/^interface\b/i.test(left)) {
          hostCandidate = left;
          metricName = right;
        }
      }

      const candLower = hostCandidate.toLowerCase();
      const fullLower = `${hostCandidate} ${metricName} ${frame.name ?? ''}`.toLowerCase();
      const isMatch = candLower
        ? (hostLower && candLower === hostLower) || (ipLower && candLower === ipLower)
        : (hostLower && fullLower.includes(hostLower)) || (ipLower && fullLower.includes(ipLower));

      if (!isMatch) {
        continue;
      }

      const pts: TimeValuePoint[] = [];
      const len = Math.min(timeField.values.length, field.values.length);
      for (let i = 0; i < len; i++) {
        const rawT = Number(timeField.values[i]);
        if (!Number.isFinite(rawT) || rawT <= 0) {
          continue;
        }
        const timeMs = rawT < 10_000_000_000 ? rawT * 1000 : rawT;
        const rawV = field.values[i];
        const val =
          rawV === null || rawV === undefined || rawV === '' || Number.isNaN(Number(rawV))
            ? null
            : Number(rawV);
        pts.push({ timeMs, value: val });
      }

      if (pts.length < 2) {
        continue;
      }

      const ifaceNorm = extractInterfaceFromMetricName(metricName);
      if (ifaceNorm) {
        if (!bundle.byPort[ifaceNorm]) {
          bundle.byPort[ifaceNorm] = { portNormalized: ifaceNorm, rxBps: [], txBps: [] };
        }
        if (rx.rxBits?.test(metricName)) {
          bundle.byPort[ifaceNorm].rxBps = pts;
          matchedSeriesCount += 1;
        } else if (rx.txBits?.test(metricName)) {
          bundle.byPort[ifaceNorm].txBps = pts;
          matchedSeriesCount += 1;
        }
        continue;
      }

      if (rx.rfRssi?.test(metricName) && bundle.rfRssiDbm.length === 0) {
        bundle.rfRssiDbm = pts;
        matchedSeriesCount += 1;
      } else if (rx.rfSnr?.test(metricName) && bundle.rfSnrDb.length === 0) {
        bundle.rfSnrDb = pts;
        matchedSeriesCount += 1;
      } else if (rx.cpu?.test(metricName) && bundle.cpuPct.length === 0) {
        bundle.cpuPct = pts;
        matchedSeriesCount += 1;
      } else if (rx.mem?.test(metricName) && bundle.memPct.length === 0) {
        bundle.memPct = pts;
        matchedSeriesCount += 1;
      } else if (rx.temp?.test(metricName) && bundle.tempC.length === 0) {
        bundle.tempC = pts;
        matchedSeriesCount += 1;
      } else if (rx.rtt?.test(metricName) && bundle.rttMs.length === 0) {
        // Zabbix grava icmppingsec em segundos; converte para ms quando valores típicos < 15
        const maxVal = Math.max(...pts.map((p) => p.value ?? 0));
        const scale = maxVal > 0 && maxVal < 15 ? 1000 : 1;
        bundle.rttMs = pts.map((p) => ({
          timeMs: p.timeMs,
          value: p.value !== null ? p.value * scale : null,
        }));
        matchedSeriesCount += 1;
      } else if (rx.loss?.test(metricName) && bundle.lossPct.length === 0) {
        bundle.lossPct = pts;
        matchedSeriesCount += 1;
      } else if (rx.ping?.test(metricName) && bundle.pingStatus.length === 0) {
        bundle.pingStatus = pts;
        matchedSeriesCount += 1;
      }
    }
  }

  // Agrega tráfego RX/TX dos enlaces de topologia conectados a este switch
  aggregateUplinkTraffic(bundle, node, edges);

  if (matchedSeriesCount > 0) {
    bundle.source = 'panel_series';
  }

  return bundle;
}

function aggregateUplinkTraffic(
  bundle: SwitchHistoryBundle,
  node: TopologyNode,
  edges: TopologyEdge[]
): void {
  const localPorts: string[] = [];
  for (const e of edges) {
    if (e.source_id === node.node_id && e.source_port) {
      localPorts.push(normalizeInterfaceName(e.source_port));
    } else if (e.target_id === node.node_id && e.target_port) {
      localPorts.push(normalizeInterfaceName(e.target_port));
    }
  }

  const portEntries = Object.values(bundle.byPort).filter((entry) =>
    localPorts.length === 0
      ? true
      : localPorts.some((lp) => interfacesMatch(lp, entry.portNormalized))
  );

  const rxSum = new Map<number, number>();
  const txSum = new Map<number, number>();

  for (const p of portEntries) {
    for (const pt of p.rxBps) {
      if (pt.value !== null) {
        rxSum.set(pt.timeMs, (rxSum.get(pt.timeMs) ?? 0) + pt.value);
      }
    }
    for (const pt of p.txBps) {
      if (pt.value !== null) {
        txSum.set(pt.timeMs, (txSum.get(pt.timeMs) ?? 0) + pt.value);
      }
    }
  }

  bundle.uplinkTotalRxBps = Array.from(rxSum.entries())
    .sort((a, b) => a[0] - b[0])
    .map(([timeMs, value]) => ({ timeMs, value }));
  bundle.uplinkTotalTxBps = Array.from(txSum.entries())
    .sort((a, b) => a[0] - b[0])
    .map(([timeMs, value]) => ({ timeMs, value }));
}

function hashSeed(str: string): number {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return Math.abs(h);
}

/**
 * Gera histórico temporal determinístico apenas quando o painel está em modo de simulação de laboratório
 * (`simulationPreset !== 'off'`), incluindo gap real de desconexão para switches `DOWN` (testando o motor de gaps do uPlot).
 */
export function buildSimulatedSwitchHistory(params: {
  node: TopologyNode;
  edges: TopologyEdge[];
  telemetry?: SwitchTelemetry;
  fromMs: number;
  toMs: number;
}): SwitchHistoryBundle {
  const { node, edges, telemetry, fromMs, toMs } = params;
  const seed = hashSeed(node.node_id);
  const spanMs = Math.max(15 * 60_000, toMs - fromMs);
  const numSamples = 36;
  const stepMs = Math.floor(spanMs / numSamples);
  const startMs = toMs - stepMs * numSamples;

  const isDown = telemetry?.status === 'down';
  const isWarn = telemetry?.status === 'warning';
  const isRadio = node.role === 'radio' || telemetry?.rfRssi !== undefined || telemetry?.rfSnr !== undefined;
  const baseCpu = telemetry?.cpuUtil ?? (node.role === 'core' ? 24 : 16 + (seed % 14));
  const baseMem = telemetry?.memUtil ?? 42 + (seed % 18);
  const baseTemp = telemetry?.temperature ?? 39 + (seed % 9);
  const baseRssi = telemetry?.rfRssi ?? -58 - (seed % 9);
  const baseSnr = telemetry?.rfSnr ?? 27 - (seed % 5);
  const baseRttMs = telemetry?.icmpSec !== undefined ? telemetry.icmpSec * 1000 : 2.1 + (seed % 5) * 0.6;
  const baseLoss = telemetry?.icmpLoss ?? (isWarn ? 4 : 0);

  const cpuPct: TimeValuePoint[] = [];
  const memPct: TimeValuePoint[] = [];
  const tempC: TimeValuePoint[] = [];
  const rfRssiDbm: TimeValuePoint[] = [];
  const rfSnrDb: TimeValuePoint[] = [];
  const rttMs: TimeValuePoint[] = [];
  const lossPct: TimeValuePoint[] = [];
  const pingStatus: TimeValuePoint[] = [];
  const byPort: Record<string, PortTrafficHistory> = {};

  const myEdges = edges.filter((e) => e.source_id === node.node_id || e.target_id === node.node_id);

  // Para switches DOWN, omite amostras após 65% da janela para demonstrar a quebra de linha por gap do uPlot!
  const cutoffIdx = isDown ? Math.floor(numSamples * 0.65) : numSamples + 1;

  for (let i = 0; i <= numSamples; i++) {
    const t = startMs + i * stepMs;
    const wave = Math.sin((i + (seed % 7)) * 0.45);
    const wave2 = Math.cos((i + (seed % 5)) * 0.31);

    if (i > cutoffIdx) {
      // No Zabbix real, SNMP omite linhas quando o host cai, enquanto icmpping registra 0
      pingStatus.push({ timeMs: t, value: 0 });
      continue;
    }

    pingStatus.push({ timeMs: t, value: 1 });
    cpuPct.push({
      timeMs: t,
      value: Math.max(2, Math.min(99, Number((baseCpu + wave * 4.2 + (isWarn && i > 24 ? 12 : 0)).toFixed(1)))),
    });
    memPct.push({
      timeMs: t,
      value: Math.max(8, Math.min(98, Number((baseMem + wave2 * 1.4).toFixed(1)))),
    });
    tempC.push({
      timeMs: t,
      value: Math.max(22, Math.min(88, Number((baseTemp + wave2 * 1.3).toFixed(1)))),
    });
    if (isRadio) {
      rfRssiDbm.push({
        timeMs: t,
        value: Number((baseRssi + wave * (isWarn ? 3.5 : 1.4)).toFixed(1)),
      });
      rfSnrDb.push({
        timeMs: t,
        value: Math.max(4, Number((baseSnr + wave2 * (isWarn ? 2.8 : 1.1)).toFixed(1))),
      });
    }
    rttMs.push({
      timeMs: t,
      value: Math.max(0.4, Number((baseRttMs + Math.abs(wave) * (isWarn ? 6.5 : 0.9)).toFixed(2))),
    });
    lossPct.push({
      timeMs: t,
      value: isWarn && i % 4 === 0 ? Math.min(100, baseLoss + 5) : 0,
    });
  }

  for (let eIdx = 0; eIdx < myEdges.length; eIdx++) {
    const e = myEdges[eIdx];
    const rawPort = e.source_id === node.node_id ? e.source_port : e.target_port;
    const pNorm = normalizeInterfaceName(rawPort || `port${eIdx + 1}`);
    const portTel = telemetry?.ports?.[pNorm];
    const speedBps = (e.speed_mbps || 1000) * 1_000_000;
    const baseRx = portTel?.rxBps ?? speedBps * (0.08 + ((seed + eIdx * 17) % 22) / 100);
    const baseTx = portTel?.txBps ?? speedBps * (0.06 + ((seed + eIdx * 13) % 18) / 100);

    const rxPts: TimeValuePoint[] = [];
    const txPts: TimeValuePoint[] = [];

    for (let i = 0; i <= numSamples; i++) {
      if (i > cutoffIdx) {
        continue;
      }
      const t = startMs + i * stepMs;
      const factorRx = e.is_blocked ? 0 : 1 + 0.22 * Math.sin((i + eIdx * 3) * 0.4);
      const factorTx = e.is_blocked ? 0 : 1 + 0.19 * Math.cos((i + eIdx * 2) * 0.36);
      rxPts.push({ timeMs: t, value: Math.max(0, Math.round(baseRx * factorRx)) });
      txPts.push({ timeMs: t, value: Math.max(0, Math.round(baseTx * factorTx)) });
    }

    byPort[pNorm] = {
      portNormalized: pNorm,
      rxBps: rxPts,
      txBps: txPts,
    };
  }

  const bundle: SwitchHistoryBundle = {
    nodeId: node.node_id,
    source: 'simulated',
    cpuPct,
    memPct,
    tempC,
    rfRssiDbm,
    rfSnrDb,
    rttMs,
    lossPct,
    pingStatus,
    uplinkTotalRxBps: [],
    uplinkTotalTxBps: [],
    byPort,
  };

  aggregateUplinkTraffic(bundle, node, edges);
  return bundle;
}

function unwrapQueryResponse(res: unknown): Promise<{ data?: DataFrame[] }> {
  if (!res) {
    return Promise.resolve({});
  }
  // Promise padrão
  if (typeof (res as Promise<{ data?: DataFrame[] }>).then === 'function') {
    return res as Promise<{ data?: DataFrame[] }>;
  }
  // RxJS Observable retornado por datasources do Grafana
  const obs = res as {
    subscribe?: (observer: {
      next: (val: { data?: DataFrame[] }) => void;
      error: (err: unknown) => void;
      complete: () => void;
    }) => { unsubscribe?: () => void };
  };
  if (typeof obs.subscribe === 'function') {
    return new Promise((resolve, reject) => {
      let latest: { data?: DataFrame[] } = {};
      let settled = false;
      const sub = obs.subscribe!({
        next: (val) => {
          latest = val ?? {};
          if (latest.data && latest.data.length > 0 && !settled) {
            settled = true;
            Promise.resolve().then(() => sub?.unsubscribe?.());
            resolve(latest);
          }
        },
        error: (err) => {
          if (!settled) {
            settled = true;
            reject(err);
          }
        },
        complete: () => {
          if (!settled) {
            settled = true;
            resolve(latest);
          }
        },
      });
    });
  }
  return Promise.resolve({});
}

/**
 * Consulta sob demanda via `getDataSourceSrv()` APENAS para o único switch clicado no Side Drawer,
 * protegendo o TimescaleDB/Zabbix contra queries pesadas de histórico nos 40–60 switches do mapa.
 */
export async function fetchOnDemandSwitchHistory(params: {
  node: TopologyNode;
  edges: TopologyEdge[];
  panelData: PanelData;
  telemetry?: SwitchTelemetry;
  patterns?: Partial<ZabbixPatternOptions>;
  simulationPreset?: SimulationPreset;
}): Promise<SwitchHistoryBundle> {
  const { node, edges, panelData, telemetry, patterns, simulationPreset = 'off' } = params;
  const toMs = panelData.timeRange?.to?.valueOf?.() ?? Date.now();
  const fromMs = panelData.timeRange?.from?.valueOf?.() ?? toMs - 60 * 60_000;

  // 1) Modo simulador de laboratório explícito
  if (simulationPreset && simulationPreset !== 'off') {
    return buildSimulatedSwitchHistory({ node, edges, telemetry, fromMs, toMs });
  }

  // 2) Procura um target Zabbix / telemetria configurado no painel para disparar query sob demanda filtrada por host
  const rawTargets = (panelData.request?.targets ?? []) as Array<Record<string, any>>;
  const zabbixTarget = rawTargets.find((t) => {
    if (!t || t.hide) {
      return false;
    }
    const dsType = String(t.datasource?.type ?? '').toLowerCase();
    return (
      dsType.includes('zabbix') ||
      (dsType !== '' && !dsType.includes('infinity') && t.host !== undefined)
    );
  });

  if (zabbixTarget && zabbixTarget.datasource) {
    try {
      const ds = await getDataSourceSrv().get(zabbixTarget.datasource);
      if (ds && typeof ds.query === 'function') {
        const hostCandidates = [node.hostname, node.ip]
          .map((s) => (s || '').trim())
          .filter(Boolean)
          .map(escapeRegexLiteral);
        const hostRegex =
          hostCandidates.length > 1
            ? `/^(${hostCandidates.join('|')})$/`
            : hostCandidates.length === 1
            ? `/^${hostCandidates[0]}$/`
            : node.hostname;

        const mergedPatterns: ZabbixPatternOptions = { ...DEFAULT_ZABBIX_PATTERNS, ...(patterns ?? {}) };
        const switchItemRegex =
          node.role === 'radio'
            ? `/(ICMP ping|ICMP loss|ICMP response time|Bits received|Bits sent|${mergedPatterns.rfRssiPattern}|${mergedPatterns.rfSnrPattern}|RSSI|SNR|CINR|Signal|Temperature)/i`
            : `/(ICMP ping|ICMP loss|ICMP response time|${mergedPatterns.cpuPattern}|${mergedPatterns.memPattern}|${mergedPatterns.tempPattern}|${mergedPatterns.rfRssiPattern}|${mergedPatterns.rfSnrPattern}|Bits received|Bits sent)/i`;

        const scopedTarget = {
          ...zabbixTarget,
          refId: 'DRAWER_ONDEMAND',
          resultFormat: 'time_series',
          group:
            typeof zabbixTarget.group === 'object' && zabbixTarget.group !== null
              ? { ...zabbixTarget.group, filter: '/.*/' }
              : { filter: '/.*/' },
          host:
            typeof zabbixTarget.host === 'object' && zabbixTarget.host !== null
              ? { ...zabbixTarget.host, filter: hostRegex }
              : { filter: hostRegex },
          item:
            typeof zabbixTarget.item === 'object' && zabbixTarget.item !== null
              ? { ...zabbixTarget.item, filter: switchItemRegex }
              : { filter: switchItemRegex },
        };

        const req = {
          ...(panelData.request ?? {}),
          requestId: `vale-topology-drawer-${node.node_id}-${Date.now()}`,
          range: panelData.timeRange,
          targets: [scopedTarget],
          maxDataPoints: 180,
        };

        const resp = await unwrapQueryResponse(ds.query(req as any));
        const frames = (resp.data ?? []).filter((f): f is DataFrame => Boolean(f && f.fields));
        if (frames.length > 0) {
          const extracted = extractSwitchHistoryFromFrames({ frames, node, edges, patterns });
          if (extracted.source !== 'empty') {
            extracted.source = 'ondemand_datasource';
            return extracted;
          }
        }
      }
    } catch {
      // Cai de forma resiliente para as séries já carregadas no painel
    }
  }

  // 3) Fallback resiliente: aproveita séries temporais já presentes em `panelData.series` para este host
  return extractSwitchHistoryFromFrames({
    frames: panelData.series,
    node,
    edges,
    patterns,
  });
}

/**
 * Extrai histórico temporal de um Dispositivo de Borda (ICMP/RTT/Perda + métricas customizadas do ativo
 * + tráfego físico da sua porta `switch_port` no switch pai).
 */
export function extractEdgeDeviceHistoryFromFrames(params: {
  frames: DataFrame[];
  device: EdgeDevice;
  parentNode?: TopologyNode;
  patterns?: Partial<ZabbixPatternOptions>;
  profile?: DeviceTypeMetricProfile;
}): EdgeDeviceHistoryBundle {
  const { frames, device, parentNode, patterns: customPatterns } = params;
  const profile = params.profile ?? resolveDeviceTypeProfile(device.device_type);
  const patterns: ZabbixPatternOptions = { ...DEFAULT_ZABBIX_PATTERNS, ...(customPatterns ?? {}) };

  const rx = {
    ping: compileRegex(patterns.pingPattern),
    loss: compileRegex(patterns.lossPattern),
    rtt: compileRegex(patterns.rttPattern),
    rxBits: compileRegex(patterns.rxPattern),
    txBits: compileRegex(patterns.txPattern),
  };

  const compiledProfileCharts = profile.charts.map((chart) => ({
    chart,
    metrics: chart.metrics.map((m) => ({
      spec: m,
      regex: compileRegex(m.pattern),
      points: [] as TimeValuePoint[],
    })),
  }));

  const devHostLower = (device.zabbix_host || device.name || '').trim().toLowerCase();
  const devIpLower = (device.ip || '').trim().toLowerCase();
  const parentHostLower = (parentNode?.hostname || '').trim().toLowerCase();
  const parentIpLower = (parentNode?.ip || '').trim().toLowerCase();
  const targetPortNorm = device.switch_port ? normalizeInterfaceName(device.switch_port) : '';

  const bundle: EdgeDeviceHistoryBundle = {
    deviceId: device.device_id,
    profileId: profile.id,
    profileLabel: profile.label,
    source: 'empty',
    pingStatus: [],
    rttMs: [],
    lossPct: [],
    portRxBps: [],
    portTxBps: [],
    profiledCharts: [],
    customSeries: [],
  };

  let matchedCount = 0;

  for (const frame of frames) {
    if (!frame || frame.length === 0 || isTopologyTableFrame(frame)) {
      continue;
    }
    const timeField = frame.fields.find(
      (f) => f.type === 'time' || f.name.toLowerCase() === 'time' || f.name.toLowerCase() === 'timestamp'
    );
    if (!timeField || timeField.values.length < 2) {
      continue;
    }

    for (const field of frame.fields) {
      if (field === timeField || field.type !== 'number') {
        continue;
      }
      const lowerName = field.name.toLowerCase();
      if (lowerName === 'time' || lowerName === 'timestamp') {
        continue;
      }

      const labels: Record<string, string> = {};
      if (field.labels) {
        for (const [k, v] of Object.entries(field.labels)) {
          labels[k.toLowerCase()] = String(v);
        }
      }

      const rawDisplay = (
        field.config?.displayNameFromDS ||
        field.config?.displayName ||
        frame.name ||
        field.name ||
        ''
      )
        .replace(/\s*\[(avg|min|max)\]\s*$/i, '')
        .trim();

      let hostCandidate = labels.host || labels.hostname || labels.instance || '';
      let metricName = labels.item || labels.metric || rawDisplay;

      if (!hostCandidate && rawDisplay.includes(':')) {
        const idx = rawDisplay.indexOf(':');
        const left = rawDisplay.slice(0, idx).trim();
        const right = rawDisplay.slice(idx + 1).trim();
        if (left && right && !/^interface\b/i.test(left)) {
          hostCandidate = left;
          metricName = right;
        }
      }

      const candLower = hostCandidate.toLowerCase();
      const fullLower = `${hostCandidate} ${metricName} ${frame.name ?? ''}`.toLowerCase();

      const isDevMatch = candLower
        ? (devHostLower && candLower === devHostLower) || (devIpLower && candLower === devIpLower)
        : (devHostLower && fullLower.includes(devHostLower)) ||
          (devIpLower && fullLower.includes(devIpLower));

      const isParentMatch =
        targetPortNorm !== '' &&
        (candLower
          ? (parentHostLower && candLower === parentHostLower) ||
            (parentIpLower && candLower === parentIpLower)
          : (parentHostLower && fullLower.includes(parentHostLower)) ||
            (parentIpLower && fullLower.includes(parentIpLower)));

      if (!isDevMatch && !isParentMatch) {
        continue;
      }

      const pts: TimeValuePoint[] = [];
      const len = Math.min(timeField.values.length, field.values.length);
      for (let i = 0; i < len; i++) {
        const rawT = Number(timeField.values[i]);
        if (!Number.isFinite(rawT) || rawT <= 0) {
          continue;
        }
        const timeMs = rawT < 10_000_000_000 ? rawT * 1000 : rawT;
        const rawV = field.values[i];
        const val =
          rawV === null || rawV === undefined || rawV === '' || Number.isNaN(Number(rawV))
            ? null
            : Number(rawV);
        pts.push({ timeMs, value: val });
      }

      if (pts.length < 2) {
        continue;
      }

      if (isParentMatch) {
        const ifaceNorm = extractInterfaceFromMetricName(metricName);
        if (ifaceNorm && interfacesMatch(ifaceNorm, targetPortNorm)) {
          if (rx.rxBits?.test(metricName) && bundle.portRxBps.length === 0) {
            bundle.portRxBps = pts;
            matchedCount += 1;
          } else if (rx.txBits?.test(metricName) && bundle.portTxBps.length === 0) {
            bundle.portTxBps = pts;
            matchedCount += 1;
          }
        }
        continue;
      }

      if (rx.rtt?.test(metricName) && bundle.rttMs.length === 0) {
        const maxVal = Math.max(...pts.map((p) => p.value ?? 0));
        const scale = maxVal > 0 && maxVal < 15 ? 1000 : 1;
        bundle.rttMs = pts.map((p) => ({
          timeMs: p.timeMs,
          value: p.value !== null ? p.value * scale : null,
        }));
        matchedCount += 1;
      } else if (rx.loss?.test(metricName) && bundle.lossPct.length === 0) {
        bundle.lossPct = pts;
        matchedCount += 1;
      } else if (rx.ping?.test(metricName) && bundle.pingStatus.length === 0) {
        bundle.pingStatus = pts;
        matchedCount += 1;
      } else {
        let matchedProfileMetric = false;
        for (const pc of compiledProfileCharts) {
          for (const pm of pc.metrics) {
            if (pm.regex?.test(metricName) && pm.points.length === 0) {
              const maxVal = Math.max(...pts.map((p) => p.value ?? 0));
              const scale = pm.spec.scaleMsIfSmall && maxVal > 0 && maxVal < 15 ? 1000 : 1;
              pm.points =
                scale === 1
                  ? pts
                  : pts.map((p) => ({
                      timeMs: p.timeMs,
                      value: p.value !== null ? p.value * scale : null,
                    }));
              matchedProfileMetric = true;
              matchedCount += 1;
              break;
            }
          }
          if (matchedProfileMetric) {
            break;
          }
        }
        if (
          !matchedProfileMetric &&
          !extractInterfaceFromMetricName(metricName) &&
          bundle.customSeries.length < 4
        ) {
          bundle.customSeries.push({ name: metricName, points: pts });
          matchedCount += 1;
        }
      }
    }
  }

  for (const pc of compiledProfileCharts) {
    const activeSeries: ProfiledChartSeries[] = pc.metrics
      .filter((m) => m.points.length >= 2)
      .map((m, idx) => ({
        label: m.spec.label,
        color: m.spec.color || (idx === 0 ? '#38BDF8' : '#EAB839'),
        unit: m.spec.unit,
        stepped: m.spec.stepped,
        points: m.points,
      }));
    if (activeSeries.length > 0) {
      bundle.profiledCharts.push({
        id: pc.chart.id,
        title: pc.chart.title,
        unit: pc.chart.unit,
        minY: pc.chart.minY,
        maxY: pc.chart.maxY,
        series: activeSeries,
      });
    }
  }

  if (matchedCount > 0) {
    bundle.source = 'panel_series';
  }
  return bundle;
}

export function buildSimulatedEdgeDeviceHistory(params: {
  device: EdgeDevice;
  telemetry?: EdgeDeviceTelemetry;
  fromMs: number;
  toMs: number;
  profile?: DeviceTypeMetricProfile;
}): EdgeDeviceHistoryBundle {
  const { device, telemetry, fromMs, toMs } = params;
  const profile = params.profile ?? resolveDeviceTypeProfile(device.device_type);
  const seed = hashSeed(device.device_id);
  const spanMs = Math.max(15 * 60_000, toMs - fromMs);
  const numSamples = 36;
  const stepMs = Math.floor(spanMs / numSamples);
  const startMs = toMs - stepMs * numSamples;

  const isDown = telemetry?.status === 'down';
  const is10m = device.speed_mbps > 0 && device.speed_mbps <= 10;
  const baseRttMs =
    telemetry?.icmpSec !== undefined ? telemetry.icmpSec * 1000 : 2.3 + (seed % 6) * 0.55;
  const basePortRx = telemetry?.portRxBps ?? (is10m ? 52_000 : 1_650_000);
  const basePortTx = telemetry?.portTxBps ?? (is10m ? 34_000 : 720_000);

  const pingStatus: TimeValuePoint[] = [];
  const rttMs: TimeValuePoint[] = [];
  const lossPct: TimeValuePoint[] = [];
  const portRxBps: TimeValuePoint[] = [];
  const portTxBps: TimeValuePoint[] = [];
  const profiledCharts: ProfiledHistoryChart[] = [];

  const cutoffIdx = isDown ? Math.floor(numSamples * 0.68) : numSamples + 1;

  for (let i = 0; i <= numSamples; i++) {
    const t = startMs + i * stepMs;
    const wave = Math.sin((i + (seed % 9)) * 0.42);
    const wave2 = Math.cos((i + (seed % 6)) * 0.35);

    if (i > cutoffIdx) {
      pingStatus.push({ timeMs: t, value: 0 });
      lossPct.push({ timeMs: t, value: 100 });
      continue;
    }

    pingStatus.push({ timeMs: t, value: 1 });
    if ((!is10m && profile.includeIcmpChart) || telemetry?.icmpPing !== undefined) {
      rttMs.push({
        timeMs: t,
        value: Math.max(0.5, Number((baseRttMs + Math.abs(wave) * 0.95).toFixed(2))),
      });
      lossPct.push({ timeMs: t, value: 0 });
    }
    portRxBps.push({
      timeMs: t,
      value: Math.max(0, Math.round(basePortRx * (1 + 0.2 * wave))),
    });
    portTxBps.push({
      timeMs: t,
      value: Math.max(0, Math.round(basePortTx * (1 + 0.18 * wave2))),
    });
  }

  // Gera séries coerentes para o perfil específico da classe (PLC, GPS, Câmera...) no modo Lab
  for (const chart of profile.charts) {
    const series: ProfiledChartSeries[] = chart.metrics.map((m, mIdx) => {
      const pts: TimeValuePoint[] = [];
      const baseVal =
        m.unit === 'sat'
          ? 11 + (seed % 4)
          : m.unit === 'hdop'
          ? 0.9 + (seed % 4) * 0.15
          : m.unit === 'fps'
          ? 24 + (seed % 6)
          : m.unit === '%'
          ? 28 + (seed % 18)
          : 12 + (seed % 8);
      for (let i = 0; i <= numSamples; i++) {
        if (i > cutoffIdx) {
          continue;
        }
        const t = startMs + i * stepMs;
        const w = Math.sin((i + seed + mIdx * 3) * 0.37);
        const amp = m.unit === 'hdop' ? 0.18 : m.unit === 'sat' ? 1.2 : baseVal * 0.12;
        const v = Math.max(0, Number((baseVal + w * amp).toFixed(m.unit === 'hdop' ? 2 : 1)));
        pts.push({ timeMs: t, value: m.unit === 'sat' ? Math.round(v) : v });
      }
      return {
        label: m.label,
        color: m.color || (mIdx === 0 ? '#38BDF8' : '#EAB839'),
        unit: m.unit,
        stepped: m.stepped,
        points: pts,
      };
    });
    if (series.length > 0) {
      profiledCharts.push({
        id: chart.id,
        title: chart.title,
        unit: chart.unit,
        minY: chart.minY,
        maxY: chart.maxY,
        series,
      });
    }
  }

  return {
    deviceId: device.device_id,
    profileId: profile.id,
    profileLabel: profile.label,
    source: 'simulated',
    pingStatus,
    rttMs,
    lossPct,
    portRxBps,
    portTxBps,
    profiledCharts,
    customSeries: [],
  };
}

/**
 * Consulta histórica sob demanda via `getDataSourceSrv()` APENAS para 1 dispositivo de borda
 * (e a sua porta dedicada no switch pai), protegendo o TimescaleDB.
 */
export async function fetchOnDemandEdgeDeviceHistory(params: {
  device: EdgeDevice;
  parentNode?: TopologyNode;
  panelData: PanelData;
  telemetry?: EdgeDeviceTelemetry;
  patterns?: Partial<ZabbixPatternOptions>;
  simulationPreset?: SimulationPreset;
  edgeDeviceGroupFilter?: string;
  edgeDeviceProfilesJson?: string;
}): Promise<EdgeDeviceHistoryBundle> {
  const {
    device,
    parentNode,
    panelData,
    telemetry,
    patterns,
    simulationPreset = 'off',
    edgeDeviceGroupFilter = '/.*/',
    edgeDeviceProfilesJson,
  } = params;
  const profile = resolveDeviceTypeProfile(device.device_type, edgeDeviceProfilesJson);
  const toMs = panelData.timeRange?.to?.valueOf?.() ?? Date.now();
  const fromMs = panelData.timeRange?.from?.valueOf?.() ?? toMs - 60 * 60_000;

  if (simulationPreset && simulationPreset !== 'off') {
    return buildSimulatedEdgeDeviceHistory({ device, telemetry, fromMs, toMs, profile });
  }

  const rawTargets = (panelData.request?.targets ?? []) as Array<Record<string, any>>;
  const zabbixTarget = rawTargets.find((t) => {
    if (!t || t.hide) {
      return false;
    }
    const dsType = String(t.datasource?.type ?? '').toLowerCase();
    return (
      dsType.includes('zabbix') ||
      (dsType !== '' && !dsType.includes('infinity') && t.host !== undefined)
    );
  });

  if (zabbixTarget && zabbixTarget.datasource) {
    try {
      const ds = await getDataSourceSrv().get(zabbixTarget.datasource);
      if (ds && typeof ds.query === 'function') {
        const hostCandidates = [
          device.zabbix_host,
          device.name,
          device.ip,
          parentNode?.hostname,
          parentNode?.ip,
        ]
          .map((s) => (s || '').trim())
          .filter(Boolean)
          .map(escapeRegexLiteral);

        const uniqueCandidates = Array.from(new Set(hostCandidates));
        const hostRegex =
          uniqueCandidates.length > 1
            ? `/^(${uniqueCandidates.join('|')})$/`
            : uniqueCandidates.length === 1
            ? `/^${uniqueCandidates[0]}$/`
            : device.name;

        const groupFilter = (edgeDeviceGroupFilter || '/.*/').trim() || '/.*/';
        const itemFilter = buildEdgeProfileZabbixItemFilter(profile);

        const scopedTarget = {
          ...zabbixTarget,
          refId: 'DRAWER_EDGE_ONDEMAND',
          resultFormat: 'time_series',
          group:
            typeof zabbixTarget.group === 'object' && zabbixTarget.group !== null
              ? { ...zabbixTarget.group, filter: groupFilter }
              : { filter: groupFilter },
          host:
            typeof zabbixTarget.host === 'object' && zabbixTarget.host !== null
              ? { ...zabbixTarget.host, filter: hostRegex }
              : { filter: hostRegex },
          item:
            typeof zabbixTarget.item === 'object' && zabbixTarget.item !== null
              ? { ...zabbixTarget.item, filter: itemFilter }
              : { filter: itemFilter },
        };

        const req = {
          ...(panelData.request ?? {}),
          requestId: `vale-topology-edge-drawer-${device.device_id}-${Date.now()}`,
          range: panelData.timeRange,
          targets: [scopedTarget],
          maxDataPoints: 180,
        };

        const resp = await unwrapQueryResponse(ds.query(req as any));
        const frames = (resp.data ?? []).filter((f): f is DataFrame => Boolean(f && f.fields));
        if (frames.length > 0) {
          const extracted = extractEdgeDeviceHistoryFromFrames({
            frames,
            device,
            parentNode,
            patterns,
            profile,
          });
          if (extracted.source !== 'empty') {
            extracted.source = 'ondemand_datasource';
            return extracted;
          }
        }
      }
    } catch {
      // Fallback para séries carregadas no painel
    }
  }

  return extractEdgeDeviceHistoryFromFrames({
    frames: panelData.series,
    device,
    parentNode,
    patterns,
    profile,
  });
}

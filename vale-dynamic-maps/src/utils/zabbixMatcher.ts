import type { DataFrame, Field } from '@grafana/data';
import {
  DEFAULT_ZABBIX_PATTERNS,
  EdgeDevice,
  EdgeDeviceTelemetry,
  EdgeTelemetry,
  OperationalStatus,
  PortTelemetry,
  SwitchTelemetry,
  TopologyEdge,
  TopologyNode,
  ZabbixPatternOptions,
  ZabbixProblemItem,
} from '../types';
import { extractInterfaceFromMetricName, interfacesMatch, normalizeInterfaceName } from './interfaceNormalizer';

export interface TelemetryIndex {
  byNodeId: Record<string, SwitchTelemetry>;
  byEdgeId: Record<string, EdgeTelemetry>;
  byDeviceId: Record<string, EdgeDeviceTelemetry>;
  lastUpdatedMs?: number;
}

interface ExtractedSeriesItem {
  hostCandidate: string;
  metricName: string;
  fullText: string;
  lastValue: number | undefined;
  labels: Record<string, string>;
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

/**
 * Lê o último valor numérico não-nulo de um campo (padrão Vale getLastNonNullValue).
 */
export function getLastNonNullNumber(field: Field): number | undefined {
  const len = field.values.length;
  for (let i = len - 1; i >= 0; i--) {
    const v = field.values[i];
    if (v !== null && v !== undefined && v !== '') {
      const n = typeof v === 'number' ? v : Number(v);
      if (Number.isFinite(n)) {
        return n;
      }
    }
  }
  return undefined;
}

function isTopologyTableFrame(frame: DataFrame): boolean {
  const names = new Set(frame.fields.map((f) => f.name.toLowerCase()));
  if (names.has('nodes') || names.has('edges') || names.has('edge_devices')) {
    return true;
  }
  if (names.has('node_id') && names.has('x') && names.has('y')) {
    return true;
  }
  if (names.has('source_id') && names.has('target_id')) {
    return true;
  }
  if (names.has('parent_node_id') && names.has('device_id')) {
    return true;
  }
  return false;
}

function isZabbixProblemsFrame(frame: DataFrame): boolean {
  const names = new Set(frame.fields.map((f) => f.name.toLowerCase().trim()));
  const hasHost = names.has('host') || names.has('hostname') || names.has('hosts');
  const hasProblem = names.has('problem') || names.has('description') || names.has('trigger');
  return hasHost && hasProblem;
}

function parseZabbixSeverity(raw: unknown): number {
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    return Math.max(0, Math.min(5, Math.round(raw)));
  }
  const s = String(raw ?? '').trim().toLowerCase();
  const num = Number(s);
  if (s !== '' && Number.isFinite(num)) {
    return Math.max(0, Math.min(5, Math.round(num)));
  }
  if (s.includes('disaster')) {
    return 5;
  }
  if (s.includes('high') || s.includes('alta') || s.includes('crit')) {
    return 4;
  }
  if (s.includes('average') || s.includes('média') || s.includes('media')) {
    return 3;
  }
  if (s.includes('warn') || s.includes('atenção') || s.includes('atencao')) {
    return 2;
  }
  if (s.includes('info')) {
    return 1;
  }
  return 2;
}

function parseZabbixAck(raw: unknown): boolean {
  if (typeof raw === 'boolean') {
    return raw;
  }
  const s = String(raw ?? '').trim().toLowerCase();
  return s === '1' || s === 'true' || s === 'yes' || s === 'sim' || s === 'acknowledged';
}

/**
 * Extrai Triggers/Problems ativos de DataFrames retornados pelo `alexanderzobnin-zabbix-datasource`
 * no modo Problems (`queryType: "2"`). 100% plug-and-play com qualquer template Zabbix.
 */
export function extractZabbixProblems(series: DataFrame[]): { problems: ZabbixProblemItem[]; maxTimeMs?: number } {
  const problems: ZabbixProblemItem[] = [];
  let maxTimeMs: number | undefined;

  for (const frame of series) {
    if (!frame || frame.length === 0 || !isZabbixProblemsFrame(frame)) {
      continue;
    }
    const fieldByLower = new Map<string, Field>();
    for (const f of frame.fields) {
      fieldByLower.set(f.name.toLowerCase().trim(), f);
    }

    const hostField = fieldByLower.get('host') || fieldByLower.get('hostname') || fieldByLower.get('hosts');
    const probField = fieldByLower.get('problem') || fieldByLower.get('description') || fieldByLower.get('trigger');
    const sevField = fieldByLower.get('severity') || fieldByLower.get('priority');
    const ackField = fieldByLower.get('acknowledged') || fieldByLower.get('ack');
    const opdataField = fieldByLower.get('operational data') || fieldByLower.get('opdata');
    const timeField = fieldByLower.get('time') || fieldByLower.get('clock') || fieldByLower.get('last change');
    const eventField = fieldByLower.get('eventid') || fieldByLower.get('event id') || fieldByLower.get('id');

    if (!hostField || !probField) {
      continue;
    }

    for (let i = 0; i < frame.length; i++) {
      const host = String(hostField.values[i] ?? '').trim();
      const problem = String(probField.values[i] ?? '').trim();
      if (!host || !problem) {
        continue;
      }
      const severity = sevField ? parseZabbixSeverity(sevField.values[i]) : 2;
      const acknowledged = ackField ? parseZabbixAck(ackField.values[i]) : false;
      const opdata = opdataField ? String(opdataField.values[i] ?? '').trim() || undefined : undefined;
      const eventId = eventField ? String(eventField.values[i] ?? '').trim() || undefined : undefined;

      let timeMs: number | undefined;
      if (timeField) {
        const rawT = timeField.values[i];
        const numT = typeof rawT === 'number' ? rawT : Number(rawT);
        if (Number.isFinite(numT) && numT > 1_000_000_000) {
          timeMs = numT < 10_000_000_000 ? numT * 1000 : numT;
          if (maxTimeMs === undefined || timeMs > maxTimeMs) {
            maxTimeMs = timeMs;
          }
        }
      }

      problems.push({
        eventId,
        host,
        problem,
        severity,
        acknowledged,
        opdata,
        timeMs,
      });
    }
  }

  return { problems, maxTimeMs };
}

/**
 * Extrai séries numéricas de telemetria Zabbix (suporta History e Trends: Value, avg, min, max)
 * sem jamais fazer fallback cruzado por refId.
 */
function extractTelemetryItems(series: DataFrame[]): { items: ExtractedSeriesItem[]; maxTimeMs?: number } {
  const items: ExtractedSeriesItem[] = [];
  let maxTimeMs: number | undefined;

  for (const frame of series) {
    if (!frame || frame.length === 0 || isTopologyTableFrame(frame) || isZabbixProblemsFrame(frame)) {
      continue;
    }

    // Captura maior timestamp real do datasource Zabbix
    for (const tf of frame.fields) {
      if (tf.type === 'time' || tf.name.toLowerCase() === 'time') {
        const lastT = getLastNonNullNumber(tf);
        if (lastT !== undefined && lastT > 1_000_000_000) {
          const ms = lastT < 10_000_000_000 ? lastT * 1000 : lastT;
          if (maxTimeMs === undefined || ms > maxTimeMs) {
            maxTimeMs = ms;
          }
        }
      }
    }

    const numericFields = frame.fields.filter((f) => f.type === 'number');
    for (const field of numericFields) {
      // Ignora campos de timestamp disfarçados de número
      const lowerFieldName = field.name.toLowerCase();
      if (lowerFieldName === 'time' || lowerFieldName === 'timestamp') {
        continue;
      }

      const lastValue = getLastNonNullNumber(field);
      const labels: Record<string, string> = {};
      if (field.labels) {
        for (const [k, v] of Object.entries(field.labels)) {
          labels[k.toLowerCase()] = String(v);
        }
      }

      const rawDisplayName = (
        field.config?.displayNameFromDS ||
        field.config?.displayName ||
        frame.name ||
        field.name ||
        ''
      )
        .replace(/\s*\[(avg|min|max)\]\s*$/i, '')
        .trim();

      let hostCandidate = labels.host || labels.hostname || labels.instance || '';
      let metricName = labels.item || labels.metric || rawDisplayName;

      // Padrão Zabbix no Grafana: "HOST: Item Name"
      if (!hostCandidate && rawDisplayName.includes(':')) {
        const idx = rawDisplayName.indexOf(':');
        const left = rawDisplayName.slice(0, idx).trim();
        const right = rawDisplayName.slice(idx + 1).trim();
        if (left && right && !/^interface\b/i.test(left)) {
          hostCandidate = left;
          metricName = right;
        }
      }

      items.push({
        hostCandidate,
        metricName,
        fullText: `${hostCandidate} ${metricName} ${frame.name ?? ''} ${field.name}`.trim(),
        lastValue,
        labels,
      });
    }
  }

  return { items, maxTimeMs };
}

function matchHost(
  item: ExtractedSeriesItem,
  hostnameLower: string,
  ipLower: string
): 'hostname' | 'ip' | undefined {
  const candidateLower = item.hostCandidate.toLowerCase();
  if (candidateLower) {
    if (hostnameLower && candidateLower === hostnameLower) {
      return 'hostname';
    }
    if (ipLower && candidateLower === ipLower) {
      return 'ip';
    }
    return undefined;
  }

  // Fallback quando o datasource não colocou label host nem prefixo "HOST:" — verifica menção exata
  const fullLower = item.fullText.toLowerCase();
  if (hostnameLower && fullLower.includes(hostnameLower)) {
    return 'hostname';
  }
  if (ipLower && fullLower.includes(ipLower)) {
    return 'ip';
  }
  return undefined;
}

function getOrCreatePort(telemetry: SwitchTelemetry, portKey: string): PortTelemetry {
  if (!telemetry.ports[portKey]) {
    telemetry.ports[portKey] = { portNormalized: portKey };
  }
  return telemetry.ports[portKey];
}

function findPortTelemetry(sw: SwitchTelemetry | undefined, rawPort: string): PortTelemetry | undefined {
  if (!sw || !rawPort) {
    return undefined;
  }
  const norm = normalizeInterfaceName(rawPort);
  if (sw.ports[norm]) {
    return sw.ports[norm];
  }
  for (const [k, v] of Object.entries(sw.ports)) {
    if (interfacesMatch(k, rawPort)) {
      return v;
    }
  }
  return undefined;
}

export interface MatchTelemetryInput {
  series: DataFrame[];
  nodes: TopologyNode[];
  edges: TopologyEdge[];
  edgeDevices: EdgeDevice[];
  patterns?: Partial<ZabbixPatternOptions>;
  trafficWarnPct?: number;
  trafficCritPct?: number;
}

/**
 * Motor resiliente de cruzamento Topologia x Zabbix:
 *  - Switches: hostname (case-insensitive) com fallback por IP.
 *  - Portas: normalização Gi1/0/6 <-> GigabitEthernet1/0/6 <-> 1/0/6 e regex antes de ({#IFALIAS}).
 *  - Sem dados: retorna status 'nodata' (nunca inventa dado nem cruza refId).
 */
export function matchZabbixTelemetry(input: MatchTelemetryInput): TelemetryIndex {
  const patterns: ZabbixPatternOptions = { ...DEFAULT_ZABBIX_PATTERNS, ...(input.patterns ?? {}) };
  const warnPct = input.trafficWarnPct ?? 70;
  const critPct = input.trafficCritPct ?? 85;

  const rx = {
    ping: compileRegex(patterns.pingPattern),
    loss: compileRegex(patterns.lossPattern),
    rtt: compileRegex(patterns.rttPattern),
    snmp: compileRegex(patterns.snmpPattern),
    uptime: compileRegex(patterns.uptimePattern),
    cpu: compileRegex(patterns.cpuPattern),
    mem: compileRegex(patterns.memPattern),
    temp: compileRegex(patterns.tempPattern),
    rx: compileRegex(patterns.rxPattern),
    tx: compileRegex(patterns.txPattern),
    ifStatus: compileRegex(patterns.ifStatusPattern),
    ifSpeed: compileRegex(patterns.ifSpeedPattern),
    ifDuplex: compileRegex(patterns.ifDuplexPattern),
    ifErrors: compileRegex(patterns.ifErrorsPattern),
    ifDiscards: compileRegex(patterns.ifDiscardsPattern),
    rfRssi: compileRegex(patterns.rfRssiPattern),
    rfSnr: compileRegex(patterns.rfSnrPattern),
  };

  const { items, maxTimeMs: itemsMaxTimeMs } = extractTelemetryItems(input.series);
  const { problems: zabbixProblems, maxTimeMs: problemsMaxTimeMs } = extractZabbixProblems(input.series);
  const maxTimeMs =
    itemsMaxTimeMs !== undefined && problemsMaxTimeMs !== undefined
      ? Math.max(itemsMaxTimeMs, problemsMaxTimeMs)
      : itemsMaxTimeMs ?? problemsMaxTimeMs;

  const problemsByHostLower = new Map<string, ZabbixProblemItem[]>();
  for (const p of zabbixProblems) {
    const key = p.host.trim().toLowerCase();
    if (!key) {
      continue;
    }
    const list = problemsByHostLower.get(key) ?? [];
    list.push(p);
    problemsByHostLower.set(key, list);
  }

  const byNodeId: Record<string, SwitchTelemetry> = {};

  for (const node of input.nodes) {
    const sw: SwitchTelemetry = {
      status: 'nodata',
      inMaintenance: Boolean(node.in_maintenance),
      acknowledged: Boolean(node.acknowledged),
      ports: {},
    };
    const hostLower = node.hostname.toLowerCase();
    const ipLower = node.ip.toLowerCase();

    for (const item of items) {
      const matchedBy = matchHost(item, hostLower, ipLower);
      if (!matchedBy) {
        continue;
      }
      if (!sw.matchedBy || matchedBy === 'hostname') {
        sw.matchedBy = matchedBy;
      }
      if (item.labels.maintenance === '1' || item.labels.in_maintenance === '1' || item.labels.maintenance === 'true') {
        sw.inMaintenance = true;
      }
      if (item.labels.acknowledged === '1' || item.labels.ack === '1' || item.labels.acknowledged === 'true') {
        sw.acknowledged = true;
      }
      if (item.lastValue === undefined) {
        continue;
      }

      const metric = item.metricName;
      if (/\bmaintenance\b/i.test(metric) && item.lastValue > 0) {
        sw.inMaintenance = true;
        continue;
      }
      if (/\b(acknowledged|event\s*ack)\b/i.test(metric) && item.lastValue > 0) {
        sw.acknowledged = true;
        continue;
      }
      const ifaceNorm = extractInterfaceFromMetricName(metric);

      if (ifaceNorm) {
        const port = getOrCreatePort(sw, ifaceNorm);
        if (/(\[?\bREP[\s_-]*ALT\b\]?|\bRSTP[\s_-]*BLK\b)/i.test(metric)) {
          port.isRepAlt = true;
        }
        if (rx.rx?.test(metric)) {
          port.rxBps = item.lastValue;
        } else if (rx.tx?.test(metric)) {
          port.txBps = item.lastValue;
        } else if (rx.ifStatus?.test(metric)) {
          port.operStatus = item.lastValue;
        } else if (rx.ifSpeed?.test(metric)) {
          port.speedBps = item.lastValue;
        } else if (rx.ifDuplex?.test(metric)) {
          port.duplex = item.lastValue;
        } else if (rx.ifErrors?.test(metric)) {
          if (/out/i.test(metric)) {
            port.outErrors = item.lastValue;
          } else {
            port.inErrors = item.lastValue;
          }
        } else if (rx.ifDiscards?.test(metric)) {
          port.inDiscards = item.lastValue;
        }
        continue;
      }

      // Métricas de saúde do switch / rádio
      if (rx.loss?.test(metric)) {
        sw.icmpLoss = item.lastValue;
      } else if (rx.rtt?.test(metric)) {
        sw.icmpSec = item.lastValue;
      } else if (rx.ping?.test(metric)) {
        sw.icmpPing = item.lastValue;
      } else if (rx.snmp?.test(metric)) {
        sw.snmpAvailable = item.lastValue;
      } else if (rx.uptime?.test(metric)) {
        sw.uptimeSec = item.lastValue;
      } else if (rx.cpu?.test(metric)) {
        sw.cpuUtil = item.lastValue;
      } else if (rx.mem?.test(metric)) {
        sw.memUtil = item.lastValue;
      } else if (rx.temp?.test(metric)) {
        sw.temperature = item.lastValue;
      } else if (rx.rfRssi?.test(metric)) {
        sw.rfRssi = item.lastValue;
      } else if (rx.rfSnr?.test(metric)) {
        sw.rfSnr = item.lastValue;
      }
    }

    // Deriva status operacional do switch
    if (sw.icmpPing !== undefined) {
      if (sw.icmpPing === 0) {
        sw.status = 'down';
      } else if ((sw.icmpLoss !== undefined && sw.icmpLoss >= 20) || (sw.cpuUtil !== undefined && sw.cpuUtil >= 85)) {
        sw.status = 'warning';
      } else {
        sw.status = 'up';
      }
    } else if (sw.snmpAvailable !== undefined) {
      sw.status = sw.snmpAvailable > 0 ? 'up' : 'down';
    } else if (sw.cpuUtil !== undefined || Object.keys(sw.ports).length > 0) {
      sw.status = 'up';
    } else {
      sw.status = 'nodata';
    }

    // Triggers/Problems ativos do Zabbix associados ao switch
    const hostProblems = [
      ...(problemsByHostLower.get(hostLower) ?? []),
      ...(ipLower && ipLower !== hostLower ? problemsByHostLower.get(ipLower) ?? [] : []),
    ];
    if (hostProblems.length > 0) {
      sw.activeProblems = hostProblems;
      if (hostProblems.every((p) => p.acknowledged)) {
        sw.acknowledged = true;
      }
      const hasActionableTrigger = hostProblems.some((p) => p.severity >= 2);
      if (hasActionableTrigger && (sw.status === 'up' || sw.status === 'nodata')) {
        sw.status = 'warning';
      }
    }

    byNodeId[node.node_id] = sw;
  }

  // Enlaces
  const byEdgeId: Record<string, EdgeTelemetry> = {};
  for (const edge of input.edges) {
    const srcSw = byNodeId[edge.source_id];
    const dstSw = byNodeId[edge.target_id];
    const srcPort = findPortTelemetry(srcSw, edge.source_port);
    const dstPort = findPortTelemetry(dstSw, edge.target_port);

    // Fallback bidirecional: se a porta de origem não reportar RX/TX (ex.: switch sem SNMP),
    // recupera automaticamente invertendo TX/RX da porta do switch vizinho!
    const rxBps = srcPort?.rxBps ?? dstPort?.txBps;
    const txBps = srcPort?.txBps ?? dstPort?.rxBps;
    const trafficFromPeerFallback = Boolean(
      srcPort?.rxBps === undefined &&
        srcPort?.txBps === undefined &&
        (dstPort?.txBps !== undefined || dstPort?.rxBps !== undefined)
    );
    const nominalBps =
      srcPort?.speedBps || dstPort?.speedBps || (edge.speed_mbps > 0 ? edge.speed_mbps * 1_000_000 : 1_000_000_000);

    const maxTraffic = Math.max(rxBps ?? 0, txBps ?? 0);
    const utilizationPct =
      rxBps !== undefined || txBps !== undefined ? Math.min(100, (maxTraffic / nominalBps) * 100) : undefined;

    const totalErrors =
      (srcPort?.inErrors ?? 0) +
      (srcPort?.outErrors ?? 0) +
      (srcPort?.inDiscards ?? 0) +
      (dstPort?.inErrors ?? 0) +
      (dstPort?.outErrors ?? 0) +
      (dstPort?.inDiscards ?? 0);

    const isHalfDuplex = srcPort?.duplex === 2 || dstPort?.duplex === 2;
    const hasL1Error = totalErrors > 0 || isHalfDuplex;

    const isRepBlocked = Boolean(edge.is_blocked || srcPort?.isRepAlt || dstPort?.isRepAlt);
    let status: EdgeTelemetry['status'] = 'nodata';
    if (isRepBlocked) {
      // [REP ALT] / RSTP Blocking é redundância saudável!
      status = 'blocked';
    } else if (
      srcSw?.status === 'down' ||
      dstSw?.status === 'down' ||
      srcPort?.operStatus === 2 ||
      dstPort?.operStatus === 2
    ) {
      status = 'down';
    } else if (
      (utilizationPct !== undefined && (utilizationPct >= critPct || utilizationPct >= warnPct)) ||
      hasL1Error
    ) {
      status = 'warning';
    } else if (
      srcPort?.operStatus === 1 ||
      dstPort?.operStatus === 1 ||
      rxBps !== undefined ||
      txBps !== undefined ||
      (srcSw?.status === 'up' && dstSw?.status === 'up')
    ) {
      status = 'up';
    }

    byEdgeId[edge.edge_id] = {
      status,
      rxBps,
      txBps,
      trafficFromPeerFallback,
      utilizationPct,
      hasL1Error,
      isHalfDuplex,
      totalErrors,
      rfRssi: edge.is_rf ? srcSw?.rfRssi ?? dstSw?.rfRssi : undefined,
      rfSnr: edge.is_rf ? srcSw?.rfSnr ?? dstSw?.rfSnr : undefined,
    };
  }

  // Dispositivos de borda (tolerante a lista vazia `[]` em salas novas / Zona Safety)
  const byDeviceId: Record<string, EdgeDeviceTelemetry> = {};
  for (const dev of input.edgeDevices ?? []) {
    const targetHost = (dev.zabbix_host || dev.name || '').trim().toLowerCase();
    const targetIp = (dev.ip || '').trim().toLowerCase();
    let devStatus: OperationalStatus = 'nodata';
    let icmpPing: number | undefined;
    let icmpLoss: number | undefined;
    let icmpSec: number | undefined;
    let uptimeSec: number | undefined;
    let inMaintenance = Boolean(dev.in_maintenance);
    let acknowledged = Boolean(dev.acknowledged);
    const customMetrics: NonNullable<EdgeDeviceTelemetry['customMetrics']> = [];

    for (const item of items) {
      if (item.lastValue === undefined) {
        continue;
      }
      const matched = matchHost(item, targetHost, targetIp);
      if (!matched) {
        continue;
      }
      if (item.labels.maintenance === '1' || item.labels.in_maintenance === '1' || item.labels.maintenance === 'true') {
        inMaintenance = true;
      }
      if (item.labels.acknowledged === '1' || item.labels.ack === '1' || item.labels.acknowledged === 'true') {
        acknowledged = true;
      }
      const m = item.metricName;
      if (/\bmaintenance\b/i.test(m)) {
        if (item.lastValue > 0) {
          inMaintenance = true;
        }
      } else if (/\b(acknowledged|event\s*ack)\b/i.test(m)) {
        if (item.lastValue > 0) {
          acknowledged = true;
        }
      } else if (rx.loss?.test(m)) {
        icmpLoss = item.lastValue;
      } else if (rx.rtt?.test(m)) {
        icmpSec = item.lastValue;
      } else if (rx.ping?.test(m)) {
        icmpPing = item.lastValue;
        devStatus = item.lastValue > 0 ? 'up' : 'down';
      } else if (rx.uptime?.test(m)) {
        uptimeSec = item.lastValue;
      } else if (!extractInterfaceFromMetricName(m) && customMetrics.length < 8) {
        customMetrics.push({ name: m, value: item.lastValue });
      }
    }

    const parentSw = byNodeId[dev.parent_node_id];
    const parentPort = findPortTelemetry(parentSw, dev.switch_port);

    // Zona C (1:1 via porta do switch): se o ativo não possui ping ICMP direto, deriva saúde física pela porta do switch pai
    if (devStatus === 'nodata' && parentPort?.operStatus !== undefined) {
      devStatus = parentPort.operStatus === 1 ? 'up' : parentPort.operStatus === 2 ? 'down' : 'nodata';
    } else if (devStatus === 'up' && icmpLoss !== undefined && icmpLoss >= 20) {
      devStatus = 'warning';
    }

    const cableMovedSuspected = icmpPing !== undefined && icmpPing > 0 && parentPort?.operStatus === 2;
    const portErrors =
      parentPort &&
      (parentPort.inErrors !== undefined ||
        parentPort.outErrors !== undefined ||
        parentPort.inDiscards !== undefined)
        ? (parentPort.inErrors ?? 0) + (parentPort.outErrors ?? 0) + (parentPort.inDiscards ?? 0)
        : undefined;

    // Triggers/Problems ativos do Zabbix associados ao dispositivo de borda
    const devProblems = [
      ...(targetHost ? problemsByHostLower.get(targetHost) ?? [] : []),
      ...(targetIp && targetIp !== targetHost ? problemsByHostLower.get(targetIp) ?? [] : []),
    ];
    if (devProblems.length > 0) {
      if (devProblems.every((p) => p.acknowledged)) {
        acknowledged = true;
      }
      const maxSev = Math.max(...devProblems.map((p) => p.severity));
      if (maxSev >= 2 && (devStatus === 'up' || devStatus === 'nodata')) {
        devStatus = 'warning';
      }
    }

    byDeviceId[dev.device_id] = {
      status: devStatus,
      cableMovedSuspected,
      inMaintenance,
      acknowledged,
      icmpPing,
      icmpLoss,
      icmpSec,
      uptimeSec,
      portOperStatus: parentPort?.operStatus,
      portRxBps: parentPort?.rxBps,
      portTxBps: parentPort?.txBps,
      portErrors,
      customMetrics: customMetrics.length > 0 ? customMetrics : undefined,
      activeProblems: devProblems.length > 0 ? devProblems : undefined,
    };
  }

  return { byNodeId, byEdgeId, byDeviceId, lastUpdatedMs: maxTimeMs };
}

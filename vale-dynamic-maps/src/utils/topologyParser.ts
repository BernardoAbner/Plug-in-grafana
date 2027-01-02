import { DataFrame } from '@grafana/data';
import {
  ColumnMappingOptions,
  DEFAULT_COLUMN_MAPPING,
  EdgeDevice,
  ParsedTopology,
  TopologyEdge,
  TopologyMeta,
  TopologyNode,
} from '../types';

function toStr(val: unknown, fallback = ''): string {
  if (val === null || val === undefined) {
    return fallback;
  }
  return String(val).trim();
}

function toNum(val: unknown, fallback = 0): number {
  if (typeof val === 'number' && Number.isFinite(val)) {
    return val;
  }
  if (typeof val === 'string' && val.trim() !== '') {
    const parsed = Number(val.replace(',', '.'));
    if (Number.isFinite(parsed)) {
      return parsed;
    }
  }
  return fallback;
}

function toBool(val: unknown, fallback = false): boolean {
  if (typeof val === 'boolean') {
    return val;
  }
  if (typeof val === 'number') {
    return val !== 0;
  }
  if (typeof val === 'string') {
    const lower = val.trim().toLowerCase();
    if (lower === 'true' || lower === '1' || lower === 'yes' || lower === 'sim') {
      return true;
    }
    if (lower === 'false' || lower === '0' || lower === 'no' || lower === 'nao' || lower === 'não' || lower === '') {
      return false;
    }
  }
  return fallback;
}

function findFieldValueGetter(frame: DataFrame, columnName: string): ((rowIndex: number) => unknown) | undefined {
  if (!columnName) {
    return undefined;
  }
  const target = columnName.trim().toLowerCase();
  const field = frame.fields.find((f) => f.name.trim().toLowerCase() === target);
  if (!field) {
    return undefined;
  }
  return (rowIndex: number) => field.values[rowIndex];
}

function frameHasColumn(frame: DataFrame, columnName: string): boolean {
  if (!columnName) {
    return false;
  }
  const target = columnName.trim().toLowerCase();
  return frame.fields.some((f) => f.name.trim().toLowerCase() === target);
}

function parseNodeRecord(rec: Record<string, unknown>, cols: ColumnMappingOptions): TopologyNode | null {
  const nodeId = toStr(rec[cols.nodeIdCol] ?? rec.node_id);
  const hostname = toStr(rec[cols.hostnameCol] ?? rec.hostname, nodeId);
  if (!nodeId && !hostname) {
    return null;
  }
  const finalId = nodeId || hostname;
  return {
    node_id: finalId,
    hostname: hostname || finalId,
    label: toStr(rec[cols.labelCol] ?? rec.label, hostname || finalId),
    ip: toStr(rec[cols.ipCol] ?? rec.ip),
    ring_id: toStr(rec[cols.ringIdCol] ?? rec.ring_id, 'GERAL'),
    role: toStr(rec[cols.roleCol] ?? rec.role, 'access').toLowerCase(),
    x: toNum(rec[cols.xCol] ?? rec.x, 0),
    y: toNum(rec[cols.yCol] ?? rec.y, 0),
    coord_locked: toBool(rec[cols.coordLockedCol] ?? rec.coord_locked, false),
    review_status: toStr(rec[cols.reviewStatusCol] ?? rec.review_status, 'confirmed').toLowerCase(),
    vendor_model: toStr(rec[cols.vendorModelCol] ?? rec.vendor_model),
    is_ring_aggregator: toBool(rec[cols.isRingAggregatorCol] ?? rec.is_ring_aggregator, false),
    drill_target_sala: toStr(rec[cols.drillTargetSalaCol] ?? rec.drill_target_sala),
    in_maintenance: toBool(
      rec.in_maintenance ?? rec.maintenance ?? rec.maintenance_status,
      false
    ),
    acknowledged: toBool(rec.acknowledged ?? rec.ack, false),
  };
}

/**
 * Sanitiza nomes de interface física contra erros de parse de `description`/`ifAlias` no script exportador
 * (ex.: `"DOWN"`, `"UP::HOSTNAME::10.x.x.x"`, `"TU-..."`), aceitando apenas identificadores reais de porta/canal.
 */
export function sanitizePhysicalPortLabel(raw: string): string {
  const s = (raw || '').trim();
  if (!s) {
    return '';
  }
  if (/^(up|down|unknown|null|none|n\/a|-)$/i.test(s)) {
    return '';
  }
  if (s.includes('::') || s.includes('>')) {
    return '';
  }
  // Aceita padrões legítimos de interfaces OT/IT: Gi1/0/1, 2x Gi0/1..2, Fa0/1, Te1/1/1, Eth1, Po16, RF1, WLAN, 1/1/1, Slot/Port
  if (/^(\d+x\s+)?(gi|gig|fa|fast|te|ten|tw|fo|hu|eth|en|po|port|rf|radio|wlan|wifi|lo|vl|se|br|\d+\/\d+)/i.test(s)) {
    return s;
  }
  return '';
}

function parseEdgeRecord(rec: Record<string, unknown>, cols: ColumnMappingOptions, index: number): TopologyEdge | null {
  const sourceId = toStr(rec[cols.sourceIdCol] ?? rec.source_id);
  const targetId = toStr(rec[cols.targetIdCol] ?? rec.target_id);
  if (!sourceId || !targetId) {
    return null;
  }
  return {
    edge_id: toStr(rec[cols.edgeIdCol] ?? rec.edge_id, `LNK-${index + 1}`),
    source_id: sourceId,
    target_id: targetId,
    source_port: sanitizePhysicalPortLabel(toStr(rec[cols.sourcePortCol] ?? rec.source_port)),
    target_port: sanitizePhysicalPortLabel(toStr(rec[cols.targetPortCol] ?? rec.target_port)),
    ring_id: toStr(rec[cols.edgeRingIdCol] ?? rec.ring_id),
    speed_mbps: toNum(rec[cols.speedMbpsCol] ?? rec.speed_mbps, 1000),
    media_type: toStr(rec[cols.mediaTypeCol] ?? rec.media_type),
    is_rf: toBool(rec[cols.isRfCol] ?? rec.is_rf, false),
    is_blocked: toBool(rec[cols.isBlockedCol] ?? rec.is_blocked, false),
    review_status: toStr(rec[cols.edgeReviewStatusCol] ?? rec.review_status, 'confirmed').toLowerCase(),
  };
}

function parseEdgeDeviceRecord(
  rec: Record<string, unknown>,
  cols: ColumnMappingOptions,
  index: number
): EdgeDevice | null {
  const parentNodeId = toStr(rec[cols.parentNodeIdCol] ?? rec.parent_node_id);
  const name = toStr(rec[cols.deviceNameCol] ?? rec.name);
  if (!parentNodeId || !name) {
    return null;
  }
  return {
    device_id: toStr(rec[cols.deviceIdCol] ?? rec.device_id, `DEV-${index + 1}`),
    parent_node_id: parentNodeId,
    switch_port: toStr(rec[cols.switchPortCol] ?? rec.switch_port),
    name,
    ip: toStr(rec[cols.deviceIpCol] ?? rec.ip),
    device_type: toStr(rec[cols.deviceTypeCol] ?? rec.device_type, 'ot_borda'),
    zabbix_host: toStr(rec[cols.zabbixHostCol] ?? rec.zabbix_host),
    speed_mbps: toNum(rec[cols.deviceSpeedCol] ?? rec.speed_mbps, 100),
    duplex: toStr(rec[cols.duplexCol] ?? rec.duplex, 'Unknown'),
    dep_nivel: toStr(rec[cols.depNivelCol] ?? rec.dep_nivel, 'porta'),
    in_maintenance: toBool(
      rec.in_maintenance ?? rec.maintenance ?? rec.maintenance_status,
      false
    ),
    acknowledged: toBool(rec.acknowledged ?? rec.ack, false),
  };
}

function frameToRecords(frame: DataFrame): Array<Record<string, unknown>> {
  const rows: Array<Record<string, unknown>> = [];
  for (let i = 0; i < frame.length; i++) {
    const rec: Record<string, unknown> = {};
    for (const field of frame.fields) {
      rec[field.name] = field.values[i];
    }
    rows.push(rec);
  }
  return rows;
}

function tryExtractNestedArray(val: unknown): Array<Record<string, unknown>> | null {
  if (Array.isArray(val)) {
    return val.filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'));
  }
  if (typeof val === 'string' && val.trim().startsWith('[')) {
    try {
      const parsed = JSON.parse(val);
      if (Array.isArray(parsed)) {
        return parsed.filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'));
      }
    } catch {
      return null;
    }
  }
  return null;
}

export interface ParseTopologyInput {
  series: DataFrame[];
  columns?: Partial<ColumnMappingOptions>;
  nodesQueryRefId?: string;
  edgesQueryRefId?: string;
  edgeDevicesQueryRefId?: string;
}

/**
 * Extrai nodes, edges e edge_devices de DataFrames do Grafana:
 *  - Suporta 3 DataFrames tabulares separados (ex.: Infinity /nodes, /edges, /edge_devices ou 3 CSVs)
 *  - Suporta 1 DataFrame JSON consolidado (ex.: Infinity apontando para /topology/<sala>.json)
 *  - Zero hardcode: usa ColumnMappingOptions configurável + detecção automática por colunas
 */
export function parseTopologyFromSeries(input: ParseTopologyInput): ParsedTopology {
  const cols: ColumnMappingOptions = { ...DEFAULT_COLUMN_MAPPING, ...(input.columns ?? {}) };
  const nodes: TopologyNode[] = [];
  const edges: TopologyEdge[] = [];
  const edgeDevices: EdgeDevice[] = [];
  const meta: TopologyMeta = {};

  const nodesRef = (input.nodesQueryRefId ?? '').trim().toUpperCase();
  const edgesRef = (input.edgesQueryRefId ?? '').trim().toUpperCase();
  const devicesRef = (input.edgeDevicesQueryRefId ?? '').trim().toUpperCase();

  for (const frame of input.series) {
    if (!frame || frame.length === 0 || !frame.fields || frame.fields.length === 0) {
      continue;
    }

    const refId = (frame.refId ?? '').trim().toUpperCase();

    // Caso 1: DataFrame consolidado contendo campos "nodes", "edges", "edge_devices" (JSON completo)
    const nodesGetter = findFieldValueGetter(frame, 'nodes');
    const edgesGetter = findFieldValueGetter(frame, 'edges');
    const edgeDevicesGetter = findFieldValueGetter(frame, 'edge_devices');
    const metaGetter = findFieldValueGetter(frame, 'meta');

    if (nodesGetter || edgesGetter || edgeDevicesGetter) {
      if (metaGetter) {
        const rawMeta = metaGetter(0);
        if (rawMeta && typeof rawMeta === 'object') {
          Object.assign(meta, rawMeta as TopologyMeta);
        } else if (typeof rawMeta === 'string' && rawMeta.trim().startsWith('{')) {
          try {
            Object.assign(meta, JSON.parse(rawMeta) as TopologyMeta);
          } catch {
            // ignora meta inválido
          }
        }
      }
      if (nodesGetter) {
        const arr = tryExtractNestedArray(nodesGetter(0));
        if (arr) {
          for (const rec of arr) {
            const parsed = parseNodeRecord(rec, cols);
            if (parsed) {
              nodes.push(parsed);
            }
          }
        }
      }
      if (edgesGetter) {
        const arr = tryExtractNestedArray(edgesGetter(0));
        if (arr) {
          arr.forEach((rec, idx) => {
            const parsed = parseEdgeRecord(rec, cols, idx);
            if (parsed) {
              edges.push(parsed);
            }
          });
        }
      }
      if (edgeDevicesGetter) {
        const arr = tryExtractNestedArray(edgeDevicesGetter(0));
        if (arr) {
          arr.forEach((rec, idx) => {
            const parsed = parseEdgeDeviceRecord(rec, cols, idx);
            if (parsed) {
              edgeDevices.push(parsed);
            }
          });
        }
      }
      continue;
    }

    // Caso 2: DataFrames tabulares separados (por refId explícito ou assinatura de colunas)
    const looksLikeNodes =
      (nodesRef && refId === nodesRef) ||
      (frameHasColumn(frame, cols.nodeIdCol) && frameHasColumn(frame, cols.xCol) && frameHasColumn(frame, cols.yCol));

    const looksLikeEdges =
      (edgesRef && refId === edgesRef) ||
      (frameHasColumn(frame, cols.sourceIdCol) && frameHasColumn(frame, cols.targetIdCol));

    const looksLikeDevices =
      (devicesRef && refId === devicesRef) ||
      (frameHasColumn(frame, cols.parentNodeIdCol) && frameHasColumn(frame, cols.deviceNameCol));

    if (looksLikeNodes) {
      for (const rec of frameToRecords(frame)) {
        const parsed = parseNodeRecord(rec, cols);
        if (parsed) {
          nodes.push(parsed);
        }
      }
    } else if (looksLikeEdges) {
      frameToRecords(frame).forEach((rec, idx) => {
        const parsed = parseEdgeRecord(rec, cols, idx);
        if (parsed) {
          edges.push(parsed);
        }
      });
    } else if (looksLikeDevices) {
      frameToRecords(frame).forEach((rec, idx) => {
        const parsed = parseEdgeDeviceRecord(rec, cols, idx);
        if (parsed) {
          edgeDevices.push(parsed);
        }
      });
    }
  }

  // Deduplicação por ID e filtragem segura de arestas/dispositivos órfãos (evita nós fantasmas)
  const uniqueNodes = Array.from(new Map(nodes.map((n) => [n.node_id, n])).values());
  const validNodeIds = new Set(uniqueNodes.map((n) => n.node_id));
  const uniqueEdges = Array.from(new Map(edges.map((e) => [e.edge_id, e])).values()).filter(
    (e) => validNodeIds.has(e.source_id) && validNodeIds.has(e.target_id)
  );
  const uniqueDevices = Array.from(new Map(edgeDevices.map((d) => [d.device_id, d])).values()).filter((d) =>
    validNodeIds.has(d.parent_node_id)
  );

  return {
    meta,
    nodes: uniqueNodes,
    edges: uniqueEdges,
    edgeDevices: uniqueDevices,
  };
}

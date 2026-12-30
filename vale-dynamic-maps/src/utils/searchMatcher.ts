import { EdgeDevice, TopologyNode } from '../types';

export type EdgeDeviceDuplexClass = 'duplex_mismatch' | 'legacy_10m_half' | 'legacy_10m_full' | 'ok';

/**
 * Classificação física real (IEEE 802.3) para dispositivos de borda:
 *  - 100 Mbps Half-Duplex => Defeito real de Duplex Mismatch (IEEE 802.3u) -> alerta crítico;
 *  - 10 Mbps Half-Duplex / 10M Full => Normal em hardware legado 10Base-T -> informativo (nunca erro crítico).
 */
export function classifyEdgeDeviceDuplex(
  speedMbps: number | undefined,
  duplex: string | undefined
): EdgeDeviceDuplexClass {
  const sp = Number(speedMbps ?? 0);
  const dup = (duplex ?? '').trim().toLowerCase();
  const isHalf = dup.includes('half');

  if (isHalf && sp >= 100) {
    return 'duplex_mismatch';
  }
  if (isHalf && sp > 0 && sp <= 10) {
    return 'legacy_10m_half';
  }
  if (sp > 0 && sp <= 10) {
    return 'legacy_10m_full';
  }
  return 'ok';
}

export interface DetailedSearchMatch {
  nodeIds: Set<string>;
  nodes: TopologyNode[];
  edgeDevices: Array<{ device: EdgeDevice; parentNode?: TopologyNode }>;
}

/**
 * Filtra em tempo real switches e dispositivos de borda sem recalcular layout nem disparar zoom.
 * Quando `query.trim() === ''`, retorna `null` imediatamente para restaurar 100% da visualização normal.
 */
export function matchTopologySearch(
  query: string,
  nodes: TopologyNode[],
  edgeDevices: EdgeDevice[]
): Set<string> | null {
  const detailed = searchTopologyDetailed(query, nodes, edgeDevices);
  return detailed ? detailed.nodeIds : null;
}

/**
 * Busca detalhada (para o dropdown Ctrl+K) separando Equipamentos (Switches/Rádios)
 * e Dispositivos de Borda (PLCs, Câmeras, Inversores, Relés...) com vínculo ao switch pai.
 */
export function searchTopologyDetailed(
  query: string,
  nodes: TopologyNode[],
  edgeDevices: EdgeDevice[],
  maxPerGroup = 8
): DetailedSearchMatch | null {
  const q = query.trim().toLowerCase();
  if (!q) {
    return null;
  }

  const nodeById = new Map(nodes.map((n) => [n.node_id, n]));
  const nodeIds = new Set<string>();
  const matchedNodes: TopologyNode[] = [];
  const matchedDevices: Array<{ device: EdgeDevice; parentNode?: TopologyNode }> = [];

  for (const n of nodes) {
    if (
      n.hostname.toLowerCase().includes(q) ||
      n.label.toLowerCase().includes(q) ||
      n.ip.toLowerCase().includes(q) ||
      n.ring_id.toLowerCase().includes(q)
    ) {
      nodeIds.add(n.node_id);
      if (matchedNodes.length < maxPerGroup) {
        matchedNodes.push(n);
      }
    }
  }

  for (const dev of edgeDevices) {
    if (
      dev.name.toLowerCase().includes(q) ||
      dev.ip.toLowerCase().includes(q) ||
      dev.switch_port.toLowerCase().includes(q) ||
      dev.device_type.toLowerCase().includes(q)
    ) {
      nodeIds.add(dev.parent_node_id);
      if (matchedDevices.length < maxPerGroup) {
        matchedDevices.push({
          device: dev,
          parentNode: nodeById.get(dev.parent_node_id),
        });
      }
    }
  }

  return {
    nodeIds,
    nodes: matchedNodes,
    edgeDevices: matchedDevices,
  };
}

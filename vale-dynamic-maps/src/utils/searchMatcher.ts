import { EdgeDevice, TopologyNode } from '../types';

/**
 * Filtra em tempo real switches e dispositivos de borda sem recalcular layout nem disparar zoom.
 * Quando `query.trim() === ''`, retorna `null` imediatamente para restaurar 100% da visualização normal.
 */
export function matchTopologySearch(
  query: string,
  nodes: TopologyNode[],
  edgeDevices: EdgeDevice[]
): Set<string> | null {
  const q = query.trim().toLowerCase();
  if (!q) {
    return null;
  }

  const matched = new Set<string>();

  for (const n of nodes) {
    if (
      n.hostname.toLowerCase().includes(q) ||
      n.label.toLowerCase().includes(q) ||
      n.ip.toLowerCase().includes(q) ||
      n.ring_id.toLowerCase().includes(q)
    ) {
      matched.add(n.node_id);
    }
  }

  for (const dev of edgeDevices) {
    if (
      dev.name.toLowerCase().includes(q) ||
      dev.ip.toLowerCase().includes(q) ||
      dev.switch_port.toLowerCase().includes(q) ||
      dev.device_type.toLowerCase().includes(q)
    ) {
      matched.add(dev.parent_node_id);
    }
  }

  return matched;
}

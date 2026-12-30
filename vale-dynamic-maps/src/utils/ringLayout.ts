import { TopologyEdge, TopologyNode } from '../types';
import { checkRingStructuralRedundancy, extractRingSubgraph } from './graphIntelligence';

export interface RingViewResult {
  nodes: TopologyNode[];
  edges: TopologyEdge[];
  ringNodeCount: number;
  aggregatorCount: number;
  /** true apenas quando o grupo é matematicamente um anel redundante (2-edge-connected) */
  isRedundantRing: boolean;
  layoutMode: 'ring' | 'tree';
}

const CARD_HALF_W = 132;
const CARD_HALF_H = 81;

/**
 * Monta a visualização isolada de um grupo/anel selecionado:
 *  - Se for genuinamente um ANEL REDUNDANTE (2-edge-connected): posiciona em formato circular
 *    seguindo a cadeia real de conexões (agregador às 12h).
 *  - Se NÃO tiver redundância de anel (ex.: ANEL-06 radial/estrela ou fita linear):
 *    NÃO finge ser círculo! Posiciona em árvore hierárquica limpa por níveis BFS abaixo do agregador.
 */
export function buildCircularRingView(
  ringId: string,
  allNodes: TopologyNode[],
  allEdges: TopologyEdge[]
): RingViewResult {
  const nodeById = new Map(allNodes.map((n) => [n.node_id, n]));
  const { memberIds, aggregatorIds, subEdges } = extractRingSubgraph(ringId, allNodes, allEdges);

  const relevantEdges = [...subEdges];
  if (aggregatorIds.size >= 2) {
    for (const edge of allEdges) {
      if (aggregatorIds.has(edge.source_id) && aggregatorIds.has(edge.target_id)) {
        if (!relevantEdges.some((e) => e.edge_id === edge.edge_id)) {
          relevantEdges.push(edge);
        }
      }
    }
  }

  const includedIds = new Set<string>([...memberIds, ...aggregatorIds]);
  const includedNodes = allNodes.filter((n) => includedIds.has(n.node_id));
  const uniqueEdges = Array.from(new Map(relevantEdges.map((e) => [e.edge_id, e])).values());

  const isRedundantRing = checkRingStructuralRedundancy(ringId, allNodes, allEdges);

  const adj = new Map<string, string[]>();
  for (const id of includedIds) {
    adj.set(id, []);
  }
  for (const e of uniqueEdges) {
    if (adj.has(e.source_id) && adj.has(e.target_id)) {
      adj.get(e.source_id)!.push(e.target_id);
      adj.get(e.target_id)!.push(e.source_id);
    }
  }

  const aggregators = Array.from(aggregatorIds)
    .map((id) => nodeById.get(id)!)
    .filter(Boolean)
    .sort((a, b) => a.x - b.x);

  // CASO 1: Topologia Radial / Linear SEM redundância de anel (ex.: ANEL-06) -> Layout Árvore por níveis BFS!
  if (!isRedundantRing) {
    const roots =
      aggregators.length > 0
        ? aggregators.map((n) => n.node_id)
        : includedNodes.length > 0
        ? [[...includedNodes].sort((a, b) => a.y - b.y || a.x - b.x)[0].node_id]
        : [];

    const levelByNode = new Map<string, number>();
    const queue: string[] = [];
    for (const r of roots) {
      levelByNode.set(r, 0);
      queue.push(r);
    }
    let head = 0;
    while (head < queue.length) {
      const curr = queue[head++];
      const lvl = levelByNode.get(curr)!;
      for (const nb of adj.get(curr) ?? []) {
        if (!levelByNode.has(nb)) {
          levelByNode.set(nb, lvl + 1);
          queue.push(nb);
        }
      }
    }
    for (const n of includedNodes) {
      if (!levelByNode.has(n.node_id)) {
        levelByNode.set(n.node_id, 1);
      }
    }

    const byLevel = new Map<number, TopologyNode[]>();
    for (const n of includedNodes) {
      const lvl = levelByNode.get(n.node_id) ?? 1;
      const list = byLevel.get(lvl) ?? [];
      list.push(n);
      byLevel.set(lvl, list);
    }

    const colStepX = 500;
    const rowStepY = 300;
    const centerX = 780;
    const positionedTreeNodes: TopologyNode[] = [];

    for (const [lvl, list] of Array.from(byLevel.entries()).sort((a, b) => a[0] - b[0])) {
      list.sort((a, b) => a.x - b.x || a.label.localeCompare(b.label));
      const totalWidth = (list.length - 1) * colStepX;
      const startX = centerX - totalWidth / 2;
      list.forEach((n, idx) => {
        positionedTreeNodes.push({
          ...n,
          x: Math.round(startX + idx * colStepX - CARD_HALF_W),
          y: Math.round(120 + lvl * rowStepY),
        });
      });
    }

    return {
      nodes: positionedTreeNodes,
      edges: uniqueEdges,
      ringNodeCount: memberIds.size,
      aggregatorCount: aggregatorIds.size,
      isRedundantRing: false,
      layoutMode: 'tree',
    };
  }

  // CASO 2: Anel Redundante Real -> Travessia em ciclo simples para dispor em CÍRCULO/ELIPSE amplo
  const startNode =
    aggregators[0] ?? [...includedNodes].sort((a, b) => a.y - b.y || a.x - b.x)[0];

  const orderedIds: string[] = [];
  const visited = new Set<string>();

  if (startNode) {
    let curr: string | undefined = startNode.node_id;
    while (curr) {
      orderedIds.push(curr);
      visited.add(curr);
      const neighbors: string[] = (adj.get(curr) ?? []).filter((nb) => !visited.has(nb));
      if (neighbors.length === 0) {
        break;
      }
      neighbors.sort((a, b) => {
        const na = nodeById.get(a)!;
        const nb = nodeById.get(b)!;
        const aIsAgg = aggregatorIds.has(a) ? 1 : 0;
        const bIsAgg = aggregatorIds.has(b) ? 1 : 0;
        if (aIsAgg !== bIsAgg) {
          return aIsAgg - bIsAgg;
        }
        return a.localeCompare(b) || na.x - nb.x;
      });
      curr = neighbors[0];
    }
  }

  for (const n of includedNodes) {
    if (!visited.has(n.node_id)) {
      orderedIds.push(n.node_id);
      visited.add(n.node_id);
    }
  }

  const count = Math.max(1, orderedIds.length);
  const minPerimeter = count * 460;
  const baseRadius = Math.max(360, Math.round(minPerimeter / (2 * Math.PI)));
  const radiusX = Math.round(baseRadius * 1.34);
  const radiusY = Math.round(baseRadius * 1.04);
  const centerX = radiusX + 260;
  const centerY = radiusY + 200;

  const positionedRingNodes: TopologyNode[] = orderedIds.map((id, idx) => {
    const orig = nodeById.get(id)!;
    const angle = -Math.PI / 2 + (idx / count) * 2 * Math.PI;
    const x = Math.round(centerX + radiusX * Math.cos(angle) - CARD_HALF_W);
    const y = Math.round(centerY + radiusY * Math.sin(angle) - CARD_HALF_H);
    return { ...orig, x, y };
  });

  return {
    nodes: positionedRingNodes,
    edges: uniqueEdges,
    ringNodeCount: memberIds.size,
    aggregatorCount: aggregatorIds.size,
    isRedundantRing: true,
    layoutMode: 'ring',
  };
}

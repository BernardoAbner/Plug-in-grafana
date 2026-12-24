import { EdgeTelemetry, SwitchTelemetry, TopologyEdge, TopologyNode } from '../types';

export interface GraphAnalysisResult {
  /** Mapa node_id -> quantidade de switches impactados abaixo dele (apenas para causas raiz) */
  rootCauseMap: Record<string, number>;
  /** Mapa node_id -> node_id da causa raiz que o impacta */
  impactedByMap: Record<string, string>;
  /** Conjunto de ring_ids com pelo menos 1 enlace rompido (SPOF silencioso / Anel Aberto) */
  openRingIds: Set<string>;
}

export interface FocusHighlightResult {
  nodeIds: Set<string>;
  edgeIds: Set<string>;
}

/**
 * Constrói lista de adjacência estrutural não-direcionada a partir dos enlaces.
 */
function buildAdjacency(
  nodes: TopologyNode[],
  edges: TopologyEdge[]
): Map<string, Array<{ neighborId: string; edge: TopologyEdge }>> {
  const adj = new Map<string, Array<{ neighborId: string; edge: TopologyEdge }>>();
  for (const n of nodes) {
    adj.set(n.node_id, []);
  }
  for (const e of edges) {
    if (!adj.has(e.source_id)) {
      adj.set(e.source_id, []);
    }
    if (!adj.has(e.target_id)) {
      adj.set(e.target_id, []);
    }
    adj.get(e.source_id)!.push({ neighborId: e.target_id, edge: e });
    adj.get(e.target_id)!.push({ neighborId: e.source_id, edge: e });
  }
  return adj;
}

/**
 * Identifica raízes topológicas (Core; se não houver, switches de distribuição/agregadores).
 */
function findRootNodeIds(nodes: TopologyNode[]): string[] {
  const cores = nodes.filter((n) => n.role === 'core').map((n) => n.node_id);
  if (cores.length > 0) {
    return cores;
  }
  const dists = nodes.filter((n) => n.role === 'distribution' || n.is_ring_aggregator).map((n) => n.node_id);
  if (dists.length > 0) {
    return dists;
  }
  return nodes.length > 0 ? [nodes[0].node_id] : [];
}

/**
 * Calcula distância mínima (em saltos) a partir dos nós Core via BFS estrutural.
 */
function computeCoreDistances(
  nodes: TopologyNode[],
  adj: Map<string, Array<{ neighborId: string; edge: TopologyEdge }>>
): Map<string, number> {
  const dist = new Map<string, number>();
  const queue: string[] = [];
  for (const rootId of findRootNodeIds(nodes)) {
    dist.set(rootId, 0);
    queue.push(rootId);
  }
  let head = 0;
  while (head < queue.length) {
    const curr = queue[head++];
    const d = dist.get(curr)!;
    for (const { neighborId } of adj.get(curr) ?? []) {
      if (!dist.has(neighborId)) {
        dist.set(neighborId, d + 1);
        queue.push(neighborId);
      }
    }
  }
  return dist;
}

/**
 * Motor de Inteligência de Grafo OT:
 *  1. Causa Raiz vs. Impactado (BFS a partir do Core evitando nós DOWN):
 *     - Nós DOWN que possuem pelo menos 1 vizinho saudável alcançável a partir do Core
 *       (ou que são o próprio Core) são marcados como CAUSA RAIZ.
 *     - Nós DOWN isolados atrás de uma causa raiz são marcados como IMPACTADO (+N na causa raiz).
 *  2. Detecção de "Anel Aberto" (SPOF silencioso):
 *     - Se 1+ enlace ativo (não-bloqueado) de um anel REP/MRP cair, mesmo que todos os
 *       switches continuem UP pela rota alternativa, o anel é marcado como Aberto.
 */
export function analyzeTopologyGraph(
  nodes: TopologyNode[],
  edges: TopologyEdge[],
  byNodeId: Record<string, SwitchTelemetry>,
  byEdgeId: Record<string, EdgeTelemetry>
): GraphAnalysisResult {
  const adj = buildAdjacency(nodes, edges);
  const roots = findRootNodeIds(nodes);
  const coreDist = computeCoreDistances(nodes, adj);

  const downSet = new Set<string>();
  for (const n of nodes) {
    if (byNodeId[n.node_id]?.status === 'down') {
      downSet.add(n.node_id);
    }
  }

  // 1. BFS apenas por nós NÃO-DOWN a partir do Core para encontrar a fronteira saudável
  const healthyReachable = new Set<string>();
  const healthyQueue: string[] = [];
  for (const r of roots) {
    if (!downSet.has(r)) {
      healthyReachable.add(r);
      healthyQueue.push(r);
    }
  }
  let hHead = 0;
  while (hHead < healthyQueue.length) {
    const curr = healthyQueue[hHead++];
    for (const { neighborId } of adj.get(curr) ?? []) {
      if (!downSet.has(neighborId) && !healthyReachable.has(neighborId)) {
        healthyReachable.add(neighborId);
        healthyQueue.push(neighborId);
      }
    }
  }

  const rootCauseIds = new Set<string>();
  for (const downId of downSet) {
    // Se é Core ou está diretamente conectado a um nó saudável alcançável pelo Core -> Causa Raiz
    if (roots.includes(downId)) {
      rootCauseIds.add(downId);
      continue;
    }
    const neighbors = adj.get(downId) ?? [];
    const touchesHealthy = neighbors.some((nb) => healthyReachable.has(nb.neighborId));
    if (touchesHealthy) {
      rootCauseIds.add(downId);
    }
  }

  // Fallback se existir algum componente DOWN desconexo sem vizinho saudável
  if (downSet.size > 0 && rootCauseIds.size === 0) {
    let bestId: string | null = null;
    let bestDist = Number.POSITIVE_INFINITY;
    for (const dId of downSet) {
      const d = coreDist.get(dId) ?? Number.POSITIVE_INFINITY;
      if (d < bestDist) {
        bestDist = d;
        bestId = dId;
      }
    }
    if (bestId) {
      rootCauseIds.add(bestId);
    }
  }

  // Propaga a partir das causas raiz para marcar nós DOWN dependentes como Impactados
  const rootCauseMap: Record<string, number> = {};
  const impactedByMap: Record<string, string> = {};
  const propQueue: Array<{ nodeId: string; rootId: string }> = [];

  for (const rcId of rootCauseIds) {
    rootCauseMap[rcId] = 0;
    propQueue.push({ nodeId: rcId, rootId: rcId });
  }

  const visitedImpacted = new Set<string>(rootCauseIds);
  let pHead = 0;
  while (pHead < propQueue.length) {
    const { nodeId, rootId } = propQueue[pHead++];
    const currDist = coreDist.get(nodeId) ?? 0;
    for (const { neighborId } of adj.get(nodeId) ?? []) {
      if (!downSet.has(neighborId) || visitedImpacted.has(neighborId)) {
        continue;
      }
      const nbDist = coreDist.get(neighborId) ?? currDist + 1;
      if (nbDist >= currDist) {
        visitedImpacted.add(neighborId);
        impactedByMap[neighborId] = rootId;
        rootCauseMap[rootId] = (rootCauseMap[rootId] ?? 0) + 1;
        propQueue.push({ nodeId: neighborId, rootId });
      }
    }
  }

  // 2. Detecção de Anel Aberto (SPOF silencioso)
  const openRingIds = new Set<string>();
  const ringEdgeCounts = new Map<string, number>();
  for (const edge of edges) {
    if (!edge.ring_id) {
      continue;
    }
    ringEdgeCounts.set(edge.ring_id, (ringEdgeCounts.get(edge.ring_id) ?? 0) + 1);
  }

  for (const edge of edges) {
    if (!edge.ring_id || edge.is_blocked) {
      continue;
    }
    const upper = edge.ring_id.toUpperCase();
    if (upper === 'CORE' || upper === 'DIST') {
      continue;
    }
    const eTel = byEdgeId[edge.edge_id];
    const isLinkDown = eTel?.status === 'down';
    if (isLinkDown && (ringEdgeCounts.get(edge.ring_id) ?? 0) >= 2) {
      openRingIds.add(edge.ring_id);
    }
  }

  return { rootCauseMap, impactedByMap, openRingIds };
}

/**
 * Calcula o conjunto de nós e enlaces em destaque no Modo Foco:
 *  - Caminhos (primário + redundante) do switch clicado até o Core (subindo pela distância ao Core)
 *  - Switches dependentes (descendo pela distância ao Core) e enlaces conectados do mesmo anel
 */
export function computeFocusSet(
  focusedNodeId: string,
  nodes: TopologyNode[],
  edges: TopologyEdge[]
): FocusHighlightResult {
  const nodeIds = new Set<string>();
  const edgeIds = new Set<string>();

  if (!focusedNodeId) {
    return { nodeIds, edgeIds };
  }

  const nodeMap = new Map(nodes.map((n) => [n.node_id, n]));
  const focusedNode = nodeMap.get(focusedNodeId);
  if (!focusedNode) {
    return { nodeIds, edgeIds };
  }

  const adj = buildAdjacency(nodes, edges);
  const coreDist = computeCoreDistances(nodes, adj);
  const targetDist = coreDist.get(focusedNodeId) ?? 0;

  nodeIds.add(focusedNodeId);

  // 1) Upstream: sobe até o Core pegando rota primária e rotas redundantes (<= dist)
  const upQueue: string[] = [focusedNodeId];
  const upVisited = new Set<string>([focusedNodeId]);
  let uHead = 0;
  while (uHead < upQueue.length) {
    const curr = upQueue[uHead++];
    const currD = coreDist.get(curr) ?? 0;
    for (const { neighborId, edge } of adj.get(curr) ?? []) {
      const nbD = coreDist.get(neighborId) ?? Number.POSITIVE_INFINITY;
      const sameRing =
        focusedNode.ring_id &&
        edge.ring_id === focusedNode.ring_id &&
        focusedNode.ring_id.toUpperCase() !== 'CORE' &&
        focusedNode.ring_id.toUpperCase() !== 'DIST';

      if (nbD < currD || (sameRing && nbD <= currD)) {
        nodeIds.add(neighborId);
        edgeIds.add(edge.edge_id);
        if (!upVisited.has(neighborId)) {
          upVisited.add(neighborId);
          upQueue.push(neighborId);
        }
      }
    }
  }

  // 2) Downstream: desce para dependentes estritamente abaixo na hierarquia
  const downQueue: string[] = [focusedNodeId];
  const downVisited = new Set<string>([focusedNodeId]);
  let dHead = 0;
  while (dHead < downQueue.length) {
    const curr = downQueue[dHead++];
    const currD = coreDist.get(curr) ?? targetDist;
    for (const { neighborId, edge } of adj.get(curr) ?? []) {
      const nbD = coreDist.get(neighborId) ?? Number.POSITIVE_INFINITY;
      if (nbD > currD) {
        nodeIds.add(neighborId);
        edgeIds.add(edge.edge_id);
        if (!downVisited.has(neighborId)) {
          downVisited.add(neighborId);
          downQueue.push(neighborId);
        }
      }
    }
  }

  // 3) Inclui também enlaces redundantes/fechamento entre nós já destacados
  for (const edge of edges) {
    if (nodeIds.has(edge.source_id) && nodeIds.has(edge.target_id)) {
      edgeIds.add(edge.edge_id);
    }
  }

  return { nodeIds, edgeIds };
}

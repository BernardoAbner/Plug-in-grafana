import { EdgeTelemetry, SwitchTelemetry, TopologyEdge, TopologyNode } from '../types';
import {
  analyzeRingStructure,
  extractRingSubgraph,
  GraphAnalysisResult,
  isAccessRingGroup,
} from './graphIntelligence';
import { isRadioEquipment } from './trackRouter';

export type IsolatedPathHealth = 'redundant' | 'degraded' | 'no_redundancy' | 'broken';

export interface IsolatedPathResult {
  targetNodeId: string;
  targetLabel: string;
  rootIds: string[];
  rootLabel: string;
  /** Todos os nós da mini-topologia (alvo + upstream + dependentes) */
  nodeIds: Set<string>;
  /** Todas as arestas da mini-topologia */
  edgeIds: Set<string>;
  /** Nós que compõem o caminho de alimentação até o CORE (exclui o próprio alvo) */
  upstreamNodeIds: Set<string>;
  /** Arestas que compõem o caminho de alimentação até o CORE */
  upstreamEdgeIds: Set<string>;
  /** Nós dependentes abaixo do equipamento selecionado (exclui o alvo e upstream) */
  downstreamNodeIds: Set<string>;
  /** Arestas que ligam os nós dependentes abaixo do equipamento selecionado */
  downstreamEdgeIds: Set<string>;
  nodeCount: number;
  edgeCount: number;
  upstreamCount: number;
  downstreamCount: number;
  healthStatus: IsolatedPathHealth;
  healthSummary: string;
}

/**
 * Identifica dinamicamente os nós raiz (upstream) da topologia sem hardcode de nomes:
 *  1) Nós com role `core` (ou ring_id `CORE`)
 *  2) Fallback: nós com role `distribution` ou `is_ring_aggregator`
 *  3) Fallback final: nó de menor coordenada Y / maior grau
 */
export function findUpstreamRootIds(nodes: TopologyNode[], edges: TopologyEdge[]): string[] {
  const cores = nodes
    .filter((n) => n.role === 'core' || (n.ring_id || '').trim().toUpperCase() === 'CORE')
    .map((n) => n.node_id);
  if (cores.length > 0) {
    return cores;
  }

  const dists = nodes
    .filter(
      (n) =>
        n.role === 'distribution' ||
        (n.ring_id || '').trim().toUpperCase() === 'DIST' ||
        n.is_ring_aggregator
    )
    .map((n) => n.node_id);
  if (dists.length > 0) {
    return dists;
  }

  if (nodes.length === 0) {
    return [];
  }

  const deg = new Map<string, number>();
  for (const e of edges) {
    deg.set(e.source_id, (deg.get(e.source_id) ?? 0) + 1);
    deg.set(e.target_id, (deg.get(e.target_id) ?? 0) + 1);
  }
  const sorted = [...nodes].sort(
    (a, b) => a.y - b.y || (deg.get(b.node_id) ?? 0) - (deg.get(a.node_id) ?? 0)
  );
  return [sorted[0].node_id];
}

/**
 * Retorna true se faz sentido isolar o caminho upstream deste equipamento
 * (oculta apenas quando o nó é a raiz única da topologia).
 */
export function canIsolateNodePath(
  nodeId: string | null,
  nodes: TopologyNode[],
  edges: TopologyEdge[]
): boolean {
  if (!nodeId) {
    return false;
  }
  const roots = findUpstreamRootIds(nodes, edges);
  if (roots.length === 1 && roots[0] === nodeId) {
    return false;
  }
  return nodes.some((n) => n.node_id === nodeId);
}

/**
 * BFS de menor caminho dentro de um subconjunto de nós até atingir qualquer nó de `goalIds`.
 * Retorna todos os nós e arestas pertencentes a caminhos mínimos até `goalIds`.
 */
function extractShortestSubgraphToGoals(
  startId: string,
  goalIds: Set<string>,
  allowedNodeIds: Set<string>,
  edges: TopologyEdge[]
): { nodes: Set<string>; edges: Set<string>; reachedGoals: Set<string> } {
  const adj = new Map<string, Array<{ nb: string; edge: TopologyEdge }>>();
  for (const id of allowedNodeIds) {
    adj.set(id, []);
  }
  for (const e of edges) {
    if (allowedNodeIds.has(e.source_id) && allowedNodeIds.has(e.target_id) && e.source_id !== e.target_id) {
      adj.get(e.source_id)!.push({ nb: e.target_id, edge: e });
      adj.get(e.target_id)!.push({ nb: e.source_id, edge: e });
    }
  }

  const dist = new Map<string, number>([[startId, 0]]);
  const queue: string[] = [startId];
  let head = 0;
  let minGoalDist = Number.POSITIVE_INFINITY;

  while (head < queue.length) {
    const curr = queue[head++];
    const d = dist.get(curr)!;
    if (d > minGoalDist) {
      continue;
    }
    if (goalIds.has(curr)) {
      minGoalDist = Math.min(minGoalDist, d);
      continue;
    }
    for (const { nb } of adj.get(curr) ?? []) {
      if (!dist.has(nb)) {
        dist.set(nb, d + 1);
        queue.push(nb);
      }
    }
  }

  const outNodes = new Set<string>([startId]);
  const outEdges = new Set<string>();
  const reachedGoals = new Set<string>();

  if (!Number.isFinite(minGoalDist)) {
    return { nodes: outNodes, edges: outEdges, reachedGoals };
  }

  // Retropropagação de todos os caminhos mínimos (d[u] === d[v] - 1)
  const backQueue: string[] = [];
  const backVisited = new Set<string>();
  for (const g of goalIds) {
    if (dist.get(g) === minGoalDist) {
      reachedGoals.add(g);
      outNodes.add(g);
      backQueue.push(g);
      backVisited.add(g);
    }
  }

  let bHead = 0;
  while (bHead < backQueue.length) {
    const curr = backQueue[bHead++];
    const dCurr = dist.get(curr)!;
    for (const { nb, edge } of adj.get(curr) ?? []) {
      if (dist.get(nb) === dCurr - 1) {
        outNodes.add(nb);
        outEdges.add(edge.edge_id);
        if (!backVisited.has(nb)) {
          backVisited.add(nb);
          backQueue.push(nb);
        }
      }
    }
  }

  return { nodes: outNodes, edges: outEdges, reachedGoals };
}

/**
 * Extrai um caminho alternativo mínimo até qualquer `goalIds` evitando a aresta `excludedEdgeId`,
 * usado para capturar redundância real de backbone (ex.: DIST-01 -> DIST-02 -> DIST-03 -> CORE-01).
 */
function findBackupPathAvoidingEdge(
  startId: string,
  goalIds: Set<string>,
  allowedNodeIds: Set<string>,
  edges: TopologyEdge[],
  excludedEdgeId: string
): { nodes: Set<string>; edges: Set<string> } | null {
  const adj = new Map<string, Array<{ nb: string; edge: TopologyEdge }>>();
  for (const id of allowedNodeIds) {
    adj.set(id, []);
  }
  for (const e of edges) {
    if (
      e.edge_id === excludedEdgeId ||
      !allowedNodeIds.has(e.source_id) ||
      !allowedNodeIds.has(e.target_id) ||
      e.source_id === e.target_id
    ) {
      continue;
    }
    adj.get(e.source_id)!.push({ nb: e.target_id, edge: e });
    adj.get(e.target_id)!.push({ nb: e.source_id, edge: e });
  }

  const parent = new Map<string, { prev: string; edgeId: string }>();
  const visited = new Set<string>([startId]);
  const queue: string[] = [startId];
  let head = 0;
  let reachedGoal: string | null = null;

  while (head < queue.length) {
    const curr = queue[head++];
    if (goalIds.has(curr)) {
      reachedGoal = curr;
      break;
    }
    for (const { nb, edge } of adj.get(curr) ?? []) {
      if (!visited.has(nb)) {
        visited.add(nb);
        parent.set(nb, { prev: curr, edgeId: edge.edge_id });
        queue.push(nb);
      }
    }
  }

  if (!reachedGoal) {
    return null;
  }

  const outNodes = new Set<string>([reachedGoal]);
  const outEdges = new Set<string>();
  let curr = reachedGoal;
  while (curr !== startId) {
    const step = parent.get(curr);
    if (!step) {
      break;
    }
    outNodes.add(step.prev);
    outEdges.add(step.edgeId);
    curr = step.prev;
  }
  return { nodes: outNodes, edges: outEdges };
}

/**
 * Encontra todos os nós do grafo completo que perdem conectividade com `rootIds`
 * caso `removedNodeId` seja removido (dependência estrutural estrita a jusante).
 */
function findNodesStrictlyDependentOn(
  removedNodeId: string,
  rootIds: string[],
  nodes: TopologyNode[],
  edges: TopologyEdge[]
): Set<string> {
  const adj = new Map<string, string[]>();
  for (const n of nodes) {
    adj.set(n.node_id, []);
  }
  for (const e of edges) {
    if (e.source_id === removedNodeId || e.target_id === removedNodeId) {
      continue;
    }
    adj.get(e.source_id)?.push(e.target_id);
    adj.get(e.target_id)?.push(e.source_id);
  }

  const reachableWithoutTarget = new Set<string>();
  const queue: string[] = [];
  for (const r of rootIds) {
    if (r !== removedNodeId && adj.has(r)) {
      reachableWithoutTarget.add(r);
      queue.push(r);
    }
  }
  let head = 0;
  while (head < queue.length) {
    const curr = queue[head++];
    for (const nb of adj.get(curr) ?? []) {
      if (!reachableWithoutTarget.has(nb)) {
        reachableWithoutTarget.add(nb);
        queue.push(nb);
      }
    }
  }

  const dependent = new Set<string>();
  for (const n of nodes) {
    if (n.node_id !== removedNodeId && !reachableWithoutTarget.has(n.node_id)) {
      dependent.add(n.node_id);
    }
  }
  return dependent;
}

/**
 * Extrai o subgrafo unificado para o equipamento `targetNodeId`:
 *  - Upstream: de onde recebe sinal até o CORE (incluindo ambas as pernas de anel,
 *    redundância de backbone DIST<->DIST e Pontes RF paralelas);
 *  - Downstream (dependentes): tudo que depende dele abaixo (anéis/ramais agregados por um DIST,
 *    infraestrutura atrás de um rádio RF, e caudas/subárvores penduradas no switch selecionado).
 */
export function extractUpstreamPathSubgraph(params: {
  targetNodeId: string;
  nodes: TopologyNode[];
  edges: TopologyEdge[];
  byNodeId?: Record<string, SwitchTelemetry>;
  byEdgeId?: Record<string, EdgeTelemetry>;
  graphAnalysis?: GraphAnalysisResult;
}): IsolatedPathResult | null {
  const { targetNodeId, nodes, edges, byNodeId = {}, byEdgeId = {}, graphAnalysis } = params;
  const nodeById = new Map(nodes.map((n) => [n.node_id, n]));
  const targetNode = nodeById.get(targetNodeId);
  if (!targetNode) {
    return null;
  }

  const rootIds = findUpstreamRootIds(nodes, edges);
  const rootSet = new Set(rootIds);
  const radioSet = new Set(nodes.filter((n) => isRadioEquipment(n, edges)).map((n) => n.node_id));

  const backboneNodeIds = new Set<string>();
  for (const n of nodes) {
    const upperRing = (n.ring_id || '').trim().toUpperCase();
    if (
      rootSet.has(n.node_id) ||
      radioSet.has(n.node_id) ||
      n.role === 'core' ||
      n.role === 'distribution' ||
      n.is_ring_aggregator ||
      upperRing === 'CORE' ||
      upperRing === 'DIST' ||
      upperRing === 'RF-LINK'
    ) {
      backboneNodeIds.add(n.node_id);
    }
  }

  const upstreamAllNodeIds = new Set<string>([targetNodeId]);
  const upstreamAllEdgeIds = new Set<string>();
  const upstreamFrontier = new Set<string>();

  // 1) Camada de acesso do alvo (anel redundante completo, anel + cauda, ou cascata linear)
  const targetIsAccess =
    !backboneNodeIds.has(targetNodeId) && isAccessRingGroup(targetNode.ring_id, nodes, edges);

  if (targetIsAccess) {
    const rid = targetNode.ring_id;
    const structure = analyzeRingStructure(rid, nodes, edges);
    const { memberIds, aggregatorIds, subEdges } = extractRingSubgraph(rid, nodes, edges);

    if (structure.isRedundantRing) {
      // Inclui ambas as pernas do ciclo redundante (incluindo REP ALT e enlaces/nós DOWN!)
      for (const cid of structure.cycleAllNodeIds) {
        upstreamAllNodeIds.add(cid);
      }
      for (const eid of structure.cycleEdgeIds) {
        upstreamAllEdgeIds.add(eid);
      }

      // Se o alvo estiver pendurado em uma cauda/ramificação (spur), inclui o trecho até o ciclo
      if (structure.spurNodeIds.has(targetNodeId)) {
        const spurPath = extractShortestSubgraphToGoals(
          targetNodeId,
          structure.cycleAllNodeIds,
          new Set<string>([...memberIds, ...structure.cycleAllNodeIds]),
          subEdges
        );
        for (const nid of spurPath.nodes) {
          upstreamAllNodeIds.add(nid);
        }
        for (const eid of spurPath.edges) {
          upstreamAllEdgeIds.add(eid);
        }
      }

      for (const aggId of structure.aggregatorIds) {
        if (structure.cycleAllNodeIds.has(aggId)) {
          upstreamFrontier.add(aggId);
        }
      }
      if (upstreamFrontier.size === 0) {
        for (const aggId of aggregatorIds) {
          upstreamFrontier.add(aggId);
          upstreamAllNodeIds.add(aggId);
        }
      }
    } else {
      // Cascata / estrela sem redundância (ex.: ANEL-06): inclui apenas a cadeia linear do alvo até o agregador
      const allowed = new Set<string>([...memberIds, ...aggregatorIds]);
      const linearPath = extractShortestSubgraphToGoals(targetNodeId, aggregatorIds, allowed, subEdges);
      for (const nid of linearPath.nodes) {
        upstreamAllNodeIds.add(nid);
      }
      for (const eid of linearPath.edges) {
        upstreamAllEdgeIds.add(eid);
      }
      for (const aggId of linearPath.reachedGoals) {
        upstreamFrontier.add(aggId);
      }
    }
  } else {
    // Alvo é DIST, RF, agregador ou nó raiz
    upstreamFrontier.add(targetNodeId);
  }

  // 2) Caminho da Distribuição/Rádio até o CORE no subgrafo de backbone (CORE + DIST + PONTE RF)
  //    Usa Dijkstra ponderado onde arestas incidentes a rádios têm peso 0.3 (ponte RF de 3 saltos = 0.9 <= 1.0),
  //    garantindo que Pontes RF paralelas e redundância DIST<->DIST sejam incluídas automaticamente!
  const bbAdj = new Map<string, Array<{ nb: string; edge: TopologyEdge; weight: number }>>();
  for (const id of backboneNodeIds) {
    bbAdj.set(id, []);
  }
  for (const e of edges) {
    if (!backboneNodeIds.has(e.source_id) || !backboneNodeIds.has(e.target_id) || e.source_id === e.target_id) {
      continue;
    }
    const touchesRadio =
      e.is_rf || e.media_type === 'RF' || radioSet.has(e.source_id) || radioSet.has(e.target_id);
    const weight = touchesRadio ? 0.3 : 1.0;
    bbAdj.get(e.source_id)!.push({ nb: e.target_id, edge: e, weight });
    bbAdj.get(e.target_id)!.push({ nb: e.source_id, edge: e, weight });
  }

  // Calcula distância ponderada mínima até qualquer nó raiz (CORE)
  const distToRoot = new Map<string, number>();
  for (const rId of rootIds) {
    distToRoot.set(rId, 0);
  }
  const settled = new Set<string>();
  const bbList = Array.from(backboneNodeIds);

  for (let iter = 0; iter < bbList.length; iter++) {
    let u: string | null = null;
    let bestD = Number.POSITIVE_INFINITY;
    for (const id of bbList) {
      if (settled.has(id)) {
        continue;
      }
      const d = distToRoot.get(id);
      if (d !== undefined && d < bestD) {
        bestD = d;
        u = id;
      }
    }
    if (u === null) {
      break;
    }
    settled.add(u);
    for (const { nb, weight } of bbAdj.get(u) ?? []) {
      const cand = bestD + weight;
      const prev = distToRoot.get(nb);
      if (prev === undefined || cand < prev - 1e-6) {
        distToRoot.set(nb, cand);
      }
    }
  }

  // Caminha monotonicamente em direção ao CORE a partir de cada nó da fronteira upstream
  const upQueue: string[] = Array.from(upstreamFrontier).filter((id) => backboneNodeIds.has(id));
  const upVisited = new Set<string>(upQueue);
  let uHead = 0;

  while (uHead < upQueue.length) {
    const curr = upQueue[uHead++];
    const dCurr = distToRoot.get(curr);
    if (dCurr === undefined || dCurr <= 1e-6) {
      continue;
    }
    for (const { nb, edge } of bbAdj.get(curr) ?? []) {
      const dNb = distToRoot.get(nb);
      if (dNb === undefined) {
        continue;
      }
      if (dNb < dCurr - 0.01) {
        upstreamAllNodeIds.add(nb);
        upstreamAllEdgeIds.add(edge.edge_id);
        if (!upVisited.has(nb)) {
          upVisited.add(nb);
          upQueue.push(nb);
        }
      }
    }
  }

  // 2b) Redundância de backbone por caminho alternativo disjunto em aresta:
  //     Se um nó da fronteira (ex.: DIST-01 ou DIST-03) possui apenas 1 aresta saindo para o CORE
  //     no DAG mínimo, verifica se existe rota de backup no backbone (ex.: DIST-01 -> DIST-02 -> DIST-03 -> CORE-01)
  //     sem arrastar DISTs fora do ciclo de redundância!
  for (const fId of upstreamFrontier) {
    if (!backboneNodeIds.has(fId) || rootSet.has(fId)) {
      continue;
    }
    const outgoingUpEdges = (bbAdj.get(fId) ?? []).filter(({ nb, edge }) => {
      const dF = distToRoot.get(fId);
      const dNb = distToRoot.get(nb);
      return upstreamAllEdgeIds.has(edge.edge_id) && dF !== undefined && dNb !== undefined && dNb < dF - 0.01;
    });
    if (outgoingUpEdges.length === 1) {
      const primaryEdgeId = outgoingUpEdges[0].edge.edge_id;
      const backup = findBackupPathAvoidingEdge(fId, rootSet, backboneNodeIds, edges, primaryEdgeId);
      if (backup) {
        for (const nid of backup.nodes) {
          upstreamAllNodeIds.add(nid);
        }
        for (const eid of backup.edges) {
          upstreamAllEdgeIds.add(eid);
        }
      }
    }
  }

  // Fallback seguro: se o alvo não atingiu nenhum nó raiz via backbone, busca caminho mínimo no grafo completo
  const reachedRoots = rootIds.filter((r) => upstreamAllNodeIds.has(r));
  if (reachedRoots.length === 0 && rootIds.length > 0) {
    const fallback = extractShortestSubgraphToGoals(
      targetNodeId,
      rootSet,
      new Set(nodes.map((n) => n.node_id)),
      edges
    );
    for (const nid of fallback.nodes) {
      upstreamAllNodeIds.add(nid);
    }
    for (const eid of fallback.edges) {
      upstreamAllEdgeIds.add(eid);
    }
  }

  // Inclui eventuais enlaces diretos extras entre nós do subgrafo upstream
  for (const e of edges) {
    if (upstreamAllNodeIds.has(e.source_id) && upstreamAllNodeIds.has(e.target_id)) {
      upstreamAllEdgeIds.add(e.edge_id);
    }
  }

  // 3) Dependentes abaixo do equipamento selecionado (Downstream):
  //    Captura tudo que depende de `targetNodeId` abaixo dele:
  //    a) Nós que ficam estritamente desconectados do CORE se `targetNodeId` cair (caudas/subárvores);
  //    b) Se o alvo é DIST/agregador: todos os grupos de acesso (anéis/cascatas/ramais) conectados a ele;
  //    c) Se o alvo é um rádio RF: o lado remoto da ponte RF + tudo que esse lado remoto alimenta abaixo.
  const downstreamNodeIds = new Set<string>();
  const addDownstreamNode = (id: string) => {
    if (id !== targetNodeId && !upstreamAllNodeIds.has(id)) {
      downstreamNodeIds.add(id);
    }
  };

  // (a) Dependência estrutural estrita (articulação / caudas penduradas no switch alvo)
  const strictlyDependent = findNodesStrictlyDependentOn(targetNodeId, rootIds, nodes, edges);
  for (const nid of strictlyDependent) {
    addDownstreamNode(nid);
  }

  // (b) Se o alvo é DIST ou agregador (ou alimenta diretamente grupos de acesso)
  const accessRingIds = new Set<string>();
  for (const n of nodes) {
    if (isAccessRingGroup(n.ring_id, nodes, edges)) {
      accessRingIds.add(n.ring_id);
    }
  }

  const collectRingsUnderAggregator = (aggId: string) => {
    for (const rid of accessRingIds) {
      const { memberIds, aggregatorIds } = extractRingSubgraph(rid, nodes, edges);
      if (aggregatorIds.has(aggId)) {
        for (const mid of memberIds) {
          addDownstreamNode(mid);
        }
      }
    }
  };

  const targetIsDistOrAggregator =
    !rootSet.has(targetNodeId) &&
    !radioSet.has(targetNodeId) &&
    (targetNode.role === 'distribution' ||
      targetNode.is_ring_aggregator ||
      (targetNode.ring_id || '').trim().toUpperCase() === 'DIST');

  if (targetIsDistOrAggregator) {
    collectRingsUnderAggregator(targetNodeId);
    // Também inclui rádios / DISTs mais distantes do CORE ligados diretamente a este DIST
    const dTarget = distToRoot.get(targetNodeId);
    if (dTarget !== undefined) {
      for (const { nb } of bbAdj.get(targetNodeId) ?? []) {
        const dNb = distToRoot.get(nb);
        if (dNb !== undefined && dNb > dTarget + 0.01 && !upstreamAllNodeIds.has(nb)) {
          addDownstreamNode(nb);
          collectRingsUnderAggregator(nb);
        }
      }
    }
  }

  // (c) Se o alvo é um rádio RF: segue o fluxo downstream pela ponte RF até o switch remoto e seus grupos
  if (radioSet.has(targetNodeId)) {
    const dTarget = distToRoot.get(targetNodeId) ?? 0;
    const rfDownQueue: string[] = [targetNodeId];
    const rfDownVisited = new Set<string>([targetNodeId]);
    let rfHead = 0;

    while (rfHead < rfDownQueue.length) {
      const curr = rfDownQueue[rfHead++];
      const dCurr = distToRoot.get(curr) ?? dTarget;
      for (const { nb } of bbAdj.get(curr) ?? []) {
        const dNb = distToRoot.get(nb);
        if (dNb !== undefined && dNb > dCurr + 0.01 && !rfDownVisited.has(nb)) {
          rfDownVisited.add(nb);
          addDownstreamNode(nb);
          rfDownQueue.push(nb);
          collectRingsUnderAggregator(nb);
        }
      }
    }
  }

  // União final de nós e separação limpa entre upstream e downstream
  const upstreamNodeIds = new Set<string>();
  for (const nid of upstreamAllNodeIds) {
    if (nid !== targetNodeId) {
      upstreamNodeIds.add(nid);
    }
  }

  const extractedNodeIds = new Set<string>([targetNodeId, ...upstreamNodeIds, ...downstreamNodeIds]);
  const extractedEdgeIds = new Set<string>();
  const upstreamEdgeIds = new Set<string>();
  const downstreamEdgeIds = new Set<string>();

  for (const e of edges) {
    if (!extractedNodeIds.has(e.source_id) || !extractedNodeIds.has(e.target_id)) {
      continue;
    }
    extractedEdgeIds.add(e.edge_id);
    if (upstreamAllNodeIds.has(e.source_id) && upstreamAllNodeIds.has(e.target_id)) {
      upstreamEdgeIds.add(e.edge_id);
    } else {
      downstreamEdgeIds.add(e.edge_id);
    }
  }

  // 4) Diagnóstico resumido da saúde/redundância do trajeto UPSTREAM (alvo -> CORE)
  const finalReachedRoots = rootIds.filter((r) => upstreamAllNodeIds.has(r));
  const upstreamSubEdges = edges.filter((e) => upstreamEdgeIds.has(e.edge_id));

  const isNodeDown = (id: string) => byNodeId[id]?.status === 'down' || byNodeId[id]?.icmpPing === 0;
  const isEdgeDown = (e: TopologyEdge) =>
    byEdgeId[e.edge_id]?.status === 'down' || isNodeDown(e.source_id) || isNodeDown(e.target_id);

  const canReachRoot = (blockedEdgeId?: string): boolean => {
    if (isNodeDown(targetNodeId)) {
      return false;
    }
    const q = [targetNodeId];
    const vis = new Set<string>([targetNodeId]);
    let qi = 0;
    while (qi < q.length) {
      const curr = q[qi++];
      if (rootSet.has(curr)) {
        return true;
      }
      for (const e of upstreamSubEdges) {
        if (e.edge_id === blockedEdgeId || isEdgeDown(e)) {
          continue;
        }
        const nb = e.source_id === curr ? e.target_id : e.target_id === curr ? e.source_id : null;
        if (nb && !isNodeDown(nb) && !vis.has(nb)) {
          vis.add(nb);
          q.push(nb);
        }
      }
    }
    return false;
  };

  let healthStatus: IsolatedPathHealth;
  let healthSummary: string;

  const reachableNow = finalReachedRoots.length > 0 && canReachRoot();
  if (!reachableNow) {
    healthStatus = 'broken';
    healthSummary = 'Trajeto interrompido';
  } else {
    // Testa se o trajeto upstream sobrevive à perda de qualquer 1 enlace operacional
    const operationalUpEdges = upstreamSubEdges.filter((e) => !isEdgeDown(e));
    let hasSinglePointOfFailure = false;
    for (const e of operationalUpEdges) {
      if (!canReachRoot(e.edge_id)) {
        hasSinglePointOfFailure = true;
        break;
      }
    }

    const hasAnyDownInUpstream =
      Array.from(upstreamAllNodeIds).some((id) => isNodeDown(id)) ||
      upstreamSubEdges.some((e) => isEdgeDown(e));
    const hasAnyWarningInUpstream =
      Array.from(upstreamAllNodeIds).some((id) => byNodeId[id]?.status === 'warning') ||
      upstreamSubEdges.some((e) => byEdgeId[e.edge_id]?.status === 'warning' || byEdgeId[e.edge_id]?.hasL1Error);
    const ringIsOpen = Boolean(
      targetIsAccess && targetNode.ring_id && graphAnalysis?.openRingIds.has(targetNode.ring_id)
    );

    if (hasAnyDownInUpstream || ringIsOpen || hasAnyWarningInUpstream) {
      healthStatus = 'degraded';
      healthSummary = hasSinglePointOfFailure
        ? 'Degradado · sem redundância ativa'
        : 'Trajeto ativo com alerta';
    } else if (hasSinglePointOfFailure) {
      healthStatus = 'no_redundancy';
      healthSummary = 'Caminho único (sem redundância)';
    } else {
      healthStatus = 'redundant';
      healthSummary = 'Caminho redundante íntegro';
    }
  }

  const rootLabel =
    finalReachedRoots.length > 0
      ? finalReachedRoots.map((id) => nodeById.get(id)?.label || id).join(' / ')
      : rootIds.map((id) => nodeById.get(id)?.label || id).join(' / ') || 'CORE';

  return {
    targetNodeId,
    targetLabel: targetNode.label || targetNode.hostname,
    rootIds: finalReachedRoots.length > 0 ? finalReachedRoots : rootIds,
    rootLabel,
    nodeIds: extractedNodeIds,
    edgeIds: extractedEdgeIds,
    upstreamNodeIds,
    upstreamEdgeIds,
    downstreamNodeIds,
    downstreamEdgeIds,
    nodeCount: extractedNodeIds.size,
    edgeCount: extractedEdgeIds.size,
    upstreamCount: upstreamNodeIds.size,
    downstreamCount: downstreamNodeIds.size,
    healthStatus,
    healthSummary,
  };
}

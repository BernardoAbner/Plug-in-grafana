import { EdgeDevice, EdgeDeviceTelemetry, EdgeTelemetry, SwitchTelemetry, TopologyEdge, TopologyNode } from '../types';

export interface OpenRingSecondFailureRisk {
  ringId: string;
  brokenEdgeLabel: string;
  criticalNextEdgeLabel: string;
  maxIsolatedSwitches: number;
  maxIsolatedEdgeDevices: number;
  isolatedSwitchLabels: string[];
}

export interface TopologyIncident {
  id: string;
  severity: 'critical' | 'warning';
  category: 'outage' | 'open_ring' | 'degradation';
  title: string;
  probableCauseLabel: string;
  detail: string;
  secondFailureWarning?: string;
  focusNodeIds: string[];
  ringId?: string;
  affectedSwitches: number;
  affectedEdgeDevices: number;
  impactScore: number;
}

export interface GraphAnalysisOptions {
  /** Nós simulados como DOWN para preparação do modo What-If (não muta byNodeId) */
  simulatedDownNodeIds?: Set<string>;
  /** Enlaces simulados como DOWN para preparação do modo What-If (não muta byEdgeId) */
  simulatedDownEdgeIds?: Set<string>;
  /** Telemetria + Triggers Zabbix dos dispositivos de borda (sobe alertas de borda para o botão Alertas) */
  byDeviceId?: Record<string, EdgeDeviceTelemetry>;
}

export interface RingStructureAnalysis {
  ringId: string;
  /** true apenas quando existe componente biconexo com >= 3 nós distintos envolvendo membros do grupo */
  isRedundantRing: boolean;
  /** Nós membros do grupo pertencentes ao(s) ciclo(s) redundante(s) */
  cycleMemberNodeIds: Set<string>;
  /** Todos os nós (membros + agregadores) pertencentes ao(s) ciclo(s) redundante(s) */
  cycleAllNodeIds: Set<string>;
  /** Enlaces reais que integram o(s) ciclo(s) redundante(s) */
  cycleEdgeIds: Set<string>;
  /** Nós membros do grupo pendurados fora do ciclo (cauda / ramificação sem redundância) */
  spurNodeIds: Set<string>;
  /** Agregadores diretamente acoplados ao grupo */
  aggregatorIds: Set<string>;
}

export interface GraphAnalysisResult {
  /** Mapa node_id -> quantidade de switches impactados a jusante (para causas prováveis) */
  probableCauseMap: Record<string, number>;
  /** Mapa node_id -> node_id da causa provável que o tornou inacessível */
  impactedByMap: Record<string, string>;
  /** Conjunto de anéis genuinamente redundantes (componente biconexo >= 3 nós) */
  redundantRingIds: Set<string>;
  /** Conjunto de grupos sem redundância estrutural (radial/estrela/linear/LACP puro) */
  noRedundancyRingIds: Set<string>;
  /** Nós em ramificação/cauda pendurados fora do ciclo de um anel redundante */
  spurNodeIds: Set<string>;
  /** Conjunto de anéis redundantes atualmente abertos por quebra real no ciclo L2 */
  openRingIds: Set<string>;
  /** Risco preditivo de 2ª falha para cada anel aberto */
  openRingRisks: Record<string, OpenRingSecondFailureRisk>;
  /** Mapa node_id -> lista de portas REP ALT naquele switch */
  repAltPortsByNode: Record<string, string[]>;
  /** Lista consolidada de incidentes agrupada por causa provável e ordenada por impacto */
  incidents: TopologyIncident[];
}

export interface FocusHighlightResult {
  nodeIds: Set<string>;
  edgeIds: Set<string>;
}

function isRadioNode(node: TopologyNode, allEdges?: TopologyEdge[]): boolean {
  if (node.role === 'radio') {
    return true;
  }
  const upper = (node.ring_id || '').trim().toUpperCase();
  if (upper === 'RF-LINK') {
    return true;
  }
  if (!allEdges) {
    return false;
  }
  return allEdges.some(
    (e) =>
      (e.is_rf || e.media_type === 'RF') &&
      (e.source_id === node.node_id || e.target_id === node.node_id)
  );
}

/**
 * Determina de forma 100% plug-and-play (sem depender de nomes fixos) se um grupo
 * representa uma ponte de rádios RF (que jamais deve entrar na contagem de anéis).
 */
export function isRadioGroup(
  ringId: string | undefined,
  allNodes?: TopologyNode[],
  allEdges?: TopologyEdge[]
): boolean {
  if (!ringId) {
    return false;
  }
  const upper = ringId.trim().toUpperCase();
  if (upper === 'RF-LINK') {
    return true;
  }
  if (!allNodes || allNodes.length === 0) {
    return false;
  }
  const members = allNodes.filter((n) => (n.ring_id || '').trim() === ringId.trim());
  if (members.length === 0) {
    return false;
  }
  return members.every((n) => isRadioNode(n, allEdges));
}

export function isAccessRingGroup(
  ringId: string | undefined,
  allNodes?: TopologyNode[],
  allEdges?: TopologyEdge[]
): boolean {
  if (!ringId) {
    return false;
  }
  const upper = ringId.trim().toUpperCase();
  if (upper === '' || upper === 'CORE' || upper === 'DIST' || upper === 'RF-LINK') {
    return false;
  }
  if (allNodes && isRadioGroup(ringId, allNodes, allEdges)) {
    return false;
  }
  return true;
}

function buildAdjacency(
  nodes: TopologyNode[],
  edges: TopologyEdge[]
): Map<string, Array<{ neighborId: string; edge: TopologyEdge }>> {
  const adj = new Map<string, Array<{ neighborId: string; edge: TopologyEdge }>>();
  for (const n of nodes) {
    adj.set(n.node_id, []);
  }
  for (const e of edges) {
    if (!adj.has(e.source_id) || !adj.has(e.target_id)) {
      continue;
    }
    adj.get(e.source_id)!.push({ neighborId: e.target_id, edge: e });
    adj.get(e.target_id)!.push({ neighborId: e.source_id, edge: e });
  }
  return adj;
}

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
 * Extrai o subgrafo completo de um grupo de acesso:
 *  1) Switches membros do grupo (`ring_id === ringId`)
 *  2) Agregadores diretamente acoplados (`core`, `distribution` ou `is_ring_aggregator`)
 *  3) Fechamento real pelo Backbone: quando o grupo é dual-homed em >= 2 agregadores que não possuem
 *     cabo direto entre si (ex.: `DIST-05` e `DIST-06` fechando via `CORE-01`), inclui automaticamente
 *     o menor caminho estritamente pela infraestrutura upstream (`CORE`/`DIST`) e seus enlaces reais!
 *     (Jamais atravessa switches `access` de outros grupos.)
 */
export function extractRingSubgraph(
  ringId: string,
  allNodes: TopologyNode[],
  allEdges: TopologyEdge[]
): {
  memberIds: Set<string>;
  aggregatorIds: Set<string>;
  subEdges: TopologyEdge[];
} {
  const nodeById = new Map(allNodes.map((n) => [n.node_id, n]));
  const memberIds = new Set(allNodes.filter((n) => n.ring_id === ringId).map((n) => n.node_id));
  const aggregatorIds = new Set<string>();
  const subEdgesMap = new Map<string, TopologyEdge>();

  const isUpstreamInfra = (n: TopologyNode | undefined): boolean =>
    Boolean(n && (n.role === 'core' || n.role === 'distribution' || n.is_ring_aggregator) && !isRadioNode(n, allEdges));

  for (const edge of allEdges) {
    const sIn = memberIds.has(edge.source_id);
    const tIn = memberIds.has(edge.target_id);
    if (sIn && tIn) {
      subEdgesMap.set(edge.edge_id, edge);
    } else if (sIn || tIn) {
      const extId = sIn ? edge.target_id : edge.source_id;
      const extNode = nodeById.get(extId);
      if (isUpstreamInfra(extNode)) {
        aggregatorIds.add(extId);
        subEdgesMap.set(edge.edge_id, edge);
      }
    }
  }

  // Inclui enlaces diretos já existentes entre os agregadores acoplados
  if (aggregatorIds.size >= 2) {
    for (const edge of allEdges) {
      if (aggregatorIds.has(edge.source_id) && aggregatorIds.has(edge.target_id)) {
        subEdgesMap.set(edge.edge_id, edge);
      }
    }

    // Verifica se todos os agregadores já estão conectados entre si por enlaces diretos;
    // caso contrário, busca o menor caminho real no backbone upstream (ex.: DIST-05 <-> CORE-01 <-> DIST-06)
    const backboneAdj = new Map<string, Array<{ neighborId: string; edge: TopologyEdge }>>();
    for (const n of allNodes) {
      if (!memberIds.has(n.node_id) && isUpstreamInfra(n)) {
        backboneAdj.set(n.node_id, []);
      }
    }
    for (const e of allEdges) {
      if (backboneAdj.has(e.source_id) && backboneAdj.has(e.target_id) && e.source_id !== e.target_id) {
        backboneAdj.get(e.source_id)!.push({ neighborId: e.target_id, edge: e });
        backboneAdj.get(e.target_id)!.push({ neighborId: e.source_id, edge: e });
      }
    }

    const directAggList = Array.from(aggregatorIds);
    const anchorAgg = directAggList[0];
    for (let i = 1; i < directAggList.length; i++) {
      const targetAgg = directAggList[i];
      // Checa se já existe enlace direto entre anchorAgg e targetAgg em subEdgesMap
      const alreadyDirect = Array.from(subEdgesMap.values()).some(
        (e) =>
          (e.source_id === anchorAgg && e.target_id === targetAgg) ||
          (e.source_id === targetAgg && e.target_id === anchorAgg)
      );
      if (alreadyDirect) {
        continue;
      }

      // BFS estrito no backbone upstream de anchorAgg até targetAgg
      const prev = new Map<string, { parentId: string; edge: TopologyEdge } | null>([[anchorAgg, null]]);
      const q = [anchorAgg];
      let head = 0;
      while (head < q.length && !prev.has(targetAgg)) {
        const curr = q[head++];
        for (const step of backboneAdj.get(curr) ?? []) {
          if (!prev.has(step.neighborId)) {
            prev.set(step.neighborId, { parentId: curr, edge: step.edge });
            q.push(step.neighborId);
          }
        }
      }

      if (prev.has(targetAgg)) {
        let cur: string | undefined = targetAgg;
        while (cur) {
          aggregatorIds.add(cur);
          const link = prev.get(cur);
          if (!link) {
            break;
          }
          subEdgesMap.set(link.edge.edge_id, link.edge);
          // Inclui também enlaces paralelos (LACP) entre o mesmo par de backbone se existirem
          for (const e of allEdges) {
            if (
              (e.source_id === link.parentId && e.target_id === cur) ||
              (e.source_id === cur && e.target_id === link.parentId)
            ) {
              subEdgesMap.set(e.edge_id, e);
            }
          }
          cur = link.parentId;
        }
      }
    }
  }

  return {
    memberIds,
    aggregatorIds,
    subEdges: Array.from(subEdgesMap.values()),
  };
}

/**
 * Analisa matematicamente a estrutura de um grupo usando Componentes Biconexos de Tarjan
 * sobre grafo simples (arestas paralelas colapsadas):
 *  - Exclui grupos de Rádio/RF (nunca contam como anel).
 *  - Colapsa arestas paralelas (LACP / EtherChannel entre A <-> B NÃO forma anel).
 *  - Exige componente biconexo com >= 3 nós distintos envolvendo membros do grupo.
 *  - Suporta Anel com Cauda/Ramificação (ex.: ANEL-01 na SIM-MQ01): separa nós do ciclo
 *    (`cycleMemberNodeIds`) de nós pendurados em cauda sem redundância (`spurNodeIds`).
 */
export function analyzeRingStructure(
  ringId: string,
  allNodes: TopologyNode[],
  allEdges: TopologyEdge[]
): RingStructureAnalysis {
  const empty: RingStructureAnalysis = {
    ringId,
    isRedundantRing: false,
    cycleMemberNodeIds: new Set(),
    cycleAllNodeIds: new Set(),
    cycleEdgeIds: new Set(),
    spurNodeIds: new Set(),
    aggregatorIds: new Set(),
  };

  if (!isAccessRingGroup(ringId, allNodes, allEdges)) {
    return empty;
  }

  const { memberIds, aggregatorIds, subEdges } = extractRingSubgraph(ringId, allNodes, allEdges);
  if (memberIds.size === 0) {
    return empty;
  }

  // 1) Constrói grafo simples não-direcionado (colapsa arestas paralelas / LACP!)
  const vertexIds = Array.from(new Set<string>([...memberIds, ...aggregatorIds]));
  const simpleAdj = new Map<string, Set<string>>();
  for (const v of vertexIds) {
    simpleAdj.set(v, new Set());
  }

  const addSimpleEdge = (u: string, v: string) => {
    if (u === v) {
      return;
    }
    simpleAdj.get(u)?.add(v);
    simpleAdj.get(v)?.add(u);
  };

  for (const e of subEdges) {
    addSimpleEdge(e.source_id, e.target_id);
  }

  // 3) Algoritmo de Tarjan para Componentes Biconexos (BCC) sobre o grafo simples
  const disc = new Map<string, number>();
  const low = new Map<string, number>();
  const parent = new Map<string, string | null>();
  const edgeStack: Array<[string, string]> = [];
  const biconnectedComponents: Array<Set<string>> = [];
  let timer = 0;

  const dfs = (u: string) => {
    timer += 1;
    disc.set(u, timer);
    low.set(u, timer);

    const neighbors = Array.from(simpleAdj.get(u) ?? []);
    for (const v of neighbors) {
      if (!disc.has(v)) {
        parent.set(v, u);
        edgeStack.push([u, v]);
        dfs(v);
        low.set(u, Math.min(low.get(u)!, low.get(v)!));

        if (low.get(v)! >= disc.get(u)!) {
          const comp = new Set<string>();
          while (edgeStack.length > 0) {
            const [eu, ev] = edgeStack.pop()!;
            comp.add(eu);
            comp.add(ev);
            if ((eu === u && ev === v) || (eu === v && ev === u)) {
              break;
            }
          }
          biconnectedComponents.push(comp);
        }
      } else if (v !== parent.get(u) && disc.get(v)! < disc.get(u)!) {
        edgeStack.push([u, v]);
        low.set(u, Math.min(low.get(u)!, disc.get(v)!));
      }
    }
  };

  for (const v of vertexIds) {
    if (!disc.has(v)) {
      parent.set(v, null);
      dfs(v);
      if (edgeStack.length > 0) {
        const comp = new Set<string>();
        while (edgeStack.length > 0) {
          const [eu, ev] = edgeStack.pop()!;
          comp.add(eu);
          comp.add(ev);
        }
        biconnectedComponents.push(comp);
      }
    }
  }

  // 4) Um componente biconexo representa um anel redundante real se tiver >= 3 nós distintos
  //    e contiver ao menos 1 switch membro do grupo
  const cycleAllNodeIds = new Set<string>();
  const cycleMemberNodeIds = new Set<string>();

  for (const comp of biconnectedComponents) {
    if (comp.size < 3) {
      continue;
    }
    let hasMember = false;
    for (const id of comp) {
      if (memberIds.has(id)) {
        hasMember = true;
        break;
      }
    }
    if (!hasMember) {
      continue;
    }
    for (const id of comp) {
      cycleAllNodeIds.add(id);
      if (memberIds.has(id)) {
        cycleMemberNodeIds.add(id);
      }
    }
  }

  const cycleEdgeIds = new Set<string>();
  for (const e of subEdges) {
    if (e.source_id !== e.target_id && cycleAllNodeIds.has(e.source_id) && cycleAllNodeIds.has(e.target_id)) {
      cycleEdgeIds.add(e.edge_id);
    }
  }

  const spurNodeIds = new Set<string>();
  if (cycleMemberNodeIds.size > 0) {
    for (const mId of memberIds) {
      if (!cycleMemberNodeIds.has(mId)) {
        spurNodeIds.add(mId);
      }
    }
  }

  return {
    ringId,
    isRedundantRing: cycleMemberNodeIds.size > 0 && cycleEdgeIds.size >= 2,
    cycleMemberNodeIds,
    cycleAllNodeIds,
    cycleEdgeIds,
    spurNodeIds,
    aggregatorIds,
  };
}

/**
 * Testa matematicamente se um grupo possui um ANEL REDUNDANTE REAL
 * (componente biconexo com >= 3 nós distintos no grafo simples).
 */
export function checkRingStructuralRedundancy(
  ringId: string,
  allNodes: TopologyNode[],
  allEdges: TopologyEdge[]
): boolean {
  return analyzeRingStructure(ringId, allNodes, allEdges).isRedundantRing;
}

function formatEdgeShortLabel(edge: TopologyEdge, nodeById: Map<string, TopologyNode>): string {
  const s = nodeById.get(edge.source_id)?.label || edge.source_id;
  const t = nodeById.get(edge.target_id)?.label || edge.target_id;
  const ports =
    edge.source_port || edge.target_port ? ` (${edge.source_port || '?'}↔${edge.target_port || '?'})` : '';
  return `${s} ↔ ${t}${ports}`;
}

/**
 * Motor de Inteligência de Grafo OT v3:
 *  - Causa Provável vs. Impactado (BFS a partir do Core)
 *  - Detecção de Anel por Componentes Biconexos de Tarjan (suporta anel com cauda,
 *    imune a LACP/cabos paralelos, cascatas/estrelas e exclui pontes RF)
 *  - Anel Aberto estritamente por continuidade L2 do ciclo + Predição de impacto em 2ª falha
 *  - Detecção de portas REP ALT por switch
 *  - Lista consolidada de Incidentes agrupada por Causa Provável e ordenada por Impacto
 */
export function analyzeTopologyGraph(
  nodes: TopologyNode[],
  edges: TopologyEdge[],
  byNodeId: Record<string, SwitchTelemetry>,
  byEdgeId: Record<string, EdgeTelemetry>,
  edgeDevices: EdgeDevice[] = [],
  options?: GraphAnalysisOptions
): GraphAnalysisResult {
  const nodeById = new Map(nodes.map((n) => [n.node_id, n]));
  const adj = buildAdjacency(nodes, edges);
  const roots = findRootNodeIds(nodes);
  const coreDist = computeCoreDistances(nodes, adj);
  const simulatedDownNodeIds = options?.simulatedDownNodeIds;
  const simulatedDownEdgeIds = options?.simulatedDownEdgeIds;

  const deviceCountByNode: Record<string, number> = {};
  for (const d of edgeDevices) {
    deviceCountByNode[d.parent_node_id] = (deviceCountByNode[d.parent_node_id] ?? 0) + 1;
  }

  // 1) Portas REP ALT por switch
  const repAltPortsByNode: Record<string, string[]> = {};
  for (const edge of edges) {
    const eTel = byEdgeId[edge.edge_id];
    if (edge.is_blocked || eTel?.status === 'blocked') {
      const srcNode = nodeById.get(edge.source_id);
      const dstNode = nodeById.get(edge.target_id);
      const targetSwitch =
        srcNode?.role === 'access' && dstNode?.role !== 'access'
          ? srcNode
          : dstNode?.role === 'access' && srcNode?.role !== 'access'
          ? dstNode
          : dstNode ?? srcNode;
      if (targetSwitch) {
        const portName =
          targetSwitch.node_id === edge.source_id
            ? edge.source_port || 'REP'
            : edge.target_port || 'REP';
        const list = repAltPortsByNode[targetSwitch.node_id] ?? [];
        if (!list.includes(portName)) {
          list.push(portName);
        }
        repAltPortsByNode[targetSwitch.node_id] = list;
      }
    }
  }

  // 2) Causa Provável vs. Impactado (estritamente nós DOWN / offline ou em simulatedDownNodeIds)
  const downSet = new Set<string>();
  for (const n of nodes) {
    const tel = byNodeId[n.node_id];
    const isOffline = tel?.status === 'down' || tel?.icmpPing === 0;
    const isSimulatedDown = Boolean(simulatedDownNodeIds?.has(n.node_id));
    if (isOffline || isSimulatedDown) {
      downSet.add(n.node_id);
    }
  }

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

  const probableCauseIds = new Set<string>();
  for (const downId of downSet) {
    if (roots.includes(downId)) {
      probableCauseIds.add(downId);
      continue;
    }
    const neighbors = adj.get(downId) ?? [];
    if (neighbors.some((nb) => healthyReachable.has(nb.neighborId))) {
      probableCauseIds.add(downId);
    }
  }

  if (downSet.size > 0 && probableCauseIds.size === 0) {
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
      probableCauseIds.add(bestId);
    }
  }

  const probableCauseMap: Record<string, number> = {};
  const impactedByMap: Record<string, string> = {};
  const impactedChildrenByCause: Record<string, string[]> = {};
  const propQueue: Array<{ nodeId: string; rootId: string }> = [];

  for (const rcId of probableCauseIds) {
    probableCauseMap[rcId] = 0;
    impactedChildrenByCause[rcId] = [];
    propQueue.push({ nodeId: rcId, rootId: rcId });
  }

  const visitedImpacted = new Set<string>(probableCauseIds);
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
        probableCauseMap[rootId] = (probableCauseMap[rootId] ?? 0) + 1;
        impactedChildrenByCause[rootId].push(neighborId);
        propQueue.push({ nodeId: neighborId, rootId });
      }
    }
  }

  // 3) Classificação estrutural dos grupos de acesso via Tarjan (excluindo Pontes RF!)
  const redundantRingIds = new Set<string>();
  const noRedundancyRingIds = new Set<string>();
  const spurNodeIds = new Set<string>();
  const openRingIds = new Set<string>();
  const openRingRisks: Record<string, OpenRingSecondFailureRisk> = {};

  const distinctAccessRings = Array.from(
    new Set(nodes.map((n) => n.ring_id).filter((r) => isAccessRingGroup(r, nodes, edges)))
  );

  for (const ringId of distinctAccessRings) {
    const structure = analyzeRingStructure(ringId, nodes, edges);
    if (!structure.isRedundantRing) {
      noRedundancyRingIds.add(ringId);
      continue;
    }

    redundantRingIds.add(ringId);
    for (const sId of structure.spurNodeIds) {
      spurNodeIds.add(sId);
    }

    // Regra estrita de continuidade topológica L2 para Anel Aberto (isRingOpen):
    // Considera exclusivamente nós e enlaces pertencentes ao CICLO do componente biconexo.
    // Nós pendurados em cauda/ramificação ou alertas de saúde em nós UP NÃO abrem o anel.
    const { memberIds, aggregatorIds, subEdges } = extractRingSubgraph(ringId, nodes, edges);
    const cycleEdges = subEdges.filter((e) => structure.cycleEdgeIds.has(e.edge_id));

    const downCycleNodeIds: string[] = [];
    for (const cId of structure.cycleAllNodeIds) {
      if (downSet.has(cId)) {
        downCycleNodeIds.push(cId);
      }
    }

    const brokenCycleEdges = cycleEdges.filter((e) => {
      const isRepBlocked = e.is_blocked || byEdgeId[e.edge_id]?.status === 'blocked';
      if (isRepBlocked) {
        return false;
      }
      const isEdgeSimulatedDown = Boolean(simulatedDownEdgeIds?.has(e.edge_id));
      const isEdgeInterfaceDown = byEdgeId[e.edge_id]?.status === 'down';
      const touchesDownNode = downSet.has(e.source_id) || downSet.has(e.target_id);
      return isEdgeSimulatedDown || isEdgeInterfaceDown || touchesDownNode;
    });

    const isRingOpen = downCycleNodeIds.length > 0 || brokenCycleEdges.length > 0;

    if (isRingOpen) {
      openRingIds.add(ringId);

      // Simula 2ª falha em cada enlace operacional restante do subgrafo (em anel aberto, REP ALT assume forwarding!)
      const activeRemainingEdges = subEdges.filter(
        (e) =>
          !brokenCycleEdges.some((b) => b.edge_id === e.edge_id) &&
          !simulatedDownEdgeIds?.has(e.edge_id) &&
          byEdgeId[e.edge_id]?.status !== 'down' &&
          !downSet.has(e.source_id) &&
          !downSet.has(e.target_id)
      );
      const ringRoots = (
        aggregatorIds.size > 0 ? Array.from(aggregatorIds) : [Array.from(structure.cycleMemberNodeIds)[0]]
      ).filter((id) => !downSet.has(id));

      let worstIsolatedIds: string[] = [];
      let worstNextEdge: TopologyEdge | undefined;

      for (const candidateFailEdge of activeRemainingEdges) {
        // Avalia 2ª falha em qualquer enlace operacional do ciclo restante
        if (!structure.cycleEdgeIds.has(candidateFailEdge.edge_id)) {
          continue;
        }
        const reach = new Set<string>(ringRoots);
        const q = [...ringRoots];
        let qh = 0;
        while (qh < q.length) {
          const curr = q[qh++];
          for (const e of activeRemainingEdges) {
            if (e.edge_id === candidateFailEdge.edge_id) {
              continue;
            }
            const next = e.source_id === curr ? e.target_id : e.target_id === curr ? e.source_id : null;
            if (next && !downSet.has(next) && !reach.has(next)) {
              reach.add(next);
              q.push(next);
            }
          }
        }

        const newlyIsolated = Array.from(memberIds).filter((mId) => !downSet.has(mId) && !reach.has(mId));
        if (newlyIsolated.length > worstIsolatedIds.length) {
          worstIsolatedIds = newlyIsolated;
          worstNextEdge = candidateFailEdge;
        }
      }

      if (worstNextEdge && worstIsolatedIds.length > 0) {
        const isolatedDevices = worstIsolatedIds.reduce((acc, id) => acc + (deviceCountByNode[id] ?? 0), 0);
        const primaryBreakLabel =
          brokenCycleEdges.length > 0
            ? formatEdgeShortLabel(brokenCycleEdges[0], nodeById)
            : `Switch fora: ${nodeById.get(downCycleNodeIds[0])?.label || downCycleNodeIds[0]}`;
        openRingRisks[ringId] = {
          ringId,
          brokenEdgeLabel: primaryBreakLabel,
          criticalNextEdgeLabel: formatEdgeShortLabel(worstNextEdge, nodeById),
          maxIsolatedSwitches: worstIsolatedIds.length,
          maxIsolatedEdgeDevices: isolatedDevices,
          isolatedSwitchLabels: worstIsolatedIds.map((id) => nodeById.get(id)?.label || id),
        };
      }
    }
  }

  // 4) Constrói lista consolidada de Incidentes agrupada por Causa Provável e ordenada por Impacto
  const incidents: TopologyIncident[] = [];

  for (const causeId of probableCauseIds) {
    const causeNode = nodeById.get(causeId);
    if (!causeNode) {
      continue;
    }
    const children = impactedChildrenByCause[causeId] ?? [];
    const allAffectedNodeIds = [causeId, ...children];
    const totalDevices = allAffectedNodeIds.reduce((sum, id) => sum + (deviceCountByNode[id] ?? 0), 0);
    const causeLabel = causeNode.label || causeNode.hostname;

    const title =
      children.length > 0
        ? `Indisponibilidade em ${causeNode.ring_id} (${allAffectedNodeIds.length} switches fora)`
        : `Switch fora: ${causeLabel} (${causeNode.ip || 'sem IP'})`;

    const detail =
      children.length > 0
        ? `Causa provável: perda de comunicação a partir de ${causeLabel}. Impacto: ${allAffectedNodeIds.length} switches e ${totalDevices} ativos de borda.`
        : `Sem resposta ICMP/SNMP em ${causeLabel}. Impacto direto: 1 switch e ${totalDevices} ativos de borda.`;

    incidents.push({
      id: `outage:${causeId}`,
      severity: 'critical',
      category: 'outage',
      title,
      probableCauseLabel: causeLabel,
      detail,
      focusNodeIds: allAffectedNodeIds,
      ringId: isAccessRingGroup(causeNode.ring_id, nodes, edges) ? causeNode.ring_id : undefined,
      affectedSwitches: allAffectedNodeIds.length,
      affectedEdgeDevices: totalDevices,
      impactScore: 1000 + allAffectedNodeIds.length * 25 + totalDevices,
    });
  }

  for (const ringId of openRingIds) {
    const ringMembers = nodes.filter((n) => n.ring_id === ringId);
    const upMembers = ringMembers.filter((n) => !downSet.has(n.node_id));
    if (upMembers.length === 0) {
      continue;
    }
    const risk = openRingRisks[ringId];
    const secondFailureWarning = risk
      ? `2ª falha em ${risk.criticalNextEdgeLabel} isolará até ${risk.maxIsolatedSwitches} switch(es) (${risk.isolatedSwitchLabels.slice(0, 4).join(', ')}${risk.isolatedSwitchLabels.length > 4 ? '…' : ''}) e ${risk.maxIsolatedEdgeDevices} ativo(s) de borda.`
      : 'Anel operando sem caminho redundante ativo.';

    incidents.push({
      id: `open-ring:${ringId}`,
      severity: 'warning',
      category: 'open_ring',
      title: `Anel Aberto em ${ringId} (sem redundância ativa)`,
      probableCauseLabel: risk?.brokenEdgeLabel ?? ringId,
      detail: risk ? `Enlace interrompido: ${risk.brokenEdgeLabel}.` : `Enlace de fechamento interrompido em ${ringId}.`,
      secondFailureWarning,
      focusNodeIds: ringMembers.map((n) => n.node_id),
      ringId,
      affectedSwitches: risk?.maxIsolatedSwitches ?? upMembers.length,
      affectedEdgeDevices: risk?.maxIsolatedEdgeDevices ?? 0,
      impactScore: 500 + (risk?.maxIsolatedSwitches ?? 1) * 15 + (risk?.maxIsolatedEdgeDevices ?? 0),
    });
  }

  // Degradações e Triggers Zabbix em switches UP (CPU alta, perda, erros L1, Half-Duplex, Problems Zabbix)
  for (const node of nodes) {
    if (downSet.has(node.node_id)) {
      continue;
    }
    const swTel = byNodeId[node.node_id];
    const nodeEdges = edges.filter((e) => e.source_id === node.node_id || e.target_id === node.node_id);
    const l1Edges = nodeEdges.filter((e) => byEdgeId[e.edge_id]?.hasL1Error && byEdgeId[e.edge_id]?.status !== 'down');
    const isSwWarn = swTel?.status === 'warning';
    const swProblems = (swTel?.activeProblems ?? []).filter((p) => p.severity >= 2);

    if (!isSwWarn && l1Edges.length === 0 && swProblems.length === 0) {
      continue;
    }

    const reasons: string[] = [];
    for (const prob of swProblems.slice(0, 3)) {
      reasons.push(prob.problem);
    }
    if (swTel?.cpuUtil !== undefined && swTel.cpuUtil >= 85) {
      reasons.push(`CPU ${swTel.cpuUtil.toFixed(0)}%`);
    }
    if (swTel?.icmpLoss !== undefined && swTel.icmpLoss >= 10) {
      reasons.push(`Perda ICMP ${swTel.icmpLoss.toFixed(0)}%`);
    }
    for (const le of l1Edges) {
      const et = byEdgeId[le.edge_id]!;
      const myPort = le.source_id === node.node_id ? le.source_port : le.target_port;
      if (et.isHalfDuplex) {
        reasons.push(`Half-Duplex (${myPort || 'porta'})`);
      } else if (et.totalErrors > 0) {
        reasons.push(`${et.totalErrors} erros/disc (${myPort || 'porta'})`);
      }
    }

    if (reasons.length === 0) {
      reasons.push('Degradação operacional');
    }

    const hasHighTrigger = swProblems.some((p) => p.severity >= 4);
    const devCount = deviceCountByNode[node.node_id] ?? 0;
    const label = node.label || node.hostname;
    incidents.push({
      id: `degrad:${node.node_id}`,
      severity: hasHighTrigger ? 'critical' : 'warning',
      category: 'degradation',
      title: `${hasHighTrigger ? 'Trigger crítica' : 'Degradação'} em ${label}: ${reasons.slice(0, 2).join(' · ')}`,
      probableCauseLabel: label,
      detail: `${node.hostname} (${node.ip || 'sem IP'}) — ${reasons.join(', ')}.`,
      focusNodeIds: [node.node_id],
      ringId: isAccessRingGroup(node.ring_id, nodes, edges) ? node.ring_id : undefined,
      affectedSwitches: 1,
      affectedEdgeDevices: devCount,
      impactScore: (hasHighTrigger ? 260 : 100) + devCount,
    });
  }

  // Alertas/Quedas/Triggers Zabbix em dispositivos de borda (agrupados por switch pai UP)
  const byDeviceId = options?.byDeviceId;
  if (byDeviceId && edgeDevices.length > 0) {
    const alertDevsByParent = new Map<string, Array<{ dev: EdgeDevice; tel: EdgeDeviceTelemetry }>>();
    for (const dev of edgeDevices) {
      if (downSet.has(dev.parent_node_id)) {
        continue; // Switch pai já está DOWN (causa provável já listada)
      }
      const dTel = byDeviceId[dev.device_id];
      if (!dTel || dTel.inMaintenance) {
        continue;
      }
      const hasTrigger = (dTel.activeProblems ?? []).some((p) => p.severity >= 2);
      const isAlert = dTel.status === 'down' || dTel.status === 'warning' || dTel.cableMovedSuspected || hasTrigger;
      if (!isAlert) {
        continue;
      }
      const list = alertDevsByParent.get(dev.parent_node_id) ?? [];
      list.push({ dev, tel: dTel });
      alertDevsByParent.set(dev.parent_node_id, list);
    }

    for (const [parentId, items] of alertDevsByParent) {
      const parentNode = nodeById.get(parentId);
      if (!parentNode) {
        continue;
      }
      const parentLabel = parentNode.label || parentNode.hostname;
      const hasCrit = items.some(
        ({ tel }) => tel.status === 'down' || (tel.activeProblems ?? []).some((p) => p.severity >= 4)
      );
      const downCount = items.filter(({ tel }) => tel.status === 'down').length;
      const triggerNames = items
        .flatMap(({ tel }) => (tel.activeProblems ?? []).filter((p) => p.severity >= 2).map((p) => p.problem))
        .slice(0, 2);
      const sampleNames = items.slice(0, 3).map(({ dev }) => `${dev.name}${dev.switch_port ? ` (${dev.switch_port})` : ''}`);
      const summaryParts: string[] = [];
      if (downCount > 0) {
        summaryParts.push(`${downCount} fora`);
      }
      if (triggerNames.length > 0) {
        summaryParts.push(triggerNames.join(' · '));
      } else if (items.length > downCount) {
        summaryParts.push(`${items.length - downCount} em alerta`);
      }
      incidents.push({
        id: `edge-dev:${parentId}`,
        severity: hasCrit ? 'critical' : 'warning',
        category: 'degradation',
        title: `Borda em ${parentLabel}: ${summaryParts.join(' · ') || `${items.length} alerta(s)`}`,
        probableCauseLabel: parentLabel,
        detail: `${items.length} ativo(s) de borda em ${parentNode.hostname}: ${sampleNames.join(', ')}${items.length > 3 ? ` +${items.length - 3}` : ''}.`,
        focusNodeIds: [parentId],
        ringId: isAccessRingGroup(parentNode.ring_id, nodes, edges) ? parentNode.ring_id : undefined,
        affectedSwitches: 0,
        affectedEdgeDevices: items.length,
        impactScore: (hasCrit ? 180 : 80) + items.length * 5,
      });
    }
  }

  incidents.sort((a, b) => b.impactScore - a.impactScore);

  return {
    probableCauseMap,
    impactedByMap,
    redundantRingIds,
    noRedundancyRingIds,
    spurNodeIds,
    openRingIds,
    openRingRisks,
    repAltPortsByNode,
    incidents,
  };
}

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

  const upQueue: string[] = [focusedNodeId];
  const upVisited = new Set<string>([focusedNodeId]);
  let uHead = 0;
  while (uHead < upQueue.length) {
    const curr = upQueue[uHead++];
    const currD = coreDist.get(curr) ?? 0;
    for (const { neighborId, edge } of adj.get(curr) ?? []) {
      const nbD = coreDist.get(neighborId) ?? Number.POSITIVE_INFINITY;
      const sameRing =
        isAccessRingGroup(focusedNode.ring_id, nodes, edges) && edge.ring_id === focusedNode.ring_id;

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

  for (const edge of edges) {
    if (nodeIds.has(edge.source_id) && nodeIds.has(edge.target_id)) {
      edgeIds.add(edge.edge_id);
    }
  }

  return { nodeIds, edgeIds };
}

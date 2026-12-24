import { EdgeDevice, EdgeTelemetry, SwitchTelemetry, TopologyEdge, TopologyNode } from '../types';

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

export interface GraphAnalysisResult {
  /** Mapa node_id -> quantidade de switches impactados a jusante (para causas prováveis) */
  probableCauseMap: Record<string, number>;
  /** Mapa node_id -> node_id da causa provável que o tornou inacessível */
  impactedByMap: Record<string, string>;
  /** Conjunto de anéis genuinamente redundantes (2-edge-connected aos agregadores) */
  redundantRingIds: Set<string>;
  /** Conjunto de grupos sem redundância estrutural (radial/estrela/linear, ex.: ANEL-06) */
  noRedundancyRingIds: Set<string>;
  /** Conjunto de anéis redundantes atualmente abertos por falha em >=1 enlace */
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

export function isAccessRingGroup(ringId: string | undefined): boolean {
  if (!ringId) {
    return false;
  }
  const upper = ringId.trim().toUpperCase();
  return upper !== '' && upper !== 'CORE' && upper !== 'DIST';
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
 * Extrai o subgrafo de um grupo de acesso (switches do grupo + agregadores diretamente ligados).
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
  const subEdges: TopologyEdge[] = [];

  for (const edge of allEdges) {
    const sIn = memberIds.has(edge.source_id);
    const tIn = memberIds.has(edge.target_id);
    if (sIn && tIn) {
      subEdges.push(edge);
    } else if (sIn || tIn) {
      const extId = sIn ? edge.target_id : edge.source_id;
      const extNode = nodeById.get(extId);
      if (extNode && (extNode.role === 'core' || extNode.role === 'distribution' || extNode.is_ring_aggregator)) {
        aggregatorIds.add(extId);
        subEdges.push(edge);
      }
    }
  }

  // Se houver 2+ agregadores alimentando o anel, eles são interconectados pelo backbone superior
  return { memberIds, aggregatorIds, subEdges };
}

/**
 * Testa matematicamente se um grupo forma um ANEL REDUNDANTE REAL:
 * Para qualquer 1 aresta removida do subgrafo, 100% dos membros do grupo
 * permanecem alcançáveis a partir dos agregadores (2-edge-connected ao backbone).
 */
export function checkRingStructuralRedundancy(
  ringId: string,
  allNodes: TopologyNode[],
  allEdges: TopologyEdge[]
): boolean {
  const { memberIds, aggregatorIds, subEdges } = extractRingSubgraph(ringId, allNodes, allEdges);
  if (memberIds.size === 0 || subEdges.length < memberIds.size + (aggregatorIds.size > 0 ? 1 : 0)) {
    return false;
  }

  const roots = aggregatorIds.size > 0 ? Array.from(aggregatorIds) : [Array.from(memberIds)[0]];

  for (const removedEdge of subEdges) {
    const reachable = new Set<string>(roots);
    const queue = [...roots];
    let head = 0;
    while (head < queue.length) {
      const curr = queue[head++];
      for (const e of subEdges) {
        if (e.edge_id === removedEdge.edge_id) {
          continue;
        }
        let next: string | null = null;
        if (e.source_id === curr) {
          next = e.target_id;
        } else if (e.target_id === curr) {
          next = e.source_id;
        }
        if (next && !reachable.has(next)) {
          reachable.add(next);
          queue.push(next);
        }
      }
    }

    for (const mId of memberIds) {
      if (!reachable.has(mId)) {
        return false;
      }
    }
  }

  return true;
}

function formatEdgeShortLabel(edge: TopologyEdge, nodeById: Map<string, TopologyNode>): string {
  const s = nodeById.get(edge.source_id)?.label || edge.source_id;
  const t = nodeById.get(edge.target_id)?.label || edge.target_id;
  const ports =
    edge.source_port || edge.target_port ? ` (${edge.source_port || '?'}↔${edge.target_port || '?'})` : '';
  return `${s} ↔ ${t}${ports}`;
}

/**
 * Motor de Inteligência de Grafo OT v2:
 *  - Causa Provável vs. Impactado (BFS a partir do Core)
 *  - Classificação real Anel Redundante vs. Sem Redundância (corrige ANEL-06)
 *  - Anel Aberto + Predição de impacto em 2ª falha
 *  - Detecção de portas REP ALT por switch
 *  - Lista consolidada de Incidentes agrupada por Causa Provável e ordenada por Impacto
 */
export function analyzeTopologyGraph(
  nodes: TopologyNode[],
  edges: TopologyEdge[],
  byNodeId: Record<string, SwitchTelemetry>,
  byEdgeId: Record<string, EdgeTelemetry>,
  edgeDevices: EdgeDevice[] = []
): GraphAnalysisResult {
  const nodeById = new Map(nodes.map((n) => [n.node_id, n]));
  const adj = buildAdjacency(nodes, edges);
  const roots = findRootNodeIds(nodes);
  const coreDist = computeCoreDistances(nodes, adj);

  const deviceCountByNode: Record<string, number> = {};
  for (const d of edgeDevices) {
    deviceCountByNode[d.parent_node_id] = (deviceCountByNode[d.parent_node_id] ?? 0) + 1;
  }

  // 1) Portas REP ALT por switch
  const repAltPortsByNode: Record<string, string[]> = {};
  for (const edge of edges) {
    const eTel = byEdgeId[edge.edge_id];
    if (edge.is_blocked || eTel?.status === 'blocked') {
      // Associa o indicador REP ALT ao switch de menor hierarquia ou origem do bloqueio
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

  // 2) Causa Provável vs. Impactado
  const downSet = new Set<string>();
  for (const n of nodes) {
    if (byNodeId[n.node_id]?.status === 'down') {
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

  // 3) Classificação estrutural dos grupos de anel (Anel Redundante vs. Sem Redundância) + Anel Aberto + Risco de 2ª falha
  const redundantRingIds = new Set<string>();
  const noRedundancyRingIds = new Set<string>();
  const openRingIds = new Set<string>();
  const openRingRisks: Record<string, OpenRingSecondFailureRisk> = {};

  const distinctAccessRings = Array.from(
    new Set(nodes.map((n) => n.ring_id).filter((r) => isAccessRingGroup(r)))
  );

  for (const ringId of distinctAccessRings) {
    const isRedundant = checkRingStructuralRedundancy(ringId, nodes, edges);
    if (isRedundant) {
      redundantRingIds.add(ringId);
    } else {
      noRedundancyRingIds.add(ringId);
      continue;
    }

    // Verifica se algum enlace do anel redundante está DOWN atualmente (quando os switches não estão todos mortos)
    const { memberIds, aggregatorIds, subEdges } = extractRingSubgraph(ringId, nodes, edges);
    const brokenEdges = subEdges.filter(
      (e) => !e.is_blocked && byEdgeId[e.edge_id]?.status === 'down'
    );

    if (brokenEdges.length > 0) {
      openRingIds.add(ringId);

      // Simula 2ª falha em cada enlace operacional restante do subgrafo (em anel aberto, REP ALT assume forwarding!)
      const activeRemainingEdges = subEdges.filter(
        (e) => !brokenEdges.some((b) => b.edge_id === e.edge_id) && byEdgeId[e.edge_id]?.status !== 'down'
      );
      const ringRoots = (aggregatorIds.size > 0 ? Array.from(aggregatorIds) : [Array.from(memberIds)[0]]).filter(
        (id) => !downSet.has(id)
      );

      let worstIsolatedIds: string[] = [];
      let worstNextEdge: TopologyEdge | undefined;

      for (const candidateFailEdge of activeRemainingEdges) {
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
        openRingRisks[ringId] = {
          ringId,
          brokenEdgeLabel: formatEdgeShortLabel(brokenEdges[0], nodeById),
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
      ringId: isAccessRingGroup(causeNode.ring_id) ? causeNode.ring_id : undefined,
      affectedSwitches: allAffectedNodeIds.length,
      affectedEdgeDevices: totalDevices,
      impactScore: 1000 + allAffectedNodeIds.length * 25 + totalDevices,
    });
  }

  for (const ringId of openRingIds) {
    // Se o anel abriu apenas porque um switch inteiro caiu, não duplica se já houver incidente crítico cobrindo todos os nós caídos;
    // mas se o anel abriu com switches ainda UP (SPOF silencioso), registra incidente dedicado com risco de 2ª falha!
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

  // Degradações em switches UP (warning: CPU alta, perda de pacote, erros L1 / Half-Duplex)
  for (const node of nodes) {
    if (downSet.has(node.node_id)) {
      continue;
    }
    const swTel = byNodeId[node.node_id];
    const nodeEdges = edges.filter((e) => e.source_id === node.node_id || e.target_id === node.node_id);
    const l1Edges = nodeEdges.filter((e) => byEdgeId[e.edge_id]?.hasL1Error && byEdgeId[e.edge_id]?.status !== 'down');
    const isSwWarn = swTel?.status === 'warning';

    if (!isSwWarn && l1Edges.length === 0) {
      continue;
    }

    const reasons: string[] = [];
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

    const devCount = deviceCountByNode[node.node_id] ?? 0;
    const label = node.label || node.hostname;
    incidents.push({
      id: `degrad:${node.node_id}`,
      severity: 'warning',
      category: 'degradation',
      title: `Degradação em ${label}: ${reasons.slice(0, 2).join(' · ')}`,
      probableCauseLabel: label,
      detail: `${node.hostname} (${node.ip || 'sem IP'}) — ${reasons.join(', ')}.`,
      focusNodeIds: [node.node_id],
      ringId: isAccessRingGroup(node.ring_id) ? node.ring_id : undefined,
      affectedSwitches: 1,
      affectedEdgeDevices: devCount,
      impactScore: 100 + devCount,
    });
  }

  incidents.sort((a, b) => b.impactScore - a.impactScore);

  return {
    probableCauseMap,
    impactedByMap,
    redundantRingIds,
    noRedundancyRingIds,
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
        isAccessRingGroup(focusedNode.ring_id) && edge.ring_id === focusedNode.ring_id;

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

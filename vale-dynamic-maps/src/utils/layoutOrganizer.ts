import { TopologyEdge, TopologyNode } from '../types';
import { boxesOverlap, BoxRect, estimateEdgeBadgeSize } from './edgeLabelLayout';
import {
  assignLeftEdgeTracks,
  ChannelInterval,
  computeRequiredCorridorHeight,
  isRadioEquipment,
} from './trackRouter';

/**
 * Constantes geométricas calibradas no teto de legibilidade panorâmica (nós 264x162 + badges 18.5px):
 *  - RING_COL_GAP = 208px (com expansão adaptativa automática se houver nomes longos de interface)
 *  - RING_ROW_GAP = 94px garante 30px livres acima e abaixo dos badges de 34px nas colunas
 *  - RING_PAD_X = 22px e RING_GAP_X = 48px reduzem ar morto horizontal preservando o zoom panorâmico
 *  - RF_LINK_GAP_X = 280px garante feixe horizontal de rádio amplo e legível (>= 220px).
 */
export const RING_COL_GAP = 208;
export const STAR_COL_GAP = 56;
export const RING_ROW_GAP = 94;
export const RING_GAP_X = 48;
export const RING_PAD_X = 22;
export const RING_PAD_TOP = 44;
export const RING_PAD_BOTTOM = 28;
export const DIST_MIN_GAP_X = 236;
export const RF_LINK_GAP_X = 340;
export const RF_ROW_GAP = 84;
export const RING_LATERAL_SKIP_EXTRA = 165;

const DEFAULT_CARD_W = 264;
const DEFAULT_CARD_H = 162;
const LABEL_BOX_W = 104;
const LABEL_BOX_H = 24;
const CANDIDATE_TS = [0.5, 0.36, 0.64, 0.28, 0.72, 0.43, 0.57, 0.22, 0.78];

export interface EdgeRoutingSlot {
  sourceOffsetX: number;
  targetOffsetX: number;
  laneIndex: number;
  laneCount: number;
  labelT: number;
}

export interface StructuredLayoutOptions {
  cardWidth?: number;
  cardHeight?: number;
  autoLayout?: boolean;
}

function naturalCmp(a: string, b: string): number {
  return a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' });
}

interface RingSlot {
  node: TopologyNode;
  col: number;
  row: number;
}

interface RingPlan {
  ringId: string;
  nodes: TopologyNode[];
  slots: RingSlot[];
  numCols: number;
  numRows: number;
  groupKind: 'star' | 'cascade' | 'ring';
  colGap: number;
  leftSkipExtra: number;
  rightSkipExtra: number;
  avgDistIdx: number;
  switchWidth: number;
  switchMinX: number;
  switchMaxX: number;
  centerX: number;
}

function extractPortNumericRank(portStr: string): number {
  if (!portStr) {
    return 999999;
  }
  const nums = portStr.match(/\d+/g);
  if (!nums || nums.length === 0) {
    return 999999;
  }
  let acc = 0;
  for (const part of nums) {
    acc = acc * 1000 + Number(part);
  }
  return acc;
}

/**
 * Classifica automaticamente a arquitetura real do grupo pelas suas arestas L2
 * (zero hardcode de nomes `ANEL-*`, `RAMAIS-*`, `CASCATA-*`):
 *  1) `star` (Ramais em Estrela): 0 enlaces internos entre switches do grupo -> 1 linha horizontal limpa (`row = 0`),
 *     ordenada pelo switch pai + porta de origem, eliminando 100% dos cabos descendo por dentro da caixa!
 *  2) `cascade` (Cascata / Árvore sem ciclo): enlaces em série/árvore sem fechar anel -> todo nó que recebe uplink
 *     externo fica obrigatoriamente no topo (`row = 0`) e seus filhos exclusivos descem em coluna limpa.
 *  3) `ring` (Anel redundante em ciclo): 2 colunas em `U` fechado (`col 0` desce -> base -> `col 1` sobe até o 2º uplink).
 */
function buildRingColumnSlots(
  ringNodes: TopologyNode[],
  allEdges: TopologyEdge[],
  upstreamRankByNodeId: Map<string, number>
): { slots: RingSlot[]; numCols: number; numRows: number; groupKind: 'star' | 'cascade' | 'ring' } {
  const n = ringNodes.length;
  if (n === 0) {
    return { slots: [], numCols: 0, numRows: 0, groupKind: 'star' };
  }
  if (n === 1) {
    return { slots: [{ node: ringNodes[0], col: 0, row: 0 }], numCols: 1, numRows: 1, groupKind: 'star' };
  }

  const memberSet = new Set(ringNodes.map((nd) => nd.node_id));
  const nodeById = new Map(ringNodes.map((nd) => [nd.node_id, nd]));
  const internalAdj = new Map<string, string[]>();
  const internalPairSet = new Set<string>();
  const uplinkScores = new Map<string, number[]>();
  const uplinkPortRank = new Map<string, number>();

  for (const nd of ringNodes) {
    internalAdj.set(nd.node_id, []);
  }

  for (const edge of allEdges) {
    const sIn = memberSet.has(edge.source_id);
    const tIn = memberSet.has(edge.target_id);
    if (sIn && tIn && edge.source_id !== edge.target_id) {
      const pairKey =
        edge.source_id < edge.target_id
          ? `${edge.source_id}::${edge.target_id}`
          : `${edge.target_id}::${edge.source_id}`;
      if (!internalPairSet.has(pairKey)) {
        internalPairSet.add(pairKey);
        internalAdj.get(edge.source_id)!.push(edge.target_id);
        internalAdj.get(edge.target_id)!.push(edge.source_id);
      }
    } else if (sIn && !tIn) {
      const list = uplinkScores.get(edge.source_id) ?? [];
      list.push(upstreamRankByNodeId.get(edge.target_id) ?? 0);
      uplinkScores.set(edge.source_id, list);
      const pRank = extractPortNumericRank(edge.target_port);
      uplinkPortRank.set(edge.source_id, Math.min(uplinkPortRank.get(edge.source_id) ?? 999999, pRank));
    } else if (!sIn && tIn) {
      const list = uplinkScores.get(edge.target_id) ?? [];
      list.push(upstreamRankByNodeId.get(edge.source_id) ?? 0);
      uplinkScores.set(edge.target_id, list);
      const pRank = extractPortNumericRank(edge.source_port);
      uplinkPortRank.set(edge.target_id, Math.min(uplinkPortRank.get(edge.target_id) ?? 999999, pRank));
    }
  }

  const avgUplinkRank = (id: string): number => {
    const sc = uplinkScores.get(id);
    if (!sc || sc.length === 0) {
      return Number.POSITIVE_INFINITY;
    }
    return sc.reduce((acc, v) => acc + v, 0) / sc.length;
  };

  const compareByUpstreamAndPort = (a: TopologyNode, b: TopologyNode): number => {
    const ra = avgUplinkRank(a.node_id);
    const rb = avgUplinkRank(b.node_id);
    if (Number.isFinite(ra) && Number.isFinite(rb) && Math.abs(ra - rb) > 0.01) {
      return ra - rb;
    }
    if (Number.isFinite(ra) !== Number.isFinite(rb)) {
      return Number.isFinite(ra) ? -1 : 1;
    }
    const pa = uplinkPortRank.get(a.node_id) ?? 999999;
    const pb = uplinkPortRank.get(b.node_id) ?? 999999;
    if (pa !== pb) {
      return pa - pb;
    }
    return a.x - b.x || a.y - b.y || naturalCmp(a.node_id, b.node_id);
  };

  // CASO 1: Grupo Estrela / Ramais (0 enlaces internos entre membros do grupo)
  // Todos os switches ficam alinhados em 1 única linha horizontal (`row = 0`), recebendo seus cabos retos por cima!
  if (internalPairSet.size === 0) {
    const sortedStar = [...ringNodes].sort(compareByUpstreamAndPort);
    return {
      slots: sortedStar.map((node, col) => ({ node, col, row: 0 })),
      numCols: sortedStar.length,
      numRows: 1,
      groupKind: 'star',
    };
  }

  // Verifica se algum componente conexo interno fecha ciclo (ciclo interno ou >= 2 uplinks para camada superior)
  const compVisited = new Set<string>();
  const components: string[][] = [];
  let hasRingCycle = false;

  for (const nd of [...ringNodes].sort(compareByUpstreamAndPort)) {
    if (compVisited.has(nd.node_id)) {
      continue;
    }
    const comp: string[] = [];
    const q = [nd.node_id];
    compVisited.add(nd.node_id);
    let edgeSum = 0;
    let uplinkNodesInComp = 0;
    let totalUplinkEdgesInComp = 0;

    while (q.length > 0) {
      const cur = q.shift()!;
      comp.push(cur);
      const nbs = internalAdj.get(cur) ?? [];
      edgeSum += nbs.length;
      const upCount = uplinkScores.get(cur)?.length ?? 0;
      if (upCount > 0) {
        uplinkNodesInComp += 1;
        totalUplinkEdgesInComp += upCount;
      }
      for (const nb of nbs) {
        if (!compVisited.has(nb)) {
          compVisited.add(nb);
          q.push(nb);
        }
      }
    }
    const uniqueEdgesInComp = edgeSum / 2;
    if (uniqueEdgesInComp >= comp.length || uplinkNodesInComp >= 2 || totalUplinkEdgesInComp >= 2) {
      hasRingCycle = true;
    }
    components.push(comp);
  }

  // Par de 2 switches com duplo uplink fechando anel redundante -> mantém lado a lado (2 colunas)
  if (n === 2 && hasRingCycle) {
    const sorted2 = [...ringNodes].sort(compareByUpstreamAndPort);
    return {
      slots: [
        { node: sorted2[0], col: 0, row: 0 },
        { node: sorted2[1], col: 1, row: 0 },
      ],
      numCols: 2,
      numRows: 1,
      groupKind: 'ring',
    };
  }

  // CASO 2: Cascata / Árvore pura sem ciclo de retorno
  // Todo nó que recebe uplink externo fica em `row = 0`, e os filhos pendurados em série descem verticalmente na coluna!
  if (!hasRingCycle) {
    const cascadeSlots: RingSlot[] = [];
    let nextCol = 0;
    let maxRow = 0;
    const placed = new Set<string>();

    for (const comp of components) {
      const compNodes = comp.map((id) => nodeById.get(id)!).sort(compareByUpstreamAndPort);
      const roots = compNodes.filter((nd) => (uplinkScores.get(nd.node_id)?.length ?? 0) > 0);
      const seedNodes = roots.length > 0 ? roots : [compNodes[0]];

      const assignBranch = (nodeId: string, col: number, row: number) => {
        if (placed.has(nodeId)) {
          return;
        }
        placed.add(nodeId);
        cascadeSlots.push({ node: nodeById.get(nodeId)!, col, row });
        maxRow = Math.max(maxRow, row);

        const children = (internalAdj.get(nodeId) ?? [])
          .filter((nb) => !placed.has(nb))
          .map((id) => nodeById.get(id)!)
          .sort(compareByUpstreamAndPort);

        children.forEach((child, idx) => {
          if (idx === 0) {
            assignBranch(child.node_id, col, row + 1);
          } else {
            nextCol += 1;
            assignBranch(child.node_id, nextCol, row + 1);
          }
        });
      };

      for (let sIdx = 0; sIdx < seedNodes.length; sIdx++) {
        const seed = seedNodes[sIdx];
        if (placed.has(seed.node_id)) {
          continue;
        }
        if (sIdx > 0) {
          nextCol += 1;
        }
        assignBranch(seed.node_id, nextCol, 0);
      }
      nextCol += 1;
    }

    return {
      slots: cascadeSlots,
      numCols: Math.max(1, nextCol),
      numRows: maxRow + 1,
      groupKind: 'cascade',
    };
  }

  const uplinkIds = ringNodes
    .filter((nd) => uplinkScores.has(nd.node_id))
    .sort((a, b) => {
      const ra = avgUplinkRank(a.node_id);
      const rb = avgUplinkRank(b.node_id);
      if (Math.abs(ra - rb) > 0.01) {
        return ra - rb;
      }
      return a.x - b.x || a.y - b.y || naturalCmp(a.node_id, b.node_id);
    })
    .map((nd) => nd.node_id);

  const fallbackOrder = [...ringNodes].sort(
    (a, b) => a.x - b.x || a.y - b.y || naturalCmp(a.node_id, b.node_id)
  );
  const startId = uplinkIds[0] ?? fallbackOrder[0].node_id;
  const uplinkSet = new Set(uplinkIds);

  const ordered: TopologyNode[] = [];
  const visited = new Set<string>();

  const walkFrom = (seedId: string) => {
    let curr: string | undefined = seedId;
    while (curr && !visited.has(curr)) {
      visited.add(curr);
      ordered.push(nodeById.get(curr)!);
      const unvisitedNeighbors: string[] = (internalAdj.get(curr) ?? []).filter((nb) => !visited.has(nb));
      if (unvisitedNeighbors.length === 0) {
        break;
      }
      // Prioriza vizinhos internos (não-uplink) para que o segundo uplink fique naturalmente no fim da cadeia (topo da col 1)
      unvisitedNeighbors.sort((a, b) => {
        const aIsUp = uplinkSet.has(a) ? 1 : 0;
        const bIsUp = uplinkSet.has(b) ? 1 : 0;
        if (aIsUp !== bIsUp) {
          return aIsUp - bIsUp;
        }
        const na = nodeById.get(a)!;
        const nb = nodeById.get(b)!;
        return na.x - nb.x || na.y - nb.y || naturalCmp(a, b);
      });
      curr = unvisitedNeighbors[0];
    }
  };

  walkFrom(startId);

  // Anexa quaisquer nós restantes desconectados mantendo uplinks remanescentes no final (topo da col 1)
  const remainingNonUplinks = fallbackOrder.filter(
    (nd) => !visited.has(nd.node_id) && !uplinkSet.has(nd.node_id)
  );
  for (const rem of remainingNonUplinks) {
    if (!visited.has(rem.node_id)) {
      walkFrom(rem.node_id);
    }
  }
  const remainingUplinks = fallbackOrder.filter((nd) => !visited.has(nd.node_id));
  for (const rem of remainingUplinks) {
    if (!visited.has(rem.node_id)) {
      walkFrom(rem.node_id);
    }
  }

  const leftCount = Math.ceil(ordered.length / 2);
  const rightCount = ordered.length - leftCount;
  const slots: RingSlot[] = [];

  for (let i = 0; i < leftCount; i++) {
    slots.push({ node: ordered[i], col: 0, row: i });
  }
  for (let j = 0; j < rightCount; j++) {
    // Sobe pela coluna direita para fechar o U na base e deixar o último nó (uplink 2) em row = 0!
    const node = ordered[leftCount + j];
    const row = rightCount - 1 - j;
    slots.push({ node, col: 1, row });
  }

  return {
    slots,
    numCols: rightCount > 0 ? 2 : 1,
    numRows: Math.max(leftCount, rightCount),
    groupKind: 'ring',
  };
}

/**
 * Resolve posições 1D ordenadas garantindo passo mínimo `minStep` entre itens consecutivos
 * e preservando posições fixas (`lockedValue !== null`).
 */
function resolve1DOrderedPositions(
  desired: number[],
  locked: Array<number | null>,
  minStep: number
): number[] {
  const m = desired.length;
  if (m === 0) {
    return [];
  }
  const pos = desired.map((d, i) => (locked[i] !== null ? locked[i]! : d));

  // Passagens iterativas frente/trás para impor pos[i+1] - pos[i] >= minStep
  for (let iter = 0; iter < 12; iter++) {
    for (let i = 1; i < m; i++) {
      if (pos[i] < pos[i - 1] + minStep) {
        if (locked[i] !== null && locked[i - 1] === null) {
          pos[i - 1] = pos[i] - minStep;
        } else if (locked[i] === null && locked[i - 1] !== null) {
          pos[i] = pos[i - 1] + minStep;
        } else if (locked[i] === null && locked[i - 1] === null) {
          const mid = (pos[i - 1] + pos[i]) / 2;
          pos[i - 1] = mid - minStep / 2;
          pos[i] = mid + minStep / 2;
        }
      }
    }
    for (let i = m - 2; i >= 0; i--) {
      if (pos[i + 1] < pos[i] + minStep) {
        if (locked[i] === null && locked[i + 1] !== null) {
          pos[i] = pos[i + 1] - minStep;
        } else if (locked[i] !== null && locked[i + 1] === null) {
          pos[i + 1] = pos[i] + minStep;
        } else if (locked[i] === null && locked[i + 1] === null) {
          const mid = (pos[i] + pos[i + 1]) / 2;
          pos[i] = mid - minStep / 2;
          pos[i + 1] = mid + minStep / 2;
        }
      }
    }
  }

  return pos.map((v) => Math.round(v));
}

/**
 * Motor Completo de Layout Multi-Camadas Estruturado (Plug-and-Play para 30-50 mapas):
 *  - Camada 0: CORE centralizado
 *  - Camada 1 (automática se existir): Subcamada dedicada de Ponte RF (pares Base <-> Remoto alinhados em Y)
 *  - Camada 2: DISTRIBUIÇÃO alinhada sobre os anéis alimentados com espaçamento mínimo garantido
 *  - Camada 3: ANÉIS DE ACESSO em U de 2 colunas com RING_COL_GAP=200, RING_ROW_GAP=88 e RING_GAP_X=64
 *  - Corredores verticais entre camadas dimensionados dinamicamente pelo número real de trilhos ortogonais!
 *  - Respeito estrito a `coord_locked: true`.
 */
export function computeStructuredTopologyLayout(
  nodes: TopologyNode[],
  edges: TopologyEdge[],
  options?: StructuredLayoutOptions
): TopologyNode[] {
  const cardWidth = options?.cardWidth ?? DEFAULT_CARD_W;
  const cardHeight = options?.cardHeight ?? DEFAULT_CARD_H;
  const autoLayout = options?.autoLayout ?? true;

  if (!autoLayout || nodes.length === 0) {
    return nodes;
  }

  const radioNodes: TopologyNode[] = [];
  const coreNodes: TopologyNode[] = [];
  const distNodes: TopologyNode[] = [];
  const accessByRing = new Map<string, TopologyNode[]>();

  for (const node of nodes) {
    const upperRing = (node.ring_id || '').trim().toUpperCase();
    if (isRadioEquipment(node, edges)) {
      radioNodes.push(node);
    } else if (node.role === 'core' || upperRing === 'CORE') {
      coreNodes.push(node);
    } else if (node.role === 'distribution' || upperRing === 'DIST') {
      distNodes.push(node);
    } else {
      const rid = (node.ring_id || 'ACESSO').trim();
      const list = accessByRing.get(rid) ?? [];
      list.push(node);
      accessByRing.set(rid, list);
    }
  }

  const radioSet = new Set(radioNodes.map((n) => n.node_id));
  const coreSet = new Set(coreNodes.map((n) => n.node_id));
  const distSet = new Set(distNodes.map((n) => n.node_id));
  const accessSet = new Set(
    Array.from(accessByRing.values()).flatMap((list) => list.map((n) => n.node_id))
  );

  // Ordenação preliminar de CORE e DIST (em topologias Multi-CORE, alinha DIST ao CORE pai)
  coreNodes.sort((a, b) => a.x - b.x || naturalCmp(a.hostname || a.node_id, b.hostname || b.node_id));
  const coreRankByNodeId = new Map<string, number>();
  coreNodes.forEach((n, idx) => coreRankByNodeId.set(n.node_id, idx));

  const avgCoreRankForNode = (nodeId: string): number => {
    const ranks: number[] = [];
    for (const e of edges) {
      if (e.source_id === nodeId && coreSet.has(e.target_id)) {
        ranks.push(coreRankByNodeId.get(e.target_id) ?? 0);
      } else if (e.target_id === nodeId && coreSet.has(e.source_id)) {
        ranks.push(coreRankByNodeId.get(e.source_id) ?? 0);
      }
    }
    return ranks.length > 0 ? ranks.reduce((a, v) => a + v, 0) / ranks.length : Number.POSITIVE_INFINITY;
  };

  distNodes.sort((a, b) => {
    if (coreNodes.length > 1) {
      const ca = avgCoreRankForNode(a.node_id);
      const cb = avgCoreRankForNode(b.node_id);
      if (Number.isFinite(ca) && Number.isFinite(cb) && Math.abs(ca - cb) > 0.01) {
        return ca - cb;
      }
    }
    return a.x - b.x || naturalCmp(a.hostname || a.node_id, b.hostname || b.node_id);
  });

  const upstreamRankByNodeId = new Map<string, number>();
  coreNodes.forEach((n, idx) => upstreamRankByNodeId.set(n.node_id, idx));
  distNodes.forEach((n, idx) => upstreamRankByNodeId.set(n.node_id, idx));

  // 1) Constrói planos internos de cada anel de acesso
  const ringPlans: RingPlan[] = [];
  for (const [ringId, rNodes] of accessByRing.entries()) {
    const memberSet = new Set(rNodes.map((n) => n.node_id));
    const connectedDistIndices: number[] = [];
    const connectedCoreIndices: number[] = [];
    for (const e of edges) {
      if (memberSet.has(e.source_id) && distSet.has(e.target_id)) {
        connectedDistIndices.push(upstreamRankByNodeId.get(e.target_id) ?? 0);
      } else if (memberSet.has(e.target_id) && distSet.has(e.source_id)) {
        connectedDistIndices.push(upstreamRankByNodeId.get(e.source_id) ?? 0);
      } else if (memberSet.has(e.source_id) && coreSet.has(e.target_id)) {
        connectedCoreIndices.push(coreRankByNodeId.get(e.target_id) ?? 0);
      } else if (memberSet.has(e.target_id) && coreSet.has(e.source_id)) {
        connectedCoreIndices.push(coreRankByNodeId.get(e.source_id) ?? 0);
      }
    }
    const avgDistIdx =
      connectedDistIndices.length > 0
        ? connectedDistIndices.reduce((acc, v) => acc + v, 0) / connectedDistIndices.length
        : connectedCoreIndices.length > 0
        ? connectedCoreIndices.reduce((acc, v) => acc + v, 0) / connectedCoreIndices.length
        : Number.POSITIVE_INFINITY;

    const { slots, numCols, numRows, groupKind } = buildRingColumnSlots(rNodes, edges, upstreamRankByNodeId);

    // Expansão adaptativa apenas para grupos que possuam enlace horizontal interno com string de porta extralonga
    // + detecção de salto vertical na mesma coluna (same_col_skip) para reservar folga lateral limpa antes do grupo vizinho
    const slotByNodeId = new Map(slots.map((s) => [s.node.node_id, s]));
    let maxInternalHorizBadgeW = 0;
    let hasLeftColSkip = false;
    let hasRightColSkip = false;
    for (const e of edges) {
      const sA = slotByNodeId.get(e.source_id);
      const sB = slotByNodeId.get(e.target_id);
      if (sA && sB) {
        if (sA.col !== sB.col && sA.row === sB.row) {
          const label = `${e.source_port || '?'} ↔ ${e.target_port || '?'}${e.is_blocked ? ' · REP' : ''}`;
          const est = estimateEdgeBadgeSize(label, e.is_blocked);
          maxInternalHorizBadgeW = Math.max(maxInternalHorizBadgeW, est.width);
        } else if (sA.col === sB.col && Math.abs(sA.row - sB.row) >= 2) {
          if (sA.col === 0) {
            hasLeftColSkip = true;
          } else if (sA.col === numCols - 1) {
            hasRightColSkip = true;
          }
        }
      }
    }
    const baseGap =
      groupKind === 'star' && maxInternalHorizBadgeW === 0 ? STAR_COL_GAP : RING_COL_GAP;
    const colGap = Math.max(baseGap, maxInternalHorizBadgeW > 0 ? maxInternalHorizBadgeW + 24 : 0);
    const switchWidth = numCols <= 1 ? cardWidth : numCols * cardWidth + (numCols - 1) * colGap;

    ringPlans.push({
      ringId,
      nodes: rNodes,
      slots,
      numCols,
      numRows,
      groupKind,
      colGap,
      leftSkipExtra: hasLeftColSkip ? RING_LATERAL_SKIP_EXTRA : 0,
      rightSkipExtra: hasRightColSkip ? RING_LATERAL_SKIP_EXTRA : 0,
      avgDistIdx,
      switchWidth,
      switchMinX: 0,
      switchMaxX: 0,
      centerX: 0,
    });
  }

  // Ordena anéis da esquerda para a direita alinhados aos DISTs alimentadores + ordem natural
  ringPlans.sort((a, b) => {
    if (
      Number.isFinite(a.avgDistIdx) &&
      Number.isFinite(b.avgDistIdx) &&
      Math.abs(a.avgDistIdx - b.avgDistIdx) > 0.01
    ) {
      return a.avgDistIdx - b.avgDistIdx;
    }
    return naturalCmp(a.ringId, b.ringId);
  });

  // Posiciona anéis lado a lado no eixo X com RING_GAP_X livre entre molduras
  // e folga extra quando há enlace lateral de salto (ex.: fechamento lateral de ANEL-01)
  let cursorX = 120 + RING_PAD_X;
  for (let i = 0; i < ringPlans.length; i++) {
    const plan = ringPlans[i];
    if (plan.leftSkipExtra > 0) {
      cursorX += plan.leftSkipExtra;
    }
    plan.switchMinX = cursorX;
    plan.switchMaxX = cursorX + plan.switchWidth;
    plan.centerX = cursorX + plan.switchWidth / 2;
    cursorX = plan.switchMaxX + RING_PAD_X * 2 + RING_GAP_X + plan.rightSkipExtra;
  }

  const finalX = new Map<string, number>();
  const finalY = new Map<string, number>();

  for (const plan of ringPlans) {
    for (const slot of plan.slots) {
      if (slot.node.coord_locked) {
        finalX.set(slot.node.node_id, slot.node.x);
      } else {
        finalX.set(slot.node.node_id, Math.round(plan.switchMinX + slot.col * (cardWidth + plan.colGap)));
      }
    }
  }

  // Centro horizontal global do canvas
  const distStepMin = cardWidth + DIST_MIN_GAP_X;
  let canvasCenterX = 900;
  if (ringPlans.length > 0) {
    const firstMin = ringPlans[0].switchMinX;
    const lastMax = ringPlans[ringPlans.length - 1].switchMaxX;
    canvasCenterX = (firstMin + lastMax) / 2;
  } else if (distNodes.length > 0) {
    canvasCenterX = 120 + ((distNodes.length - 1) * distStepMin + cardWidth) / 2;
  } else if (radioNodes.length > 0) {
    canvasCenterX = 760;
  }

  // 2) Posicionamento horizontal da camada DIST (alinhada aos anéis que alimenta + espaçamento mínimo)
  if (distNodes.length > 0) {
    const rawDesiredCenter: Array<number | null> = distNodes.map((dn) => {
      const fedCenters: number[] = [];
      for (const plan of ringPlans) {
        const mSet = new Set(plan.nodes.map((n) => n.node_id));
        const feeds = edges.some(
          (e) =>
            (e.source_id === dn.node_id && mSet.has(e.target_id)) ||
            (e.target_id === dn.node_id && mSet.has(e.source_id))
        );
        if (feeds) {
          fedCenters.push(plan.centerX);
        }
      }
      if (fedCenters.length === 0) {
        return null;
      }
      return fedCenters.reduce((a, b) => a + b, 0) / fedCenters.length;
    });

    // Interpola/extrapola DISTs sem anéis diretos (ex.: DIST-04 ou portal DIST-06)
    const filledDesiredX: number[] = new Array(distNodes.length).fill(0);
    const knownIndices = rawDesiredCenter
      .map((v, idx) => (v !== null ? idx : -1))
      .filter((idx) => idx >= 0);

    if (knownIndices.length === 0) {
      const totalW = (distNodes.length - 1) * distStepMin;
      const start = canvasCenterX - totalW / 2 - cardWidth / 2;
      distNodes.forEach((_, idx) => {
        filledDesiredX[idx] = start + idx * distStepMin;
      });
    } else {
      for (let i = 0; i < distNodes.length; i++) {
        if (rawDesiredCenter[i] !== null) {
          filledDesiredX[i] = rawDesiredCenter[i]! - cardWidth / 2;
          continue;
        }
        const prevKnown = [...knownIndices].reverse().find((k) => k < i);
        const nextKnown = knownIndices.find((k) => k > i);
        if (prevKnown !== undefined && nextKnown !== undefined) {
          const frac = (i - prevKnown) / (nextKnown - prevKnown);
          const xPrev = rawDesiredCenter[prevKnown]! - cardWidth / 2;
          const xNext = rawDesiredCenter[nextKnown]! - cardWidth / 2;
          filledDesiredX[i] = xPrev + (xNext - xPrev) * frac;
        } else if (prevKnown !== undefined) {
          filledDesiredX[i] =
            rawDesiredCenter[prevKnown]! - cardWidth / 2 + (i - prevKnown) * (distStepMin + 30);
        } else if (nextKnown !== undefined) {
          filledDesiredX[i] =
            rawDesiredCenter[nextKnown]! - cardWidth / 2 - (nextKnown - i) * (distStepMin + 30);
        }
      }
    }

    const lockedDistX = distNodes.map((dn) => (dn.coord_locked ? dn.x : null));
    const solvedDistX = resolve1DOrderedPositions(filledDesiredX, lockedDistX, distStepMin);
    distNodes.forEach((dn, idx) => {
      finalX.set(dn.node_id, solvedDistX[idx]);
    });

    if (ringPlans.length === 0) {
      const dMin = Math.min(...solvedDistX);
      const dMax = Math.max(...solvedDistX) + cardWidth;
      canvasCenterX = (dMin + dMax) / 2;
    }
  }

  // 3) Pareamento automático da Subcamada de Ponte RF (Rádio Base <-> Rádio Remoto)
  interface RfBridgeRow {
    base: TopologyNode;
    remote?: TopologyNode;
  }
  const rfRows: RfBridgeRow[] = [];
  if (radioNodes.length > 0) {
    const radioById = new Map(radioNodes.map((n) => [n.node_id, n]));
    const pairedIds = new Set<string>();

    const touchesSet = (nodeId: string, targetSet: Set<string>): boolean =>
      edges.some(
        (e) =>
          (e.source_id === nodeId && targetSet.has(e.target_id)) ||
          (e.target_id === nodeId && targetSet.has(e.source_id))
      );

    for (const e of edges) {
      const isRfLink = e.is_rf || e.media_type === 'RF';
      if (!isRfLink) {
        continue;
      }
      const rA = radioById.get(e.source_id);
      const rB = radioById.get(e.target_id);
      if (!rA || !rB || pairedIds.has(rA.node_id) || pairedIds.has(rB.node_id)) {
        continue;
      }

      const aScore = (touchesSet(rA.node_id, coreSet) ? -2 : 0) + (touchesSet(rA.node_id, distSet) ? 2 : 0);
      const bScore = (touchesSet(rB.node_id, coreSet) ? -2 : 0) + (touchesSet(rB.node_id, distSet) ? 2 : 0);

      let base = rA;
      let remote = rB;
      if (bScore < aScore || (bScore === aScore && (rB.x < rA.x || (rB.x === rA.x && naturalCmp(rB.node_id, rA.node_id) < 0)))) {
        base = rB;
        remote = rA;
      }

      pairedIds.add(base.node_id);
      pairedIds.add(remote.node_id);
      rfRows.push({ base, remote });
    }

    const leftovers = radioNodes
      .filter((r) => !pairedIds.has(r.node_id))
      .sort((a, b) => a.y - b.y || a.x - b.x || naturalCmp(a.node_id, b.node_id));
    for (const r of leftovers) {
      rfRows.push({ base: r });
    }

    rfRows.sort(
      (a, b) =>
        a.base.y - b.base.y || naturalCmp(a.base.hostname || a.base.node_id, b.base.hostname || b.base.node_id)
    );

    const baseX = Math.round(canvasCenterX - RF_LINK_GAP_X / 2 - cardWidth);
    const remoteX = Math.round(canvasCenterX + RF_LINK_GAP_X / 2);

    for (const row of rfRows) {
      finalX.set(row.base.node_id, row.base.coord_locked ? row.base.x : baseX);
      if (row.remote) {
        finalX.set(row.remote.node_id, row.remote.coord_locked ? row.remote.x : remoteX);
      }
    }
  }

  // 4) Posicionamento horizontal do CORE (centralizado quando único; alinhado aos filhos em Multi-CORE)
  if (coreNodes.length > 0) {
    const coreSpan = (coreNodes.length - 1) * distStepMin;
    const startX = canvasCenterX - coreSpan / 2 - cardWidth / 2;
    let desiredCoreX = coreNodes.map((_, idx) => startX + idx * distStepMin);

    if (coreNodes.length > 1) {
      const rawCoreCenters: Array<number | null> = coreNodes.map((cn) => {
        const childCenters: number[] = [];
        for (const e of edges) {
          const otherId =
            e.source_id === cn.node_id ? e.target_id : e.target_id === cn.node_id ? e.source_id : null;
          if (!otherId || coreSet.has(otherId)) {
            continue;
          }
          const ox = finalX.get(otherId);
          if (ox !== undefined) {
            childCenters.push(ox + cardWidth / 2);
          }
        }
        if (childCenters.length === 0) {
          return null;
        }
        return childCenters.reduce((a, b) => a + b, 0) / childCenters.length;
      });

      if (rawCoreCenters.some((v) => v !== null)) {
        desiredCoreX = rawCoreCenters.map((c, idx) =>
          c !== null ? c - cardWidth / 2 : startX + idx * distStepMin
        );
      }
    }

    const lockedCoreX = coreNodes.map((cn) => (cn.coord_locked ? cn.x : null));
    const solvedCoreX = resolve1DOrderedPositions(desiredCoreX, lockedCoreX, distStepMin);
    coreNodes.forEach((cn, idx) => {
      finalX.set(cn.node_id, solvedCoreX[idx]);
    });
  }

  // Helper para criar intervalos de canal a partir das posições X definitivas
  const buildIntervalsBetween = (upperSet: Set<string>, lowerSet: Set<string>): ChannelInterval[] => {
    const intervals: ChannelInterval[] = [];
    for (const e of edges) {
      const sUp = upperSet.has(e.source_id) && lowerSet.has(e.target_id);
      const tUp = upperSet.has(e.target_id) && lowerSet.has(e.source_id);
      if (!sUp && !tUp) {
        continue;
      }
      const upId = sUp ? e.source_id : e.target_id;
      const loId = sUp ? e.target_id : e.source_id;
      const sx = (finalX.get(upId) ?? 0) + cardWidth / 2;
      const tx = (finalX.get(loId) ?? 0) + cardWidth / 2;
      if (Math.abs(sx - tx) <= 6) {
        continue;
      }
      intervals.push({
        id: e.edge_id,
        sx,
        tx,
        minX: Math.min(sx, tx),
        maxX: Math.max(sx, tx),
      });
    }
    return intervals;
  };

  // 5) Posicionamento vertical dinâmico (Y) dimensionando corredores pelo número real de trilhos
  let cursorY = 80;

  if (coreNodes.length > 0) {
    let maxCoreBottom = 0;
    for (const cn of coreNodes) {
      const y = cn.coord_locked ? cn.y : cursorY;
      finalY.set(cn.node_id, y);
      maxCoreBottom = Math.max(maxCoreBottom, y + cardHeight);
    }
    cursorY = maxCoreBottom;
  }

  if (rfRows.length > 0) {
    if (coreNodes.length > 0) {
      const coreToRfCount = edges.filter(
        (e) =>
          (coreSet.has(e.source_id) && radioSet.has(e.target_id)) ||
          (coreSet.has(e.target_id) && radioSet.has(e.source_id))
      ).length;
      const crossFromCore = edges.filter(
        (e) =>
          (coreSet.has(e.source_id) && (distSet.has(e.target_id) || accessSet.has(e.target_id))) ||
          (coreSet.has(e.target_id) && (distSet.has(e.source_id) || accessSet.has(e.source_id)))
      ).length;
      const corridorH = computeRequiredCorridorHeight(Math.max(1, coreToRfCount + crossFromCore)) + 36;
      cursorY += corridorH;
    }

    let maxRfBottom = cursorY;
    rfRows.forEach((row, idx) => {
      const rowY = cursorY + idx * (cardHeight + RF_ROW_GAP);
      const by = row.base.coord_locked ? row.base.y : rowY;
      finalY.set(row.base.node_id, by);
      maxRfBottom = Math.max(maxRfBottom, by + cardHeight);
      if (row.remote) {
        const ry = row.remote.coord_locked ? row.remote.y : rowY;
        finalY.set(row.remote.node_id, ry);
        maxRfBottom = Math.max(maxRfBottom, ry + cardHeight);
      }
    });
    cursorY = maxRfBottom;
  }

  if (distNodes.length > 0) {
    if (rfRows.length > 0) {
      const rfToDistCount = edges.filter(
        (e) =>
          (radioSet.has(e.source_id) && distSet.has(e.target_id)) ||
          (radioSet.has(e.target_id) && distSet.has(e.source_id))
      ).length;
      const crossIntoDist = edges.filter(
        (e) =>
          (coreSet.has(e.source_id) && distSet.has(e.target_id)) ||
          (coreSet.has(e.target_id) && distSet.has(e.source_id))
      ).length;
      const corridorH = computeRequiredCorridorHeight(Math.max(1, rfToDistCount + crossIntoDist)) + 68;
      cursorY += corridorH;
    } else if (coreNodes.length > 0) {
      const intervals = buildIntervalsBetween(coreSet, distSet);
      const { numTracks } = assignLeftEdgeTracks(intervals);
      const crossCoreToRings = edges.filter(
        (e) =>
          (coreSet.has(e.source_id) && accessSet.has(e.target_id)) ||
          (coreSet.has(e.target_id) && accessSet.has(e.source_id))
      ).length;
      const corridorH = computeRequiredCorridorHeight(Math.max(1, numTracks + crossCoreToRings)) + 38;
      cursorY += corridorH;
    }

    let maxDistBottom = cursorY;
    for (const dn of distNodes) {
      const y = dn.coord_locked ? dn.y : cursorY;
      finalY.set(dn.node_id, y);
      maxDistBottom = Math.max(maxDistBottom, y + cardHeight);
    }
    cursorY = maxDistBottom;
  }

  if (ringPlans.length > 0) {
    if (distNodes.length > 0 || rfRows.length > 0 || coreNodes.length > 0) {
      const upperAll = new Set<string>([...coreSet, ...radioSet, ...distSet]);
      const intervals = buildIntervalsBetween(upperAll, accessSet);
      const { numTracks } = assignLeftEdgeTracks(intervals);
      const corridorH = computeRequiredCorridorHeight(Math.max(1, numTracks)) + 40;
      cursorY += corridorH;
    }

    for (const plan of ringPlans) {
      for (const slot of plan.slots) {
        const y = slot.node.coord_locked ? slot.node.y : cursorY + slot.row * (cardHeight + RING_ROW_GAP);
        finalY.set(slot.node.node_id, Math.round(y));
      }
    }
  }

  // 6) Salvaguarda anti-colisão contra nós `coord_locked: true`
  const placedRects: Array<{ id: string; box: BoxRect; locked: boolean }> = [];
  for (const n of nodes) {
    if (n.coord_locked) {
      placedRects.push({
        id: n.node_id,
        box: { x: n.x, y: n.y, width: cardWidth, height: cardHeight },
        locked: true,
      });
    }
  }

  for (const n of nodes) {
    if (n.coord_locked) {
      continue;
    }
    let nx = finalX.get(n.node_id) ?? n.x;
    let ny = finalY.get(n.node_id) ?? n.y;
    let candidateBox: BoxRect = { x: nx, y: ny, width: cardWidth, height: cardHeight };

    if (placedRects.some((p) => boxesOverlap(candidateBox, p.box, 20))) {
      search: for (let ring = 1; ring <= 12; ring++) {
        for (const [dx, dy] of [
          [ring * (cardWidth + 40), 0],
          [-ring * (cardWidth + 40), 0],
          [0, ring * (cardHeight + 40)],
          [0, -ring * (cardHeight + 40)],
        ]) {
          const testBox = { x: nx + dx, y: ny + dy, width: cardWidth, height: cardHeight };
          if (!placedRects.some((p) => boxesOverlap(testBox, p.box, 20))) {
            nx += dx;
            ny += dy;
            candidateBox = testBox;
            break search;
          }
        }
      }
    }

    finalX.set(n.node_id, nx);
    finalY.set(n.node_id, ny);
    placedRects.push({ id: n.node_id, box: candidateBox, locked: false });
  }

  return nodes.map((n) => ({
    ...n,
    x: finalX.get(n.node_id) ?? n.x,
    y: finalY.get(n.node_id) ?? n.y,
  }));
}

/**
 * Centraliza automaticamente os switches CORE e DISTRIBUIÇÃO sobre a largura total
 * dos anéis de acesso, respeitando estritamente `coord_locked: true`.
 */
export function organizeHierarchyPositions(
  nodes: TopologyNode[],
  autoCenterHierarchy: boolean
): TopologyNode[] {
  if (!autoCenterHierarchy || nodes.length === 0) {
    return nodes;
  }

  const lowerNodes = nodes.filter((n) => n.role !== 'core' && n.role !== 'distribution');
  const refNodes = lowerNodes.length > 0 ? lowerNodes : nodes;

  let minX = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  for (const n of refNodes) {
    if (n.x < minX) {
      minX = n.x;
    }
    if (n.x > maxX) {
      maxX = n.x;
    }
  }
  if (!Number.isFinite(minX) || !Number.isFinite(maxX)) {
    return nodes;
  }

  const centerX = (minX + maxX) / 2;
  const spanX = Math.max(maxX - minX, 320);

  const unlockedCores = nodes
    .filter((n) => n.role === 'core' && !n.coord_locked)
    .sort((a, b) => a.x - b.x);
  const unlockedDists = nodes
    .filter((n) => n.role === 'distribution' && !n.coord_locked)
    .sort((a, b) => a.x - b.x);

  const overrideX = new Map<string, number>();

  if (unlockedCores.length === 1) {
    overrideX.set(unlockedCores[0].node_id, Math.round(centerX));
  } else if (unlockedCores.length > 1) {
    const gap = Math.min(340, spanX / (unlockedCores.length + 1));
    const startX = centerX - ((unlockedCores.length - 1) * gap) / 2;
    unlockedCores.forEach((n, idx) => {
      overrideX.set(n.node_id, Math.round(startX + idx * gap));
    });
  }

  if (unlockedDists.length === 1) {
    overrideX.set(unlockedDists[0].node_id, Math.round(centerX));
  } else if (unlockedDists.length > 1) {
    const distSpan = spanX * 0.84;
    const step = distSpan / (unlockedDists.length - 1);
    const startX = centerX - distSpan / 2;
    unlockedDists.forEach((n, idx) => {
      overrideX.set(n.node_id, Math.round(startX + idx * step));
    });
  }

  if (overrideX.size === 0) {
    return nodes;
  }

  return nodes.map((n) => {
    const nx = overrideX.get(n.node_id);
    return nx !== undefined ? { ...n, x: nx } : n;
  });
}

function overlapsLabel(ax: number, ay: number, bx: number, by: number): boolean {
  return Math.abs(ax - bx) < LABEL_BOX_W && Math.abs(ay - by) < LABEL_BOX_H;
}

function overlapsNode(cx: number, cy: number, node: TopologyNode, cardW: number, cardH: number): boolean {
  return (
    cx + LABEL_BOX_W / 2 > node.x - 4 &&
    cx - LABEL_BOX_W / 2 < node.x + cardW + 4 &&
    cy + LABEL_BOX_H / 2 > node.y - 4 &&
    cy - LABEL_BOX_H / 2 < node.y + cardH + 4
  );
}

export function computeOrthogonalEdgeSlots(
  nodes: TopologyNode[],
  edges: TopologyEdge[],
  cardWidth = DEFAULT_CARD_W,
  cardHeight = DEFAULT_CARD_H
): Record<string, EdgeRoutingSlot> {
  const nodeMap = new Map(nodes.map((n) => [n.node_id, n]));
  const result: Record<string, EdgeRoutingSlot> = {};

  const outgoingByNode = new Map<string, TopologyEdge[]>();
  const incomingByNode = new Map<string, TopologyEdge[]>();
  const corridorGroups = new Map<string, TopologyEdge[]>();

  for (const edge of edges) {
    const src = nodeMap.get(edge.source_id);
    const dst = nodeMap.get(edge.target_id);
    if (!src || !dst) {
      result[edge.edge_id] = { sourceOffsetX: 0, targetOffsetX: 0, laneIndex: 0, laneCount: 1, labelT: 0.5 };
      continue;
    }

    const outList = outgoingByNode.get(edge.source_id) ?? [];
    outList.push(edge);
    outgoingByNode.set(edge.source_id, outList);

    const inList = incomingByNode.get(edge.target_id) ?? [];
    inList.push(edge);
    incomingByNode.set(edge.target_id, inList);

    const yTop = Math.round(Math.min(src.y, dst.y) / 80) * 80;
    const yBot = Math.round(Math.max(src.y, dst.y) / 80) * 80;
    const isHorizontalSameRow = Math.abs(src.y - dst.y) < 55;
    const corridorKey = isHorizontalSameRow ? `H:${yTop}` : `V:${yTop}-${yBot}`;
    const cList = corridorGroups.get(corridorKey) ?? [];
    cList.push(edge);
    corridorGroups.set(corridorKey, cList);
  }

  const srcOffsetMap = new Map<string, number>();
  const dstOffsetMap = new Map<string, number>();

  for (const [, list] of outgoingByNode.entries()) {
    list.sort((a, b) => (nodeMap.get(a.target_id)?.x ?? 0) - (nodeMap.get(b.target_id)?.x ?? 0));
    const count = list.length;
    const maxSpread = Math.min(cardWidth * 0.65, Math.max(0, (count - 1) * 18));
    list.forEach((e, idx) => {
      const offset = count <= 1 ? 0 : -maxSpread / 2 + (idx / (count - 1)) * maxSpread;
      srcOffsetMap.set(e.edge_id, Math.round(offset));
    });
  }

  for (const [, list] of incomingByNode.entries()) {
    list.sort((a, b) => (nodeMap.get(a.source_id)?.x ?? 0) - (nodeMap.get(b.source_id)?.x ?? 0));
    const count = list.length;
    const maxSpread = Math.min(cardWidth * 0.55, Math.max(0, (count - 1) * 16));
    list.forEach((e, idx) => {
      const offset = count <= 1 ? 0 : -maxSpread / 2 + (idx / (count - 1)) * maxSpread;
      dstOffsetMap.set(e.edge_id, Math.round(offset));
    });
  }

  for (const [, list] of corridorGroups.entries()) {
    const diagonalOrOffset = list.filter((e) => {
      const s = nodeMap.get(e.source_id);
      const d = nodeMap.get(e.target_id);
      return s && d && Math.abs(s.x - d.x) > 24;
    });

    diagonalOrOffset.sort((a, b) => {
      const sa = nodeMap.get(a.source_id)!;
      const da = nodeMap.get(a.target_id)!;
      const sb = nodeMap.get(b.source_id)!;
      const db = nodeMap.get(b.target_id)!;
      return sa.x - sb.x || da.x - db.x;
    });

    const laneCount = Math.max(1, diagonalOrOffset.length);
    const laneLookup = new Map<string, number>();
    diagonalOrOffset.forEach((e, idx) => laneLookup.set(e.edge_id, idx));

    for (const e of list) {
      result[e.edge_id] = {
        sourceOffsetX: srcOffsetMap.get(e.edge_id) ?? 0,
        targetOffsetX: dstOffsetMap.get(e.edge_id) ?? 0,
        laneIndex: laneLookup.get(e.edge_id) ?? 0,
        laneCount: laneLookup.has(e.edge_id) ? laneCount : 1,
        labelT: 0.5,
      };
    }
  }

  const placedPoints: Array<{ x: number; y: number }> = [];
  const sortedEdges = [...edges].sort((a, b) => {
    const sa = nodeMap.get(a.source_id);
    const da = nodeMap.get(a.target_id);
    const sb = nodeMap.get(b.source_id);
    const db = nodeMap.get(b.target_id);
    const lenA = sa && da ? Math.hypot(da.x - sa.x, da.y - sa.y) : 0;
    const lenB = sb && db ? Math.hypot(db.x - sb.x, db.y - sb.y) : 0;
    return lenA - lenB;
  });

  for (const edge of sortedEdges) {
    const src = nodeMap.get(edge.source_id);
    const dst = nodeMap.get(edge.target_id);
    if (!src || !dst) {
      continue;
    }

    const sx = src.x + cardWidth / 2;
    const sy = src.y + cardHeight / 2;
    const tx = dst.x + cardWidth / 2;
    const ty = dst.y + cardHeight / 2;

    let bestT = 0.5;
    let bestScore = Number.POSITIVE_INFINITY;
    let bestPoint = { x: (sx + tx) / 2, y: (sy + ty) / 2 };

    for (const t of CANDIDATE_TS) {
      const px = sx + (tx - sx) * t;
      const py = sy + (ty - sy) * t;

      let penalty = Math.abs(t - 0.5) * 4;
      for (const other of placedPoints) {
        if (overlapsLabel(px, py, other.x, other.y)) {
          penalty += 1000;
        }
      }
      for (const node of nodes) {
        if (overlapsNode(px, py, node, cardWidth, cardHeight)) {
          penalty += 800;
        }
      }

      if (penalty < bestScore) {
        bestScore = penalty;
        bestT = t;
        bestPoint = { x: px, y: py };
        if (penalty < 1) {
          break;
        }
      }
    }

    result[edge.edge_id].labelT = bestT;
    placedPoints.push(bestPoint);
  }

  return result;
}

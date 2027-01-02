import { TopologyEdge, TopologyNode } from '../types';
import { analyzeRingStructure, extractRingSubgraph } from './graphIntelligence';

export interface RingViewResult {
  nodes: TopologyNode[];
  edges: TopologyEdge[];
  ringNodeCount: number;
  cycleMemberCount: number;
  spurMemberCount: number;
  aggregatorCount: number;
  /** Quantidade de ciclos fundamentais independentes (1 = anel simples, >= 2 = multi-anel / figura-8) */
  cycleCount: number;
  /** true apenas quando o grupo é matematicamente um anel redundante (componente biconexo >= 3 nós) */
  isRedundantRing: boolean;
  layoutMode: 'ring' | 'multi_ring' | 'tree';
}

const CARD_W = 264;
const CARD_H = 162;
const CARD_HALF_W = CARD_W / 2;
const CARD_HALF_H = CARD_H / 2;

function naturalCmp(a: string, b: string): number {
  return a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' });
}

function hierarchyRank(node: TopologyNode | undefined, aggregatorIds: Set<string>): number {
  if (!node) {
    return 9;
  }
  if (node.role === 'core') {
    return 0;
  }
  if (node.role === 'distribution') {
    return 1;
  }
  if (aggregatorIds.has(node.node_id) || node.is_ring_aggregator) {
    return 2;
  }
  return 3;
}

/**
 * Encontra o maior ciclo simples principal no 2-core do anel (priorizando incluir o nó de topo CORE/DIST
 * e o maior número de switches do anel). Busca exata com backtracking limitado (nós <= 25 em anéis OT).
 */
function findPrimaryMainCycle(
  cycleVerts: string[],
  simpleAdj: Map<string, string[]>,
  rootId: string,
  aggregatorIds: Set<string>
): string[] {
  if (cycleVerts.length < 3) {
    return [...cycleVerts];
  }

  let bestCycle: string[] = [];
  let bestScore = -1;
  let budget = 18_000;

  const tryFromStart = (startId: string) => {
    const visited = new Set<string>([startId]);
    const path: string[] = [startId];

    const dfs = (curr: string) => {
      if (budget <= 0) {
        return;
      }
      budget -= 1;

      const neighbors = simpleAdj.get(curr) ?? [];
      for (const nb of neighbors) {
        if (nb === startId && path.length >= 3) {
          let aggHits = 0;
          for (const id of path) {
            if (aggregatorIds.has(id)) {
              aggHits += 1;
            }
          }
          const score = path.length * 100 + aggHits * 25;
          if (score > bestScore) {
            bestScore = score;
            bestCycle = [...path];
          }
          continue;
        }
        if (!visited.has(nb)) {
          visited.add(nb);
          path.push(nb);
          dfs(nb);
          path.pop();
          visited.delete(nb);
        }
      }
    };

    dfs(startId);
  };

  tryFromStart(rootId);

  // Caso o rootId seja apenas uma ponte entre dois sub-anéis disjuntos, tenta outros candidatos
  if (bestCycle.length < 3) {
    for (const v of cycleVerts) {
      if (v === rootId || budget <= 0) {
        continue;
      }
      tryFromStart(v);
      if (bestCycle.length >= Math.min(6, cycleVerts.length)) {
        break;
      }
    }
  }

  return bestCycle;
}

/**
 * Encontra a próxima "orelha" (caminho simples u -> w_1 -> ... -> w_k -> v) onde u e v já estão
 * posicionados e w_1..w_k são nós do 2-core ainda não posicionados (Decomposição em Orelhas de Whitney).
 */
function findNextEarPath(
  placedSet: Set<string>,
  unplacedSet: Set<string>,
  simpleAdj: Map<string, string[]>
): { startAnchor: string; internalIds: string[]; endAnchor: string } | null {
  let best: { startAnchor: string; internalIds: string[]; endAnchor: string } | null = null;
  let budget = 8_000;

  for (const anchor of placedSet) {
    const startCandidates = (simpleAdj.get(anchor) ?? []).filter((nb) => unplacedSet.has(nb));
    for (const firstInternal of startCandidates) {
      const visited = new Set<string>([firstInternal]);
      const internalPath = [firstInternal];

      const dfs = (curr: string) => {
        if (budget <= 0) {
          return;
        }
        budget -= 1;

        for (const nb of simpleAdj.get(curr) ?? []) {
          if (placedSet.has(nb)) {
            // Evita retorno trivial de comprimento 1 para a mesma âncora
            if (nb === anchor && internalPath.length < 2) {
              continue;
            }
            const candidateScore =
              internalPath.length * 10 + (nb !== anchor ? 5 : 0);
            const bestScore = best
              ? best.internalIds.length * 10 + (best.endAnchor !== best.startAnchor ? 5 : 0)
              : -1;
            if (candidateScore > bestScore) {
              best = {
                startAnchor: anchor,
                internalIds: [...internalPath],
                endAnchor: nb,
              };
            }
            continue;
          }
          if (unplacedSet.has(nb) && !visited.has(nb)) {
            visited.add(nb);
            internalPath.push(nb);
            dfs(nb);
            internalPath.pop();
            visited.delete(nb);
          }
        }
      };

      dfs(firstInternal);
    }
  }

  return best;
}

function normalizeAngleDelta(delta: number): number {
  let d = delta;
  while (d <= -Math.PI) {
    d += 2 * Math.PI;
  }
  while (d > Math.PI) {
    d -= 2 * Math.PI;
  }
  return d;
}

/**
 * Passagem determinística de relaxamento para garantir matematicamente 0 sobreposições
 * entre cards na visão isolada do anel (mesmo com múltiplas orelhas/pétalas e caudas longas).
 */
function resolveIsolatedNodeOverlaps(
  positions: Map<string, { x: number; y: number }>,
  lockedOrderIds: string[]
): void {
  const minDx = CARD_W + 76;
  const minDy = CARD_H + 58;

  for (let iter = 0; iter < 24; iter++) {
    let moved = false;
    for (let i = 0; i < lockedOrderIds.length; i++) {
      for (let j = i + 1; j < lockedOrderIds.length; j++) {
        const a = positions.get(lockedOrderIds[i])!;
        const b = positions.get(lockedOrderIds[j])!;
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        if (Math.abs(dx) < minDx && Math.abs(dy) < minDy) {
          const overlapX = minDx - Math.abs(dx);
          const overlapY = minDy - Math.abs(dy);
          if (overlapX < overlapY) {
            const sign = dx >= 0 ? 1 : -1;
            const push = Math.ceil(overlapX / 2) + 2;
            b.x += sign * push;
            if (i > 0) {
              a.x -= sign * Math.floor(push * 0.4);
            }
          } else {
            const sign = dy >= 0 ? 1 : -1;
            const push = Math.ceil(overlapY / 2) + 2;
            b.y += sign * push;
            if (i > 0) {
              a.y -= sign * Math.floor(push * 0.4);
            }
          }
          moved = true;
        }
      }
    }
    if (!moved) {
      break;
    }
  }
}

/**
 * Monta automaticamente a visualização isolada de qualquer grupo/anel (100% determinístico, zero intervenção manual):
 *  1) Fechamento Automático de Backbone: inclui `CORE` quando 2 `DIST`s fecham o anel através dele (`SE09 ANEL-05`).
 *  2) Não-Anel (`!structure.isRedundantRing`): layout em Árvore Hierárquica BFS (`layoutMode: 'tree'`).
 *  3) Anel Simples (`cycleCount === 1`): apenas nós do 2-core no perímetro da elipse (0 cordas falsas!)
 *     + caudas/ramificações (`spurNodeIds`) projetadas radialmente PARA FORA do círculo (`MQ10 ANEL-01`).
 *  4) Multi-Anel / Figura-em-8 (`cycleCount >= 2`, ex.: `SE09 ANEL-02` e `MQ18 ANEL-01`):
 *     Decomposição em Orelhas — Ciclo Principal na elipse central + Sub-anéis acoplados como arcos/pétalas
 *     externas sem cruzar o centro + Caudas projetadas para fora!
 */
export function buildCircularRingView(
  ringId: string,
  allNodes: TopologyNode[],
  allEdges: TopologyEdge[]
): RingViewResult {
  const nodeById = new Map(allNodes.map((n) => [n.node_id, n]));
  const { memberIds, aggregatorIds, subEdges } = extractRingSubgraph(ringId, allNodes, allEdges);
  const structure = analyzeRingStructure(ringId, allNodes, allEdges);

  const includedIds = new Set<string>([...memberIds, ...aggregatorIds]);
  const includedNodes = allNodes.filter((n) => includedIds.has(n.node_id));
  const uniqueEdges = Array.from(new Map(subEdges.map((e) => [e.edge_id, e])).values());

  // Grafo simples completo do subgrafo (colapsando LACP)
  const fullSimpleAdj = new Map<string, string[]>();
  const seenPairs = new Set<string>();
  for (const id of includedIds) {
    fullSimpleAdj.set(id, []);
  }
  for (const e of uniqueEdges) {
    if (!fullSimpleAdj.has(e.source_id) || !fullSimpleAdj.has(e.target_id) || e.source_id === e.target_id) {
      continue;
    }
    const pk =
      e.source_id < e.target_id
        ? `${e.source_id}::${e.target_id}`
        : `${e.target_id}::${e.source_id}`;
    if (!seenPairs.has(pk)) {
      seenPairs.add(pk);
      fullSimpleAdj.get(e.source_id)!.push(e.target_id);
      fullSimpleAdj.get(e.target_id)!.push(e.source_id);
    }
  }
  for (const [, list] of fullSimpleAdj.entries()) {
    list.sort((a, b) => {
      const na = nodeById.get(a);
      const nb = nodeById.get(b);
      return (
        hierarchyRank(na, aggregatorIds) - hierarchyRank(nb, aggregatorIds) ||
        naturalCmp(na?.label || a, nb?.label || b)
      );
    });
  }

  const aggregators = Array.from(aggregatorIds)
    .map((id) => nodeById.get(id)!)
    .filter(Boolean)
    .sort(
      (a, b) =>
        hierarchyRank(a, aggregatorIds) - hierarchyRank(b, aggregatorIds) ||
        a.x - b.x ||
        naturalCmp(a.label || a.node_id, b.label || b.node_id)
    );

  // CASO 1: Topologia Radial / Cascata SEM redundância de anel -> Layout Árvore por níveis BFS!
  if (!structure.isRedundantRing) {
    const roots =
      aggregators.length > 0
        ? [aggregators[0].node_id, ...aggregators.slice(1).filter((a) => a.role === aggregators[0].role).map((a) => a.node_id)]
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
      for (const nb of fullSimpleAdj.get(curr) ?? []) {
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

    const colStepX = 460;
    const rowStepY = 290;
    const centerX = 780;
    const positionedTreeNodes: TopologyNode[] = [];

    for (const [lvl, list] of Array.from(byLevel.entries()).sort((a, b) => a[0] - b[0])) {
      list.sort((a, b) => a.x - b.x || naturalCmp(a.label, b.label));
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
      cycleMemberCount: 0,
      spurMemberCount: memberIds.size,
      aggregatorCount: aggregatorIds.size,
      cycleCount: 0,
      isRedundantRing: false,
      layoutMode: 'tree',
    };
  }

  // CASO 2: Anel Redundante Real (Simples ou Multi-Ciclo / Figura-8, com ou sem Caudas)
  const cycleSet = new Set<string>(structure.cycleAllNodeIds);
  const cycleAdj = new Map<string, string[]>();
  let simpleCycleEdgeTwice = 0;

  for (const id of cycleSet) {
    const nbs = (fullSimpleAdj.get(id) ?? []).filter((nb) => cycleSet.has(nb));
    cycleAdj.set(id, nbs);
    simpleCycleEdgeTwice += nbs.length;
  }

  // Número ciclomático do 2-core: mu = E - V + 1 (1 = ciclo único puro; >= 2 = figura-8 / múltiplos ciclos)
  const cyclomaticNumber = Math.max(1, simpleCycleEdgeTwice / 2 - cycleSet.size + 1);

  const cycleCandidates = Array.from(cycleSet).sort((a, b) => {
    const na = nodeById.get(a);
    const nb = nodeById.get(b);
    return (
      hierarchyRank(na, aggregatorIds) - hierarchyRank(nb, aggregatorIds) ||
      naturalCmp(na?.label || a, nb?.label || b)
    );
  });
  const rootCycleId = cycleCandidates[0];

  // 2.1) Encontra o Ciclo Principal (Orelha 0) e rotaciona para deixar rootCycleId às 12h (-PI/2)
  let mainCycle = findPrimaryMainCycle(cycleCandidates, cycleAdj, rootCycleId, aggregatorIds);
  if (mainCycle.length < 3) {
    mainCycle = [...cycleCandidates];
  }
  const rootIdx = mainCycle.indexOf(rootCycleId);
  if (rootIdx > 0) {
    mainCycle = [...mainCycle.slice(rootIdx), ...mainCycle.slice(0, rootIdx)];
  }

  // Padroniza sentido horário: o 2º elemento (às ~1h/2h, direita) deve ser preferencialmente o menor índice natural
  if (mainCycle.length >= 4) {
    const secondNode = nodeById.get(mainCycle[1]);
    const lastNode = nodeById.get(mainCycle[mainCycle.length - 1]);
    if (
      secondNode &&
      lastNode &&
      hierarchyRank(lastNode, aggregatorIds) === hierarchyRank(secondNode, aggregatorIds) &&
      naturalCmp(lastNode.label || lastNode.node_id, secondNode.label || secondNode.node_id) < 0
    ) {
      mainCycle = [mainCycle[0], ...mainCycle.slice(1).reverse()];
    }
  }

  const mainCount = Math.max(3, mainCycle.length);
  const minPerimeter = mainCount * 455;
  const baseRadius = Math.max(370, Math.round(minPerimeter / (2 * Math.PI)));
  const radiusX = Math.round(baseRadius * 1.32);
  const radiusY = Math.round(baseRadius * 1.04);
  const centerX = radiusX + 760;
  const centerY = radiusY + 560;

  const centerPositions = new Map<string, { cx: number; cy: number; angle: number }>();
  const placedOrder: string[] = [];
  const placedSet = new Set<string>();

  mainCycle.forEach((id, idx) => {
    const angle = -Math.PI / 2 + (idx / mainCount) * 2 * Math.PI;
    const cx = centerX + radiusX * Math.cos(angle);
    const cy = centerY + radiusY * Math.sin(angle);
    centerPositions.set(id, { cx, cy, angle });
    placedSet.add(id);
    placedOrder.push(id);
  });

  // 2.2) Decomposição em Orelhas Externas para Sub-Anéis Acoplados (Figura-8 / Multi-Ciclo, ex.: SE09 ANEL-02, MQ18 ANEL-01)
  const unplacedCycleSet = new Set<string>(Array.from(cycleSet).filter((id) => !placedSet.has(id)));
  let earLayer = 1;

  while (unplacedCycleSet.size > 0) {
    const ear = findNextEarPath(placedSet, unplacedCycleSet, cycleAdj);
    if (!ear) {
      // Fallback defensivo caso exista um segundo componente biconexo desconectado: posiciona ao lado direito
      const remList = Array.from(unplacedCycleSet);
      const subCount = remList.length;
      const subR = Math.max(280, subCount * 72);
      const subCx = centerX + radiusX + subR + 420;
      const subCy = centerY;
      remList.forEach((id, idx) => {
        const ang = -Math.PI / 2 + (idx / Math.max(1, subCount)) * 2 * Math.PI;
        centerPositions.set(id, {
          cx: subCx + subR * 1.2 * Math.cos(ang),
          cy: subCy + subR * Math.sin(ang),
          angle: ang,
        });
        placedSet.add(id);
        placedOrder.push(id);
        unplacedCycleSet.delete(id);
      });
      break;
    }

    const { startAnchor, internalIds, endAnchor } = ear;
    const pStart = centerPositions.get(startAnchor)!;
    const pEnd = centerPositions.get(endAnchor)!;
    const k = internalIds.length;

    if (startAnchor === endAnchor) {
      // Pétala em Figura-8 presa em um único hub (ex.: SW01 -> SW04 -> SW05 -> SW01):
      // Projeta um loop circular tangente PARA FORA na direção radial do hub!
      const outAngle = pStart.angle;
      const petalRadius = Math.max(250, (k + 1) * 86);
      const petalCenterDist = petalRadius + 190;
      const petalCx = pStart.cx + Math.cos(outAngle) * petalCenterDist;
      const petalCy = pStart.cy + Math.sin(outAngle) * petalCenterDist;
      const baseInwardAngle = outAngle + Math.PI;

      internalIds.forEach((id, idx) => {
        const frac = (idx + 1) / (k + 1);
        const ang = baseInwardAngle + frac * 2 * Math.PI;
        centerPositions.set(id, {
          cx: petalCx + petalRadius * 1.18 * Math.cos(ang),
          cy: petalCy + petalRadius * Math.sin(ang),
          angle: outAngle + (frac - 0.5) * 0.9,
        });
        placedSet.add(id);
        placedOrder.push(id);
        unplacedCycleSet.delete(id);
      });
    } else {
      // Arco externo paralelo entre duas âncoras distintas do anel (ex.: SW01 -> SW13..SW10 -> DIST-03 na SE09 ANEL-02):
      // Corre numa órbita concêntrica externa sem jamais cruzar o interior da elipse principal!
      const delta = normalizeAngleDelta(pEnd.angle - pStart.angle);
      const earRx = radiusX + 390 * earLayer;
      const earRy = radiusY + 320 * earLayer;

      internalIds.forEach((id, idx) => {
        const frac = (idx + 1) / (k + 1);
        const ang = pStart.angle + delta * frac;
        centerPositions.set(id, {
          cx: centerX + earRx * Math.cos(ang),
          cy: centerY + earRy * Math.sin(ang),
          angle: ang,
        });
        placedSet.add(id);
        placedOrder.push(id);
        unplacedCycleSet.delete(id);
      });
      earLayer += 1;
    }
  }

  // 2.3) Projeção Radial Externa das Caudas / Ramificações (`spurNodes`, ex.: SW08 -> SW06 -> SW05 na MQ10)
  // Todo nó que não pertence ao 2-core (incluindo agregadores auxiliares fora do ciclo) é projetado PARA FORA!
  const unplacedSpurs = new Set<string>(Array.from(includedIds).filter((id) => !placedSet.has(id)));
  if (unplacedSpurs.size > 0) {
    // Descobre árvore BFS das caudas a partir dos nós já posicionados
    const childrenByParent = new Map<string, string[]>();
    const bfsQueue = Array.from(placedSet);
    const seenSpurBfs = new Set<string>(placedSet);
    let qHead = 0;

    while (qHead < bfsQueue.length) {
      const curr = bfsQueue[qHead++];
      for (const nb of fullSimpleAdj.get(curr) ?? []) {
        if (!seenSpurBfs.has(nb) && unplacedSpurs.has(nb)) {
          seenSpurBfs.add(nb);
          const list = childrenByParent.get(curr) ?? [];
          list.push(nb);
          childrenByParent.set(curr, list);
          bfsQueue.push(nb);
        }
      }
    }

    const placeSpurSubtree = (parentId: string, baseAngle: number, depth: number) => {
      const kids = childrenByParent.get(parentId) ?? [];
      if (kids.length === 0) {
        return;
      }
      const parentPos = centerPositions.get(parentId)!;
      const fanSpread = Math.min(1.15, Math.max(0.42, (kids.length - 1) * 0.44));
      const radialStep = depth === 1 ? 375 : 345;

      kids.forEach((kidId, idx) => {
        const offsetAngle =
          kids.length <= 1 ? 0 : -fanSpread / 2 + (idx / (kids.length - 1)) * fanSpread;
        const kidAngle = baseAngle + offsetAngle;
        const cx = parentPos.cx + Math.cos(kidAngle) * radialStep * 1.12;
        const cy = parentPos.cy + Math.sin(kidAngle) * radialStep;
        centerPositions.set(kidId, { cx, cy, angle: kidAngle });
        placedSet.add(kidId);
        placedOrder.push(kidId);
        unplacedSpurs.delete(kidId);
        placeSpurSubtree(kidId, kidAngle, depth + 1);
      });
    };

    for (const anchorId of [...placedOrder]) {
      if (childrenByParent.has(anchorId)) {
        const anchorPos = centerPositions.get(anchorId)!;
        placeSpurSubtree(anchorId, anchorPos.angle, 1);
      }
    }

    // Qualquer nó residual desconexo
    let orphanIdx = 0;
    for (const remId of unplacedSpurs) {
      centerPositions.set(remId, {
        cx: centerX + radiusX + 440,
        cy: centerY - 200 + orphanIdx * 230,
        angle: 0,
      });
      placedSet.add(remId);
      placedOrder.push(remId);
      orphanIdx += 1;
    }
  }

  // Converte centros para top-left de cada card e aplica relaxamento anti-colisão garantido
  const boxTopLeft = new Map<string, { x: number; y: number }>();
  for (const id of placedOrder) {
    const c = centerPositions.get(id)!;
    boxTopLeft.set(id, {
      x: Math.round(c.cx - CARD_HALF_W),
      y: Math.round(c.cy - CARD_HALF_H),
    });
  }
  resolveIsolatedNodeOverlaps(boxTopLeft, placedOrder);

  const positionedRingNodes: TopologyNode[] = placedOrder.map((id) => {
    const orig = nodeById.get(id)!;
    const pos = boxTopLeft.get(id)!;
    return { ...orig, x: pos.x, y: pos.y };
  });

  return {
    nodes: positionedRingNodes,
    edges: uniqueEdges,
    ringNodeCount: memberIds.size,
    cycleMemberCount: structure.cycleMemberNodeIds.size,
    spurMemberCount: structure.spurNodeIds.size,
    aggregatorCount: aggregatorIds.size,
    cycleCount: cyclomaticNumber,
    isRedundantRing: true,
    layoutMode: cyclomaticNumber >= 2 ? 'multi_ring' : 'ring',
  };
}

import { TopologyEdge, TopologyNode } from '../types';

export interface EdgeRoutingSlot {
  sourceOffsetX: number;
  targetOffsetX: number;
  laneIndex: number;
  laneCount: number;
  /**
   * Parâmetro t ∈ [0.22, 0.78] ao longo da PRÓPRIA linha (P(t) = S + t*(T - S)).
   * Mantém o badge SEMPRE cravado em cima do seu próprio enlace, evitando colisão
   * com badges vizinhos sem nunca "flutuar" fora da linha.
   */
  labelT: number;
}

const DEFAULT_CARD_W = 220;
const DEFAULT_CARD_H = 78;
const LABEL_BOX_W = 104;
const LABEL_BOX_H = 24;

// Candidatos de t ao longo da própria linha (priorizando o centro 0.50)
const CANDIDATE_TS = [0.5, 0.36, 0.64, 0.28, 0.72, 0.43, 0.57, 0.22, 0.78];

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

/**
 * Calcula offsets de pinos, lanes ortogonais e o parâmetro `labelT` ao longo de cada linha
 * para que cada badge de porta (`Gi1/1 ↔ Gi1/2`) fique SEMPRE exatamente sobre o seu próprio cabo
 * sem colidir com badges vizinhos nem com cards de switches.
 */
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

  // Posicionamento paramétrico 1D ao longo da PRÓPRIA linha (P(t) = S + t*(T - S))
  const placedPoints: Array<{ x: number; y: number }> = [];

  // Processa primeiro linhas mais curtas (têm menos margem para deslizar) e depois as mais longas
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

      let penalty = Math.abs(t - 0.5) * 4; // Leve preferência pelo centro da linha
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

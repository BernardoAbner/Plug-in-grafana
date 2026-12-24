import { TopologyEdge, TopologyNode } from '../types';

export interface EdgeRoutingSlot {
  sourceOffsetX: number;
  targetOffsetX: number;
  laneIndex: number;
  laneCount: number;
  /** Posição pré-calculada sem colisão (coordenadas do canvas) para o badge do enlace */
  labelX?: number;
  labelY?: number;
}

const DEFAULT_CARD_W = 248;
const DEFAULT_CARD_H = 88;
const LABEL_BOX_W = 114;
const LABEL_BOX_H = 26;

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

function overlapsRect(
  cx: number,
  cy: number,
  bw: number,
  bh: number,
  rx: number,
  ry: number,
  rw: number,
  rh: number
): boolean {
  return (
    cx + bw / 2 > rx &&
    cx - bw / 2 < rx + rw &&
    cy + bh / 2 > ry &&
    cy - bh / 2 < ry + rh
  );
}

/**
 * Calcula offsets de saída/chegada, trilhos horizontais (lanes) separados
 * e posições 2D livres de colisão para os badges de todos os enlaces.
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
      result[edge.edge_id] = { sourceOffsetX: 0, targetOffsetX: 0, laneIndex: 0, laneCount: 1 };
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
    const maxSpread = Math.min(cardWidth * 0.65, Math.max(0, (count - 1) * 20));
    list.forEach((e, idx) => {
      const offset = count <= 1 ? 0 : -maxSpread / 2 + (idx / (count - 1)) * maxSpread;
      srcOffsetMap.set(e.edge_id, Math.round(offset));
    });
  }

  for (const [, list] of incomingByNode.entries()) {
    list.sort((a, b) => (nodeMap.get(a.source_id)?.x ?? 0) - (nodeMap.get(b.source_id)?.x ?? 0));
    const count = list.length;
    const maxSpread = Math.min(cardWidth * 0.55, Math.max(0, (count - 1) * 18));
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
      };
    }
  }

  // 3) Calcula posição inicial de cada badge e executa Anti-Colisão 2D (badge vs badge e badge vs switch)
  interface PlacedLabel {
    edgeId: string;
    x: number;
    y: number;
    minX: number;
    maxX: number;
    minY: number;
    maxY: number;
  }

  const placed: PlacedLabel[] = [];

  for (const edge of edges) {
    const src = nodeMap.get(edge.source_id);
    const dst = nodeMap.get(edge.target_id);
    if (!src || !dst) {
      continue;
    }
    const slot = result[edge.edge_id];
    const isHorizontal = Math.abs(src.y - dst.y) < 55 && Math.abs(src.x - dst.x) > 40;

    let lx: number;
    let ly: number;
    let minX: number;
    let maxX: number;
    let minY: number;
    let maxY: number;

    if (isHorizontal) {
      const leftNode = src.x <= dst.x ? src : dst;
      const rightNode = src.x <= dst.x ? dst : src;
      lx = (leftNode.x + cardWidth + rightNode.x) / 2;
      ly = (src.y + dst.y) / 2 + cardHeight / 2;
      minX = leftNode.x + cardWidth + 10;
      maxX = Math.max(minX, rightNode.x - 10);
      minY = Math.min(src.y, dst.y) - 18;
      maxY = Math.max(src.y, dst.y) + cardHeight + 18;
    } else {
      const topNode = src.y <= dst.y ? src : dst;
      const botNode = src.y <= dst.y ? dst : src;
      const sx = src.x + cardWidth / 2 + slot.sourceOffsetX;
      const tx = dst.x + cardWidth / 2 + slot.targetOffsetX;
      const sy = topNode.y + cardHeight;
      const ty = botNode.y;
      const corridorH = Math.max(24, ty - sy);
      const margin = Math.min(22, corridorH * 0.16);
      const frac = slot.laneCount <= 1 ? 0.5 : (slot.laneIndex + 0.5) / slot.laneCount;
      const bendY = sy + margin + Math.max(8, corridorH - margin * 2) * frac;

      if (Math.abs(sx - tx) < 12) {
        lx = (sx + tx) / 2;
        ly = (sy + ty) / 2;
      } else if (slot.laneCount > 2) {
        // Coloca sobre o segmento horizontal em posição escalonada ao longo da largura da própria linha
        const t = 0.25 + ((slot.laneIndex % 4) * 0.18);
        lx = sx + (tx - sx) * t;
        ly = bendY;
      } else {
        lx = (sx + tx) / 2;
        ly = bendY;
      }

      minX = Math.min(sx, tx) - 40;
      maxX = Math.max(sx, tx) + 40;
      minY = sy + 10;
      maxY = Math.max(minY, ty - 10);
    }

    placed.push({ edgeId: edge.edge_id, x: lx, y: ly, minX, maxX, minY, maxY });
  }

  // Iterações de resolução de colisão 2D (badge-vs-badge e badge-vs-switch)
  for (let iter = 0; iter < 18; iter++) {
    let moved = false;

    // A) Badge vs Badge
    for (let i = 0; i < placed.length; i++) {
      for (let j = i + 1; j < placed.length; j++) {
        const a = placed[i];
        const b = placed[j];
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const overlapX = LABEL_BOX_W - Math.abs(dx);
        const overlapY = LABEL_BOX_H - Math.abs(dy);

        if (overlapX > 0 && overlapY > 0) {
          moved = true;
          // Prefere separar no eixo com menor sobreposição ou deslocar horizontalmente se houver espaço
          if (overlapY <= overlapX && (a.maxY - a.minY > LABEL_BOX_H || b.maxY - b.minY > LABEL_BOX_H)) {
            const pushY = overlapY / 2 + 2;
            const dir = dy >= 0 ? 1 : -1;
            a.y = Math.max(a.minY, Math.min(a.maxY, a.y - dir * pushY));
            b.y = Math.max(b.minY, Math.min(b.maxY, b.y + dir * pushY));
          } else {
            const pushX = overlapX / 2 + 3;
            const dir = dx >= 0 ? 1 : -1;
            a.x -= dir * pushX;
            b.x += dir * pushX;
          }
        }
      }
    }

    // B) Badge vs Card de Switch (nunca sobrepor um switch)
    for (const lbl of placed) {
      for (const node of nodes) {
        if (overlapsRect(lbl.x, lbl.y, LABEL_BOX_W, LABEL_BOX_H, node.x - 6, node.y - 6, cardWidth + 12, cardHeight + 12)) {
          moved = true;
          const nodeCenterY = node.y + cardHeight / 2;
          if (lbl.y < nodeCenterY) {
            lbl.y = node.y - LABEL_BOX_H / 2 - 8;
          } else {
            lbl.y = node.y + cardHeight + LABEL_BOX_H / 2 + 8;
          }
        }
      }
    }

    if (!moved) {
      break;
    }
  }

  for (const lbl of placed) {
    result[lbl.edgeId].labelX = Math.round(lbl.x);
    result[lbl.edgeId].labelY = Math.round(lbl.y);
  }

  return result;
}

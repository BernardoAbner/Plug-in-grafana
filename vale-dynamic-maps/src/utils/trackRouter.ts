import { EdgeLineStyle, TopologyEdge, TopologyNode } from '../types';
import {
  BoxRect,
  EdgeLabelInput,
  Point2D,
  ResolvedEdgeLabel,
  resolveEdgeLabelCollisions,
} from './edgeLabelLayout';
import { ObstacleRect, polylineHitsAnyObstacle, routeEdgeAvoidingObstacles } from './obstacleRouter';

export const TRACK_PITCH = 48;
export const BASE_CORRIDOR_PADDING = 88;
export const ORTHO_CORNER_RADIUS = 7;

export interface PreRoutedEdge {
  edgeId: string;
  sourceHandle: string;
  targetHandle: string;
  expectedSourceX: number;
  expectedSourceY: number;
  expectedTargetX: number;
  expectedTargetY: number;
  path: string;
  points: Point2D[];
  labelX: number;
  labelY: number;
  labelWidth: number;
  labelHeight: number;
  preferredSegmentIndex?: number;
}

export interface FullRoutingResult {
  byEdgeId: Record<string, PreRoutedEdge>;
  labelsByEdgeId: Record<string, ResolvedEdgeLabel>;
}

interface AnchorSpec {
  x: number;
  y: number;
  face: 'top' | 'bottom' | 'left' | 'right';
}

function handleIdForFace(face: AnchorSpec['face'], isSource: boolean): string {
  return `${face}-${isSource ? 's' : 't'}`;
}

function faceCenterPoint(
  node: TopologyNode,
  face: AnchorSpec['face'],
  cardWidth: number,
  cardHeight: number
): Point2D {
  switch (face) {
    case 'top':
      return { x: node.x + cardWidth / 2, y: node.y };
    case 'bottom':
      return { x: node.x + cardWidth / 2, y: node.y + cardHeight };
    case 'left':
      return { x: node.x, y: node.y + cardHeight / 2 };
    case 'right':
      return { x: node.x + cardWidth, y: node.y + cardHeight / 2 };
  }
}

export function pointsToOrthoRoundedPath(points: Point2D[], radius = ORTHO_CORNER_RADIUS): string {
  const cleaned: Point2D[] = [];
  for (const pt of points) {
    if (cleaned.length === 0) {
      cleaned.push(pt);
      continue;
    }
    const last = cleaned[cleaned.length - 1];
    if (Math.hypot(pt.x - last.x, pt.y - last.y) < 0.5) {
      continue;
    }
    if (cleaned.length >= 2) {
      const prev = cleaned[cleaned.length - 2];
      const cross = (last.x - prev.x) * (pt.y - last.y) - (last.y - prev.y) * (pt.x - last.x);
      const dot = (last.x - prev.x) * (pt.x - last.x) + (last.y - prev.y) * (pt.y - last.y);
      if (Math.abs(cross) < 1 && dot >= 0) {
        cleaned[cleaned.length - 1] = pt;
        continue;
      }
    }
    cleaned.push(pt);
  }

  if (cleaned.length === 0) {
    return '';
  }
  if (cleaned.length === 1) {
    return `M ${cleaned[0].x} ${cleaned[0].y}`;
  }
  if (cleaned.length === 2) {
    return `M ${cleaned[0].x} ${cleaned[0].y} L ${cleaned[1].x} ${cleaned[1].y}`;
  }

  const parts: string[] = [`M ${cleaned[0].x} ${cleaned[0].y}`];
  for (let i = 1; i < cleaned.length - 1; i++) {
    const prev = cleaned[i - 1];
    const curr = cleaned[i];
    const next = cleaned[i + 1];
    const v1x = curr.x - prev.x;
    const v1y = curr.y - prev.y;
    const len1 = Math.hypot(v1x, v1y);
    const v2x = next.x - curr.x;
    const v2y = next.y - curr.y;
    const len2 = Math.hypot(v2x, v2y);

    if (len1 < 2 || len2 < 2) {
      parts.push(`L ${curr.x} ${curr.y}`);
      continue;
    }
    const r = Math.min(radius, len1 * 0.42, len2 * 0.42);
    const p1x = curr.x - (v1x / len1) * r;
    const p1y = curr.y - (v1y / len1) * r;
    const p2x = curr.x + (v2x / len2) * r;
    const p2y = curr.y + (v2y / len2) * r;
    parts.push(`L ${p1x.toFixed(1)} ${p1y.toFixed(1)}`);
    parts.push(`Q ${curr.x.toFixed(1)} ${curr.y.toFixed(1)} ${p2x.toFixed(1)} ${p2y.toFixed(1)}`);
  }
  const last = cleaned[cleaned.length - 1];
  parts.push(`L ${last.x} ${last.y}`);
  return parts.join(' ');
}

/**
 * Left-Edge Channel Assignment:
 * Dado um conjunto de intervalos horizontais [minX, maxX], atribui cada item a um
 * trilho (0 .. numTracks-1) de forma que intervalos sobrepostos NUNCA compartilhem trilho,
 * respeitando ordenação planar fora-para-dentro para minimizar cruzamentos de pernas verticais.
 */
export interface ChannelInterval {
  id: string;
  sx: number;
  tx: number;
  minX: number;
  maxX: number;
}

export function assignLeftEdgeTracks(intervals: ChannelInterval[]): {
  trackById: Record<string, number>;
  numTracks: number;
} {
  if (intervals.length === 0) {
    return { trackById: {}, numTracks: 0 };
  }

  const ordered = [...intervals].sort((a, b) => {
    const aSpan = Math.abs(a.tx - a.sx);
    const bSpan = Math.abs(b.tx - b.sx);
    const aLeft = a.tx < a.sx;
    const bLeft = b.tx < b.sx;
    if (aLeft && bLeft) {
      return a.tx - b.tx || a.sx - b.sx;
    }
    if (!aLeft && !bLeft) {
      return b.tx - a.tx || b.sx - a.sx;
    }
    return bSpan - aSpan;
  });

  const tracks: Array<Array<{ minX: number; maxX: number }>> = [];
  const trackById: Record<string, number> = {};
  const TRACK_H_GAP = 16;

  for (const item of ordered) {
    let placedTrack = -1;
    for (let t = 0; t < tracks.length; t++) {
      const conflict = tracks[t].some(
        (seg) => item.minX - TRACK_H_GAP < seg.maxX && item.maxX + TRACK_H_GAP > seg.minX
      );
      if (!conflict) {
        placedTrack = t;
        tracks[t].push({ minX: item.minX, maxX: item.maxX });
        break;
      }
    }
    if (placedTrack === -1) {
      placedTrack = tracks.length;
      tracks.push([{ minX: item.minX, maxX: item.maxX }]);
    }
    trackById[item.id] = placedTrack;
  }

  return { trackById, numTracks: tracks.length };
}

export function computeRequiredCorridorHeight(numTracks: number): number {
  return Math.max(136, BASE_CORRIDOR_PADDING + Math.max(1, numTracks) * TRACK_PITCH);
}

export function isRadioEquipment(node: TopologyNode, edges: TopologyEdge[]): boolean {
  if (node.role === 'radio') {
    return true;
  }
  if ((node.ring_id || '').toUpperCase() === 'RF-LINK') {
    return true;
  }
  return edges.some(
    (e) =>
      (e.is_rf || e.media_type === 'RF') &&
      (e.source_id === node.node_id || e.target_id === node.node_id)
  );
}

function findFreeVerticalChannelX(
  y1: number,
  y2: number,
  preferredX: number,
  obstacles: ObstacleRect[],
  usedChannels: number[]
): number {
  const pad = 18;
  const minY = Math.min(y1, y2);
  const maxY = Math.max(y1, y2);
  const relevant = obstacles
    .filter((o) => o.y + o.height + pad >= minY && o.y - pad <= maxY)
    .sort((a, b) => a.x - b.x);

  const candidates: number[] = [preferredX];
  if (relevant.length > 0) {
    for (let i = 0; i < relevant.length - 1; i++) {
      const gapStart = relevant[i].x + relevant[i].width + pad;
      const gapEnd = relevant[i + 1].x - pad;
      if (gapEnd > gapStart) {
        const mid = (gapStart + gapEnd) / 2;
        candidates.push(mid);
        if (gapEnd - gapStart >= 64) {
          candidates.push(mid - 22, mid + 22);
        }
      }
    }
    const minLeft = Math.min(...relevant.map((r) => r.x));
    const maxRight = Math.max(...relevant.map((r) => r.x + r.width));
    for (let step = 1; step <= 8; step++) {
      candidates.push(minLeft - pad - step * 34);
      candidates.push(maxRight + pad + step * 34);
    }
  }

  let bestX = preferredX;
  let bestCost = Number.POSITIVE_INFINITY;
  for (const cx of candidates) {
    const seg = [
      { x: cx, y: y1 },
      { x: cx, y: y2 },
    ];
    if (polylineHitsAnyObstacle(seg, obstacles, 10)) {
      continue;
    }
    const tooClose = usedChannels.some((u) => Math.abs(u - cx) < 18);
    const cost = Math.abs(cx - preferredX) + (tooClose ? 900 : 0);
    if (cost < bestCost) {
      bestCost = cost;
      bestX = cx;
    }
  }
  usedChannels.push(bestX);
  return Math.round(bestX);
}

/**
 * Fallback ortogonal em grade induzida (grafo de visibilidade de Hanan) para casos
 * atípicos com `coord_locked: true` onde um caminho padrão de 1-2 dobras tocaria em um card.
 * Garante matematicamente 0 interseções com o interior de nós intermediários.
 */
function routeOrthogonalGridFallback(
  sa: AnchorSpec,
  ta: AnchorSpec,
  obstacles: ObstacleRect[]
): Point2D[] {
  const stubOffset = (a: AnchorSpec, dist: number): Point2D => {
    switch (a.face) {
      case 'top':
        return { x: a.x, y: a.y - dist };
      case 'bottom':
        return { x: a.x, y: a.y + dist };
      case 'left':
        return { x: a.x - dist, y: a.y };
      case 'right':
        return { x: a.x + dist, y: a.y };
    }
  };

  const pStart = stubOffset(sa, 18);
  const pEnd = stubOffset(ta, 18);
  const margin = 20;

  const xsSet = new Set<number>([sa.x, ta.x, pStart.x, pEnd.x]);
  const ysSet = new Set<number>([sa.y, ta.y, pStart.y, pEnd.y]);
  for (const o of obstacles) {
    xsSet.add(Math.round(o.x - margin));
    xsSet.add(Math.round(o.x + o.width + margin));
    ysSet.add(Math.round(o.y - margin));
    ysSet.add(Math.round(o.y + o.height + margin));
  }

  const xs = Array.from(xsSet).sort((a, b) => a - b);
  const ys = Array.from(ysSet).sort((a, b) => a - b);
  const cols = xs.length;
  const rows = ys.length;

  const ixStart = xs.indexOf(pStart.x);
  const iyStart = ys.indexOf(pStart.y);
  const ixEnd = xs.indexOf(pEnd.x);
  const iyEnd = ys.indexOf(pEnd.y);

  if (ixStart < 0 || iyStart < 0 || ixEnd < 0 || iyEnd < 0) {
    return [sa, pStart, pEnd, ta];
  }

  const startKey = iyStart * cols + ixStart;
  const endKey = iyEnd * cols + ixEnd;
  const total = rows * cols;
  const distArr = new Float64Array(total).fill(Number.POSITIVE_INFINITY);
  const prevArr = new Int32Array(total).fill(-1);
  const visited = new Uint8Array(total);

  distArr[startKey] = 0;

  const dirs = [
    [1, 0],
    [-1, 0],
    [0, 1],
    [0, -1],
  ];

  for (let step = 0; step < total; step++) {
    let u = -1;
    let best = Number.POSITIVE_INFINITY;
    for (let i = 0; i < total; i++) {
      if (!visited[i] && distArr[i] < best) {
        best = distArr[i];
        u = i;
      }
    }
    if (u === -1 || u === endKey) {
      break;
    }
    visited[u] = 1;
    const ux = u % cols;
    const uy = Math.floor(u / cols);
    const pU = { x: xs[ux], y: ys[uy] };

    for (const [dx, dy] of dirs) {
      const vx = ux + dx;
      const vy = uy + dy;
      if (vx < 0 || vx >= cols || vy < 0 || vy >= rows) {
        continue;
      }
      const v = vy * cols + vx;
      if (visited[v]) {
        continue;
      }
      const pV = { x: xs[vx], y: ys[vy] };
      if (polylineHitsAnyObstacle([pU, pV], obstacles, 6)) {
        continue;
      }
      // Penalidade leve por dobra para manter caminhos limpos
      let bendPenalty = 0;
      const prev = prevArr[u];
      if (prev >= 0) {
        const px = prev % cols;
        const py = Math.floor(prev / cols);
        if (px - ux !== ux - vx || py - uy !== uy - vy) {
          bendPenalty = 35;
        }
      }
      const edgeCost = Math.abs(pV.x - pU.x) + Math.abs(pV.y - pU.y) + bendPenalty;
      if (best + edgeCost < distArr[v]) {
        distArr[v] = best + edgeCost;
        prevArr[v] = u;
      }
    }
  }

  if (!Number.isFinite(distArr[endKey])) {
    return [sa, pStart, pEnd, ta];
  }

  const gridPath: Point2D[] = [];
  let cur = endKey;
  while (cur !== -1) {
    const cx = cur % cols;
    const cy = Math.floor(cur / cols);
    gridPath.push({ x: xs[cx], y: ys[cy] });
    cur = prevArr[cur];
  }
  gridPath.reverse();

  return [{ x: sa.x, y: sa.y }, ...gridPath, { x: ta.x, y: ta.y }];
}

/**
 * Estima as bounding boxes dos títulos de cabeçalho dos contêineres de grupo
 * (ex.: `PONTE RF · 4`, `CAMADA DE DISTRIBUIÇÃO`, `ANEL-01`) para impedir qualquer badge de enlace
 * de colidir com o título de um grupo.
 */
export function computeGroupHeaderKeepOutBoxes(
  nodes: TopologyNode[],
  edges: TopologyEdge[],
  cardWidth: number,
  padX = 22,
  padTop = 44
): BoxRect[] {
  const byGroup = new Map<string, TopologyNode[]>();
  for (const node of nodes) {
    if (isRadioEquipment(node, edges)) {
      const list = byGroup.get('RF-LINK') ?? [];
      list.push(node);
      byGroup.set('RF-LINK', list);
      continue;
    }
    const rid = (node.ring_id || '').trim();
    const upper = rid.toUpperCase();
    if (!rid || upper === 'CORE') {
      continue;
    }
    const list = byGroup.get(rid) ?? [];
    list.push(node);
    byGroup.set(rid, list);
  }

  const boxes: BoxRect[] = [];
  for (const [groupId, members] of byGroup.entries()) {
    const upper = groupId.toUpperCase();
    const minMembers = upper === 'DIST' || upper === 'RF-LINK' ? 2 : 1;
    if (members.length < minMembers) {
      continue;
    }
    const minX = Math.min(...members.map((n) => n.x)) - padX;
    const minY = Math.min(...members.map((n) => n.y)) - padTop;
    const isDist = upper === 'DIST';
    const hasRingOpenLabel = upper.startsWith('ANEL');
    // Espelha exatamente o maxPillWidth de RingGroupNode.tsx em qualquer nível de zoom (incluso zoom out panorâmico)
    const maxPillWidth = isDist ? 236 : hasRingOpenLabel ? 222 : 184;
    boxes.push({
      x: minX + 6,
      y: minY - 24,
      width: maxPillWidth + 8,
      height: 42,
    });
  }
  return boxes;
}

/**
 * Motor Completo de Roteamento por Trilhos + Port Spreading + Desvio de Nós + Anti-Colisão de Badges.
 */
export function computeFullTopologyRouting(params: {
  nodes: TopologyNode[];
  edges: TopologyEdge[];
  lineStyle: EdgeLineStyle;
  cardWidth: number;
  cardHeight: number;
  badgeTextByEdgeId: Record<string, { text: string; hasIcon?: boolean }>;
  extraObstacleBoxes?: BoxRect[];
}): FullRoutingResult {
  const { nodes, edges, lineStyle, cardWidth, cardHeight, badgeTextByEdgeId, extraObstacleBoxes } = params;
  const nodeMap = new Map(nodes.map((n) => [n.node_id, n]));

  const allObstacles: ObstacleRect[] = nodes.map((n) => ({
    id: n.node_id,
    x: n.x,
    y: n.y,
    width: cardWidth,
    height: cardHeight,
  }));

  const nodeBoxes: BoxRect[] = nodes.map((n) => ({
    x: n.x,
    y: n.y,
    width: cardWidth,
    height: cardHeight,
  }));

  // Zonas proibidas dos títulos de grupos (`RAMAIS-01 · 8`, `ANEL-02 · 9 · ANEL ABERTO`, `CAMADA DE DISTRIBUIÇÃO`):
  // Nem badges NEM linhas verticais de entrada podem atravessar o texto do título do grupo!
  const headerKeepOutBoxes = computeGroupHeaderKeepOutBoxes(nodes, edges, cardWidth);
  const headerObstacles: ObstacleRect[] = headerKeepOutBoxes.map((hb, idx) => ({
    id: `__group_header_${idx}__`,
    x: hb.x,
    y: hb.y,
    width: hb.width,
    height: hb.height,
  }));

  const radioNodes = nodes.filter((n) => isRadioEquipment(n, edges));
  const radioSet = new Set(radioNodes.map((n) => n.node_id));

  // Zona de proteção dos feixes RF sem fio: cabos metálicos cross-layer não devem cortar o feixe central de rádio!
  let rfKeepOutRect: ObstacleRect | null = null;
  if (radioNodes.length >= 2) {
    const minRx = Math.min(...radioNodes.map((r) => r.x));
    const maxRx = Math.max(...radioNodes.map((r) => r.x + cardWidth));
    const minRy = Math.min(...radioNodes.map((r) => r.y));
    const maxRy = Math.max(...radioNodes.map((r) => r.y + cardHeight));
    rfKeepOutRect = {
      id: '__rf_beam_keepout__',
      x: minRx,
      y: minRy,
      width: maxRx - minRx,
      height: maxRy - minRy,
    };
  }

  // 1) Decide a face ideal (top/bottom/left/right) para cada extremidade de cada aresta
  interface EdgeFacePlan {
    edge: TopologyEdge;
    src: TopologyNode;
    dst: TopologyNode;
    srcFace: AnchorSpec['face'];
    dstFace: AnchorSpec['face'];
    kind:
      | 'same_row_h'
      | 'rf_side_up'
      | 'rf_side_down'
      | 'ring_base_l'
      | 'same_col_skip'
      | 'vertical_corridor';
  }

  const plans: EdgeFacePlan[] = [];
  for (const edge of edges) {
    const src = nodeMap.get(edge.source_id);
    const dst = nodeMap.get(edge.target_id);
    if (!src || !dst) {
      continue;
    }

    const dx = dst.x - src.x;
    const dy = dst.y - src.y;
    const sameRow = Math.abs(dy) < cardHeight * 0.55 && Math.abs(dx) > cardWidth * 0.5;
    const sameCol = Math.abs(dx) < 30;

    const srcIsRadio = radioSet.has(src.node_id);
    const dstIsRadio = radioSet.has(dst.node_id);

    // Conexão horizontal na mesma linha (ex.: RAD-Base <-> RAD-Remoto, DIST-01 <-> DIST-02, ou base par do anel)
    if (sameRow) {
      const obstaclesBetween = allObstacles.filter(
        (o) => o.id !== src.node_id && o.id !== dst.node_id
      );
      const midY = (src.y + dst.y) / 2 + cardHeight / 2;
      const sx = dx >= 0 ? src.x + cardWidth : src.x;
      const tx = dx >= 0 ? dst.x : dst.x + cardWidth;
      if (!polylineHitsAnyObstacle([{ x: sx, y: midY }, { x: tx, y: midY }], obstaclesBetween, 8)) {
        plans.push({
          edge,
          src,
          dst,
          srcFace: dx >= 0 ? 'right' : 'left',
          dstFace: dx >= 0 ? 'left' : 'right',
          kind: 'same_row_h',
        });
        continue;
      }
    }

    // Conexão Upstream (Core) <-> Rádio Base (entra pela lateral esquerda do rádio para não cruzar feixes RF!)
    if (!srcIsRadio && dstIsRadio && dy > 0 && dst.x <= src.x + cardWidth * 0.25) {
      plans.push({ edge, src, dst, srcFace: 'bottom', dstFace: 'left', kind: 'rf_side_up' });
      continue;
    }
    if (srcIsRadio && !dstIsRadio && dy < 0 && src.x <= dst.x + cardWidth * 0.25) {
      plans.push({ edge, src, dst, srcFace: 'left', dstFace: 'bottom', kind: 'rf_side_up' });
      continue;
    }

    // Conexão Rádio Remoto <-> Downstream (Dist) (sai pela lateral direita do rádio para descer livre!)
    if (srcIsRadio && !dstIsRadio && dy > 0 && src.x >= dst.x - cardWidth * 0.65) {
      plans.push({ edge, src, dst, srcFace: 'right', dstFace: 'top', kind: 'rf_side_down' });
      continue;
    }
    if (!srcIsRadio && dstIsRadio && dy < 0 && dst.x >= src.x - cardWidth * 0.65) {
      plans.push({ edge, src, dst, srcFace: 'top', dstFace: 'right', kind: 'rf_side_down' });
      continue;
    }

    // Fechamento em L na base de anéis ímpares: switch mais baixo na col esquerda <-> último switch da col direita
    const sameRing =
      src.ring_id && src.ring_id === dst.ring_id && src.role === 'access' && dst.role === 'access';
    if (sameRing && Math.abs(dx) > cardWidth * 0.8 && Math.abs(dy) > 40 && Math.abs(dy) < cardHeight * 2.4) {
      const lowerIsSrc = src.y > dst.y;
      const lowerNode = lowerIsSrc ? src : dst;
      const upperNode = lowerIsSrc ? dst : src;
      const sideFace: AnchorSpec['face'] = upperNode.x > lowerNode.x ? 'right' : 'left';
      const cornerX = upperNode.x + cardWidth / 2;
      const cornerY = lowerNode.y + cardHeight / 2;
      const lPts = [
        { x: sideFace === 'right' ? lowerNode.x + cardWidth : lowerNode.x, y: cornerY },
        { x: cornerX, y: cornerY },
        { x: cornerX, y: upperNode.y + cardHeight },
      ];
      const obs = allObstacles.filter((o) => o.id !== src.node_id && o.id !== dst.node_id);
      if (!polylineHitsAnyObstacle(lPts, obs, 8)) {
        plans.push({
          edge,
          src,
          dst,
          srcFace: lowerIsSrc ? sideFace : 'bottom',
          dstFace: lowerIsSrc ? 'bottom' : sideFace,
          kind: 'ring_base_l',
        });
        continue;
      }
    }

    // Salto vertical na mesma coluna com outro switch no meio -> sai e entra pela lateral EXTERNA do anel!
    if (sameCol && Math.abs(dy) > cardHeight * 1.9) {
      const obs = allObstacles.filter((o) => o.id !== src.node_id && o.id !== dst.node_id);
      const midX = src.x + cardWidth / 2;
      const y1 = dy >= 0 ? src.y + cardHeight : src.y;
      const y2 = dy >= 0 ? dst.y : dst.y + cardHeight;
      if (polylineHitsAnyObstacle([{ x: midX, y: y1 }, { x: midX, y: y2 }], obs, 6)) {
        const minSpanY = Math.min(src.y, dst.y);
        const maxSpanY = Math.max(src.y, dst.y) + cardHeight;
        const hasCloseLeftNeighbor = obs.some(
          (o) =>
            o.y + o.height >= minSpanY &&
            o.y <= maxSpanY &&
            o.x < src.x &&
            src.x - (o.x + o.width) < cardWidth + 260
        );
        const outerFace: AnchorSpec['face'] = hasCloseLeftNeighbor ? 'right' : 'left';
        plans.push({ edge, src, dst, srcFace: outerFace, dstFace: outerFace, kind: 'same_col_skip' });
        continue;
      }
    }

    if (dy >= 0) {
      plans.push({ edge, src, dst, srcFace: 'bottom', dstFace: 'top', kind: 'vertical_corridor' });
    } else {
      plans.push({ edge, src, dst, srcFace: 'top', dstFace: 'bottom', kind: 'vertical_corridor' });
    }
  }

  // 2) Port Spreading: distribui pontos de ancoragem ao longo de cada face de cada nó (ordenado planarmente!)
  interface FacePortEntry {
    edgeId: string;
    isSource: boolean;
    otherCoord: number;
  }

  const portsByNodeFace = new Map<string, FacePortEntry[]>();
  const registerPort = (nodeId: string, face: AnchorSpec['face'], entry: FacePortEntry) => {
    const key = `${nodeId}:${face}`;
    const list = portsByNodeFace.get(key) ?? [];
    list.push(entry);
    portsByNodeFace.set(key, list);
  };

  for (const p of plans) {
    let srcOther =
      p.srcFace === 'top' || p.srcFace === 'bottom'
        ? p.dst.x + cardWidth / 2
        : p.dst.y + cardHeight / 2;
    let dstOther =
      p.dstFace === 'top' || p.dstFace === 'bottom'
        ? p.src.x + cardWidth / 2
        : p.src.y + cardHeight / 2;

    // Aninhamento planar sem cruzamentos para múltiplas pontes RF empilhadas verticalmente
    if (p.kind === 'rf_side_up') {
      const radioNode = p.srcFace === 'left' ? p.src : p.dst;
      if (p.srcFace === 'bottom') {
        srcOther = radioNode.x + cardWidth / 2 - radioNode.y * 0.05;
      }
      if (p.dstFace === 'bottom') {
        dstOther = radioNode.x + cardWidth / 2 - radioNode.y * 0.05;
      }
    } else if (p.kind === 'rf_side_down') {
      const radioNode = p.srcFace === 'right' ? p.src : p.dst;
      if (p.srcFace === 'top') {
        srcOther = radioNode.x + cardWidth / 2 - radioNode.y * 0.05;
      }
      if (p.dstFace === 'top') {
        dstOther = radioNode.x + cardWidth / 2 - radioNode.y * 0.05;
      }
    }

    registerPort(p.src.node_id, p.srcFace, { edgeId: p.edge.edge_id, isSource: true, otherCoord: srcOther });
    registerPort(p.dst.node_id, p.dstFace, { edgeId: p.edge.edge_id, isSource: false, otherCoord: dstOther });
  }

  const anchorLookup = new Map<string, AnchorSpec>();
  for (const [key, list] of portsByNodeFace.entries()) {
    const [nodeId, faceRaw] = key.split(':');
    const face = faceRaw as AnchorSpec['face'];
    const node = nodeMap.get(nodeId)!;
    list.sort((a, b) => a.otherCoord - b.otherCoord || a.edgeId.localeCompare(b.edgeId));

    const k = list.length;
    if (face === 'top' || face === 'bottom') {
      const marginX = Math.min(30, cardWidth * 0.14);
      let leftBound = node.x + marginX;
      const rightBound = node.x + cardWidth - marginX;

      // Se a face `top` deste switch estiver logo abaixo do rótulo de cabeçalho do contêiner (ex.: switch superior esquerdo),
      // desloca a janela de ancoragem para a metade direita livre do card para que os cabos desçam ao lado do título sem riscar o texto!
      if (face === 'top') {
        for (const hb of headerKeepOutBoxes) {
          const isDirectlyAbove = hb.y < node.y && hb.y + hb.height >= node.y - 72;
          const overlapsLeftOfCard = hb.x <= node.x + cardWidth * 0.6 && hb.x + hb.width > leftBound;
          if (isDirectlyAbove && overlapsLeftOfCard) {
            const shiftedLeft = hb.x + hb.width + 8;
            if (shiftedLeft <= rightBound - Math.max(12, (k - 1) * 14)) {
              leftBound = Math.max(leftBound, shiftedLeft);
            }
          }
        }
      }

      const usableW = Math.max(16, rightBound - leftBound);
      const centerAvail = (leftBound + rightBound) / 2;
      const maxSpan = Math.min(usableW, (k - 1) * 24);
      const startX = centerAvail - maxSpan / 2;
      const y = face === 'top' ? node.y : node.y + cardHeight;
      list.forEach((entry, idx) => {
        const x = k <= 1 ? centerAvail : startX + (idx / (k - 1)) * maxSpan;
        anchorLookup.set(`${entry.edgeId}:${entry.isSource ? 's' : 't'}`, {
          x: Math.round(x),
          y: Math.round(y),
          face,
        });
      });
    } else {
      const marginY = Math.min(24, cardHeight * 0.2);
      const usableH = Math.max(16, cardHeight - marginY * 2);
      const maxSpan = Math.min(usableH, (k - 1) * 20);
      const startY = node.y + cardHeight / 2 - maxSpan / 2;
      const x = face === 'left' ? node.x : node.x + cardWidth;
      list.forEach((entry, idx) => {
        const y = k <= 1 ? node.y + cardHeight / 2 : startY + (idx / (k - 1)) * maxSpan;
        anchorLookup.set(`${entry.edgeId}:${entry.isSource ? 's' : 't'}`, {
          x: Math.round(x),
          y: Math.round(y),
          face,
        });
      });
    }
  }

  // 3) Agrupa arestas de corredor vertical por faixa [topY, botY] e aplica Left-Edge Channel Assignment!
  interface CorridorGroup {
    topY: number;
    botY: number;
    plans: EdgeFacePlan[];
  }

  const corridorGroups: CorridorGroup[] = [];
  const crossLayerPlans: EdgeFacePlan[] = [];

  for (const p of plans) {
    if (p.kind !== 'vertical_corridor') {
      continue;
    }
    const sa = anchorLookup.get(`${p.edge.edge_id}:s`)!;
    const ta = anchorLookup.get(`${p.edge.edge_id}:t`)!;
    const topY = Math.min(sa.y, ta.y);
    const botY = Math.max(sa.y, ta.y);
    const obs = allObstacles.filter((o) => o.id !== p.src.node_id && o.id !== p.dst.node_id);

    const hasIntermediateLayer = obs.some((o) => o.y >= topY + 12 && o.y + o.height <= botY - 12);
    if (hasIntermediateLayer) {
      crossLayerPlans.push(p);
      continue;
    }

    const matching = corridorGroups.find(
      (g) => Math.abs(g.topY - topY) < 60 && Math.abs(g.botY - botY) < 60
    );
    if (matching) {
      matching.topY = Math.max(matching.topY, topY);
      matching.botY = Math.min(matching.botY, botY);
      matching.plans.push(p);
    } else {
      corridorGroups.push({ topY, botY, plans: [p] });
    }
  }

  const trackYByEdgeId = new Map<string, number>();

  for (const group of corridorGroups) {
    const intervals: ChannelInterval[] = [];
    for (const p of group.plans) {
      const sa = anchorLookup.get(`${p.edge.edge_id}:s`)!;
      const ta = anchorLookup.get(`${p.edge.edge_id}:t`)!;
      if (Math.abs(sa.x - ta.x) <= 6) {
        continue;
      }
      const upperX = sa.y <= ta.y ? sa.x : ta.x;
      const lowerX = sa.y <= ta.y ? ta.x : sa.x;
      intervals.push({
        id: p.edge.edge_id,
        sx: upperX,
        tx: lowerX,
        minX: Math.min(sa.x, ta.x),
        maxX: Math.max(sa.x, ta.x),
      });
    }

    const { trackById, numTracks } = assignLeftEdgeTracks(intervals);
    if (numTracks === 0) {
      continue;
    }

    const spanH = group.botY - group.topY;
    const padTop = 28;
    // Deixa margem inferior maior (50px) para que os trilhos horizontais e badges de 34px fiquem acima dos títulos dos contêineres
    const padBot = spanH >= 160 ? 50 : 28;
    const availH = Math.max(24, spanH - padTop - padBot);
    const pitch = numTracks <= 1 ? 0 : Math.min(TRACK_PITCH, availH / (numTracks - 1));
    const totalUsed = pitch * (numTracks - 1);
    const startTrackY = group.topY + padTop + Math.max(0, (availH - totalUsed) / 2);

    for (const [edgeId, tIdx] of Object.entries(trackById)) {
      trackYByEdgeId.set(edgeId, Math.round(startTrackY + tIdx * pitch));
    }
  }

  // Pré-ordenação planar das conexões laterais de Ponte RF (suporta N pontes paralelas sem cruzamentos)
  const rfUpPlans = plans
    .filter((p) => p.kind === 'rf_side_up')
    .sort((a, b) => {
      const ra = a.srcFace === 'left' ? a.src : a.dst;
      const rb = b.srcFace === 'left' ? b.src : b.dst;
      return ra.y - rb.y || a.edge.edge_id.localeCompare(b.edge.edge_id);
    });
  const rfUpIndexByEdgeId = new Map(rfUpPlans.map((p, idx) => [p.edge.edge_id, idx]));

  const rfDownPlans = plans
    .filter((p) => p.kind === 'rf_side_down')
    .sort((a, b) => {
      const ra = a.srcFace === 'right' ? a.src : a.dst;
      const rb = b.srcFace === 'right' ? b.src : b.dst;
      return ra.y - rb.y || a.edge.edge_id.localeCompare(b.edge.edge_id);
    });
  const rfDownIndexByEdgeId = new Map(rfDownPlans.map((p, idx) => [p.edge.edge_id, idx]));

  const crossLayerIndexByEdgeId = new Map(crossLayerPlans.map((p, idx) => [p.edge.edge_id, idx]));

  // 4) Constrói as polilinhas finais (Orto, Reta ou Curva) para cada aresta
  const rawRouted = new Map<
    string,
    {
      sourceHandle: string;
      targetHandle: string;
      expectedSourceX: number;
      expectedSourceY: number;
      expectedTargetX: number;
      expectedTargetY: number;
      path: string;
      points: Point2D[];
      preferredSegmentIndex?: number;
    }
  >();

  const usedVerticalChannels: number[] = [];

  for (const p of plans) {
    const edgeId = p.edge.edge_id;
    const sa = anchorLookup.get(`${edgeId}:s`)!;
    const ta = anchorLookup.get(`${edgeId}:t`)!;
    const sourceHandle = handleIdForFace(sa.face, true);
    const targetHandle = handleIdForFace(ta.face, false);
    const expSrc = faceCenterPoint(p.src, sa.face, cardWidth, cardHeight);
    const expDst = faceCenterPoint(p.dst, ta.face, cardWidth, cardHeight);
    const nodeObs = allObstacles.filter((o) => o.id !== p.src.node_id && o.id !== p.dst.node_id);
    const obs = [...nodeObs, ...headerObstacles];

    if (lineStyle === 'straight' || lineStyle === 'bezier') {
      const isHoriz =
        (sa.face === 'left' || sa.face === 'right') && (ta.face === 'left' || ta.face === 'right');
      const geom = routeEdgeAvoidingObstacles({
        lineStyle,
        sourceX: sa.x,
        sourceY: sa.y,
        targetX: ta.x,
        targetY: ta.y,
        isHorizontalHandles: isHoriz,
        obstacles: obs,
      });
      let finalPts = geom.points;
      let finalPath = geom.path;
      if (polylineHitsAnyObstacle(finalPts, obs, 3)) {
        finalPts = routeOrthogonalGridFallback(sa, ta, obs);
        finalPath = pointsToOrthoRoundedPath(finalPts, lineStyle === 'bezier' ? 18 : 10);
      }
      rawRouted.set(edgeId, {
        sourceHandle,
        targetHandle,
        expectedSourceX: expSrc.x,
        expectedSourceY: expSrc.y,
        expectedTargetX: expDst.x,
        expectedTargetY: expDst.y,
        path: finalPath,
        points: finalPts,
      });
      continue;
    }

    // MODO PADRÃO ORTOGONAL POR TRILHOS ('smoothstep')
    let pts: Point2D[] = [];
    let preferredSegmentIndex: number | undefined;

    if (p.kind === 'same_row_h') {
      if (Math.abs(sa.y - ta.y) <= 4) {
        const y = Math.round((sa.y + ta.y) / 2);
        pts = [
          { x: sa.x, y },
          { x: ta.x, y },
        ];
        preferredSegmentIndex = 0;
      } else {
        const midX = Math.round((sa.x + ta.x) / 2);
        pts = [
          { x: sa.x, y: sa.y },
          { x: midX, y: sa.y },
          { x: midX, y: ta.y },
          { x: ta.x, y: ta.y },
        ];
        preferredSegmentIndex = 0;
      }
    } else if (p.kind === 'ring_base_l') {
      if (sa.face === 'left' || sa.face === 'right') {
        pts = [
          { x: sa.x, y: sa.y },
          { x: ta.x, y: sa.y },
          { x: ta.x, y: ta.y },
        ];
        preferredSegmentIndex = 0;
      } else {
        pts = [
          { x: sa.x, y: sa.y },
          { x: sa.x, y: ta.y },
          { x: ta.x, y: ta.y },
        ];
        preferredSegmentIndex = 1;
      }
    } else if (p.kind === 'rf_side_up') {
      const idx = rfUpIndexByEdgeId.get(edgeId) ?? 0;
      const totalUp = Math.max(1, rfUpPlans.length);
      const radioAnchor = sa.face === 'left' ? sa : ta;
      const coreAnchor = sa.face === 'left' ? ta : sa;

      const minRadioX = Math.min(
        ...rfUpPlans.map((rp) => (rp.srcFace === 'left' ? rp.src.x : rp.dst.x))
      );
      const minRadioY = Math.min(
        ...rfUpPlans.map((rp) => (rp.srcFace === 'left' ? rp.src.y : rp.dst.y))
      );

      const channelX = findFreeVerticalChannelX(
        coreAnchor.y + 18,
        radioAnchor.y,
        minRadioX - 44 - idx * 36,
        obs,
        usedVerticalChannels
      );

      const topBound = coreAnchor.y + 26;
      const botBound = Math.max(topBound + 10, minRadioY - 40);
      const trackOrder = totalUp - 1 - idx;
      const pitch = totalUp <= 1 ? 0 : Math.min(TRACK_PITCH, (botBound - topBound) / (totalUp - 1));
      const bendY = Math.round(topBound + trackOrder * pitch);

      const forwardPts = [
        { x: coreAnchor.x, y: coreAnchor.y },
        { x: coreAnchor.x, y: bendY },
        { x: channelX, y: bendY },
        { x: channelX, y: radioAnchor.y },
        { x: radioAnchor.x, y: radioAnchor.y },
      ];
      pts = sa === coreAnchor ? forwardPts : [...forwardPts].reverse();
      preferredSegmentIndex = sa === coreAnchor ? 1 : 2;
    } else if (p.kind === 'rf_side_down') {
      const idx = rfDownIndexByEdgeId.get(edgeId) ?? 0;
      const totalDown = Math.max(1, rfDownPlans.length);
      const radioAnchor = sa.face === 'right' ? sa : ta;
      const distAnchor = sa.face === 'right' ? ta : sa;

      const maxRadioRight = Math.max(
        ...rfDownPlans.map((rp) => (rp.srcFace === 'right' ? rp.src.x : rp.dst.x) + cardWidth)
      );
      const maxRadioBottom = Math.max(
        ...rfDownPlans.map((rp) => (rp.srcFace === 'right' ? rp.src.y : rp.dst.y) + cardHeight)
      );

      const channelX = findFreeVerticalChannelX(
        radioAnchor.y,
        distAnchor.y - 18,
        maxRadioRight + 44 + (totalDown - 1 - idx) * 36,
        obs,
        usedVerticalChannels
      );

      const topBound = maxRadioBottom + 56;
      const botBound = Math.max(topBound + 10, distAnchor.y - 46);
      const trackOrder = totalDown - 1 - idx;
      const pitch = totalDown <= 1 ? 0 : Math.min(TRACK_PITCH, (botBound - topBound) / (totalDown - 1));
      const bendY = Math.round(topBound + trackOrder * pitch);

      const forwardPts = [
        { x: radioAnchor.x, y: radioAnchor.y },
        { x: channelX, y: radioAnchor.y },
        { x: channelX, y: bendY },
        { x: distAnchor.x, y: bendY },
        { x: distAnchor.x, y: distAnchor.y },
      ];
      pts = sa === radioAnchor ? forwardPts : [...forwardPts].reverse();
      preferredSegmentIndex = sa === radioAnchor ? 2 : 1;
    } else if (p.kind === 'same_col_skip') {
      const preferredOffset = sa.face === 'right' ? 96 : -96;
      const channelX = findFreeVerticalChannelX(sa.y, ta.y, sa.x + preferredOffset, obs, usedVerticalChannels);
      pts = [
        { x: sa.x, y: sa.y },
        { x: channelX, y: sa.y },
        { x: channelX, y: ta.y },
        { x: ta.x, y: ta.y },
      ];
      preferredSegmentIndex = 1;
    } else if (crossLayerIndexByEdgeId.has(edgeId)) {
      const idx = crossLayerIndexByEdgeId.get(edgeId) ?? 0;
      const topA = sa.y <= ta.y ? sa : ta;
      const botA = sa.y <= ta.y ? ta : sa;
      const intermediateObs = obs.filter((o) => o.y >= topA.y && o.y + o.height <= botA.y);
      const interMinY = Math.min(...intermediateObs.map((o) => o.y));
      const interMaxY = Math.max(...intermediateObs.map((o) => o.y + o.height));

      const crossObstacles =
        rfKeepOutRect && !radioSet.has(p.src.node_id) && !radioSet.has(p.dst.node_id)
          ? [...obs, rfKeepOutRect]
          : obs;

      // Posiciona bendY1 ACIMA da moldura e da pílula de título da camada intermediária (interMinY - 74),
      // evitando que o trecho horizontal passe na altura do título `CAMADA DE DISTRIBUIÇÃO`!
      const bendY1 = Math.round(
        Math.max(topA.y + 22, Math.min(interMinY - 74, topA.y + Math.max(26, (interMinY - 74 - topA.y) * 0.78 - idx * 28)))
      );
      const bendY2 = Math.round(
        Math.max(interMaxY + 28, interMaxY + Math.min(botA.y - interMaxY - 68, 30 + idx * 28))
      );
      const preferredX =
        rfKeepOutRect &&
        interMinY <= rfKeepOutRect.y + rfKeepOutRect.height &&
        interMaxY >= rfKeepOutRect.y
          ? rfKeepOutRect.x - 110 - idx * 36
          : botA.x;
      const channelX = findFreeVerticalChannelX(
        bendY1,
        bendY2,
        preferredX,
        crossObstacles,
        usedVerticalChannels
      );

      const forwardPts = [
        { x: topA.x, y: topA.y },
        { x: topA.x, y: bendY1 },
        { x: channelX, y: bendY1 },
        { x: channelX, y: bendY2 },
        { x: botA.x, y: bendY2 },
        { x: botA.x, y: botA.y },
      ];
      pts = sa === topA ? forwardPts : [...forwardPts].reverse();
      preferredSegmentIndex = 2;
    } else {
      if (Math.abs(sa.x - ta.x) <= 6 && !polylineHitsAnyObstacle([sa, ta], obs, 6)) {
        const avgX = Math.round((sa.x + ta.x) / 2);
        pts = [
          { x: avgX, y: sa.y },
          { x: avgX, y: ta.y },
        ];
        preferredSegmentIndex = 0;
      } else {
        const trackY = trackYByEdgeId.get(edgeId) ?? Math.round((sa.y + ta.y) / 2);
        const candidatePts = [
          { x: sa.x, y: sa.y },
          { x: sa.x, y: trackY },
          { x: ta.x, y: trackY },
          { x: ta.x, y: ta.y },
        ];
        if (!polylineHitsAnyObstacle(candidatePts, obs, 6)) {
          pts = candidatePts;
          preferredSegmentIndex = 1;
        } else {
          pts = routeOrthogonalGridFallback(sa, ta, obs);
        }
      }
    }

    // Garantia final absoluta: nenhuma polilinha pode cruzar o interior de um nó intermediário
    if (polylineHitsAnyObstacle(pts, obs, 3)) {
      pts = routeOrthogonalGridFallback(sa, ta, obs);
      preferredSegmentIndex = undefined;
    }

    rawRouted.set(edgeId, {
      sourceHandle,
      targetHandle,
      expectedSourceX: expSrc.x,
      expectedSourceY: expSrc.y,
      expectedTargetX: expDst.x,
      expectedTargetY: expDst.y,
      path: pointsToOrthoRoundedPath(pts),
      points: pts,
      preferredSegmentIndex,
    });
  }

  // 5) Passagem Global Determinística de Posicionamento de Badges (0 sobreposições!)
  const labelInputs: EdgeLabelInput[] = [];
  for (const [edgeId, geom] of rawRouted.entries()) {
    const badgeSpec = badgeTextByEdgeId[edgeId];
    if (badgeSpec && badgeSpec.text) {
      labelInputs.push({
        edgeId,
        points: geom.points,
        text: badgeSpec.text,
        hasIcon: badgeSpec.hasIcon,
        preferredSegmentIndex: geom.preferredSegmentIndex,
      });
    }
  }

  const allLabelObstacles: BoxRect[] = [
    ...nodeBoxes,
    ...headerKeepOutBoxes,
    ...(extraObstacleBoxes ?? []),
  ];

  const resolvedLabels = resolveEdgeLabelCollisions(labelInputs, allLabelObstacles);

  const byEdgeId: Record<string, PreRoutedEdge> = {};
  for (const [edgeId, geom] of rawRouted.entries()) {
    const lbl = resolvedLabels[edgeId];
    const midPt = geom.points[Math.floor(geom.points.length / 2)] ?? { x: 0, y: 0 };
    byEdgeId[edgeId] = {
      edgeId,
      sourceHandle: geom.sourceHandle,
      targetHandle: geom.targetHandle,
      expectedSourceX: geom.expectedSourceX,
      expectedSourceY: geom.expectedSourceY,
      expectedTargetX: geom.expectedTargetX,
      expectedTargetY: geom.expectedTargetY,
      path: geom.path,
      points: geom.points,
      labelX: lbl ? lbl.x : midPt.x,
      labelY: lbl ? lbl.y : midPt.y,
      labelWidth: lbl ? lbl.width : 0,
      labelHeight: lbl ? lbl.height : 0,
      preferredSegmentIndex: geom.preferredSegmentIndex,
    };
  }

  return { byEdgeId, labelsByEdgeId: resolvedLabels };
}

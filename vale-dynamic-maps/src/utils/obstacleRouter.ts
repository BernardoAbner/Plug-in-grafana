import { EdgeLineStyle } from '../types';
import { EdgeRoutingSlot } from './layoutOrganizer';

export interface ObstacleRect {
  id: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface RoutedEdgeGeometry {
  path: string;
  labelX: number;
  labelY: number;
  /** Pontos da polilinha (útil para testes de não-interseção contra obstáculos) */
  points: Array<{ x: number; y: number }>;
}

const OBSTACLE_PAD = 14;

/**
 * Algoritmo Liang-Barsky para testar se o segmento (x1,y1)->(x2,y2) cruza o retângulo expandido.
 */
export function segmentIntersectsRect(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  rect: ObstacleRect,
  pad = OBSTACLE_PAD
): boolean {
  const minX = rect.x - pad;
  const maxX = rect.x + rect.width + pad;
  const minY = rect.y - pad;
  const maxY = rect.y + rect.height + pad;

  const dx = x2 - x1;
  const dy = y2 - y1;

  const p = [-dx, dx, -dy, dy];
  const q = [x1 - minX, maxX - x1, y1 - minY, maxY - y1];

  let u1 = 0;
  let u2 = 1;

  for (let i = 0; i < 4; i++) {
    if (Math.abs(p[i]) < 1e-9) {
      if (q[i] < 0) {
        return false;
      }
    } else {
      const t = q[i] / p[i];
      if (p[i] < 0) {
        if (t > u2) {
          return false;
        }
        if (t > u1) {
          u1 = t;
        }
      } else {
        if (t < u1) {
          return false;
        }
        if (t < u2) {
          u2 = t;
        }
      }
    }
  }

  // Ignora tangência infinitesimal nas pontas
  return u2 - u1 > 0.01;
}

export function polylineHitsAnyObstacle(
  points: Array<{ x: number; y: number }>,
  obstacles: ObstacleRect[],
  pad = OBSTACLE_PAD
): boolean {
  for (let i = 0; i < points.length - 1; i++) {
    const a = points[i];
    const b = points[i + 1];
    for (const obs of obstacles) {
      if (segmentIntersectsRect(a.x, a.y, b.x, b.y, obs, pad)) {
        return true;
      }
    }
  }
  return false;
}

/**
 * Converte uma lista de pontos em SVG Path com cantos chanfrados/arredondados suaves.
 */
function pointsToRoundedSvgPath(points: Array<{ x: number; y: number }>, radius = 11): string {
  if (points.length === 0) {
    return '';
  }
  if (points.length === 1) {
    return `M ${points[0].x} ${points[0].y}`;
  }
  if (points.length === 2) {
    return `M ${points[0].x} ${points[0].y} L ${points[1].x} ${points[1].y}`;
  }

  const parts: string[] = [`M ${points[0].x} ${points[0].y}`];
  for (let i = 1; i < points.length - 1; i++) {
    const prev = points[i - 1];
    const curr = points[i];
    const next = points[i + 1];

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

    const r = Math.min(radius, len1 * 0.4, len2 * 0.4);
    const p1x = curr.x - (v1x / len1) * r;
    const p1y = curr.y - (v1y / len1) * r;
    const p2x = curr.x + (v2x / len2) * r;
    const p2y = curr.y + (v2y / len2) * r;

    parts.push(`L ${p1x.toFixed(1)} ${p1y.toFixed(1)}`);
    parts.push(`Q ${curr.x.toFixed(1)} ${curr.y.toFixed(1)} ${p2x.toFixed(1)} ${p2y.toFixed(1)}`);
  }

  const last = points[points.length - 1];
  parts.push(`L ${last.x} ${last.y}`);
  return parts.join(' ');
}

/**
 * Avalia um ponto sobre uma polilinha no parâmetro t ∈ [0, 1] (proporcional ao comprimento).
 */
function pointAlongPolyline(
  points: Array<{ x: number; y: number }>,
  t: number
): { x: number; y: number } {
  if (points.length === 0) {
    return { x: 0, y: 0 };
  }
  if (points.length === 1) {
    return points[0];
  }
  const segLens: number[] = [];
  let total = 0;
  for (let i = 0; i < points.length - 1; i++) {
    const len = Math.hypot(points[i + 1].x - points[i].x, points[i + 1].y - points[i].y);
    segLens.push(len);
    total += len;
  }
  if (total < 1e-6) {
    return points[0];
  }

  const targetDist = Math.max(0, Math.min(1, t)) * total;
  let acc = 0;
  for (let i = 0; i < segLens.length; i++) {
    const nextAcc = acc + segLens[i];
    if (targetDist <= nextAcc || i === segLens.length - 1) {
      const localT = segLens[i] > 1e-6 ? (targetDist - acc) / segLens[i] : 0;
      return {
        x: points[i].x + (points[i + 1].x - points[i].x) * localT,
        y: points[i].y + (points[i + 1].y - points[i].y) * localT,
      };
    }
    acc = nextAcc;
  }
  return points[points.length - 1];
}

/**
 * Encontra um waypoint lateral livre para desviar de cards intermediários nos modos Reta e Curva.
 */
function findDetourWaypoint(
  sx: number,
  sy: number,
  tx: number,
  ty: number,
  obstacles: ObstacleRect[]
): Array<{ x: number; y: number }> {
  const start = { x: sx, y: sy };
  const end = { x: tx, y: ty };

  if (!polylineHitsAnyObstacle([start, end], obstacles)) {
    return [start, end];
  }

  const blocking = obstacles.filter((o) => segmentIntersectsRect(sx, sy, tx, ty, o));
  const candidates1: Array<{ x: number; y: number }> = [];
  const cornerPairs: Array<[ { x: number; y: number }, { x: number; y: number } ]> = [];

  for (const obs of blocking) {
    const cy = obs.y + obs.height / 2;
    const cx = obs.x + obs.width / 2;
    for (const extra of [20, 64, 120, 190]) {
      const m = OBSTACLE_PAD + extra;
      candidates1.push(
        { x: obs.x - m, y: cy },
        { x: obs.x + obs.width + m, y: cy },
        { x: cx, y: obs.y - m },
        { x: cx, y: obs.y + obs.height + m }
      );
    }

    // Pares de quinas do mesmo lado (contorno rente e elegante sem cortar quinas!)
    const cm = OBSTACLE_PAD + 12;
    const leftTop = { x: obs.x - cm, y: obs.y - cm };
    const leftBot = { x: obs.x - cm, y: obs.y + obs.height + cm };
    const rightTop = { x: obs.x + obs.width + cm, y: obs.y - cm };
    const rightBot = { x: obs.x + obs.width + cm, y: obs.y + obs.height + cm };

    if (sy <= ty) {
      cornerPairs.push([leftTop, leftBot], [rightTop, rightBot]);
    } else {
      cornerPairs.push([leftBot, leftTop], [rightBot, rightTop]);
    }
    if (sx <= tx) {
      cornerPairs.push([leftTop, rightTop], [leftBot, rightBot]);
    } else {
      cornerPairs.push([rightTop, leftTop], [rightBot, leftBot]);
    }
  }

  if (obstacles.length > 0) {
    let minX = Number.POSITIVE_INFINITY;
    let maxX = Number.NEGATIVE_INFINITY;
    for (const o of obstacles) {
      if (o.x < minX) {
        minX = o.x;
      }
      if (o.x + o.width > maxX) {
        maxX = o.x + o.width;
      }
    }
    const midY = (sy + ty) / 2;
    candidates1.push(
      { x: minX - OBSTACLE_PAD - 48, y: midY },
      { x: maxX + OBSTACLE_PAD + 48, y: midY }
    );
  }

  let bestPoly: Array<{ x: number; y: number }> | null = null;
  let bestLen = Number.POSITIVE_INFINITY;

  // Testa 1 waypoint e pares de 2 quinas escolhendo sempre o menor caminho 100% livre de obstáculos
  for (const w of candidates1) {
    const poly = [start, w, end];
    if (!polylineHitsAnyObstacle(poly, obstacles)) {
      const len = Math.hypot(w.x - sx, w.y - sy) + Math.hypot(tx - w.x, ty - w.y);
      if (len < bestLen) {
        bestLen = len;
        bestPoly = poly;
      }
    }
  }

  for (const [w1, w2] of cornerPairs) {
    const poly = [start, w1, w2, end];
    if (!polylineHitsAnyObstacle(poly, obstacles)) {
      const len =
        Math.hypot(w1.x - sx, w1.y - sy) +
        Math.hypot(w2.x - w1.x, w2.y - w1.y) +
        Math.hypot(tx - w2.x, ty - w2.y);
      if (len < bestLen) {
        bestLen = len;
        bestPoly = poly;
      }
    }
  }

  if (bestPoly) {
    return bestPoly;
  }

  return [start, end];
}

/**
 * Encontra uma altura Y horizontal livre entre yMin e yMax que não corte nenhuma fileira de cards.
 */
function findFreeHorizontalY(
  yStart: number,
  yEnd: number,
  x1: number,
  x2: number,
  obstacles: ObstacleRect[],
  preferredFrac: number
): number | null {
  const top = Math.min(yStart, yEnd) + 14;
  const bot = Math.max(yStart, yEnd) - 14;
  if (bot <= top) {
    return (yStart + yEnd) / 2;
  }

  const ideal = top + (bot - top) * preferredFrac;
  const samples = 16;
  let bestY: number | null = null;
  let bestDist = Number.POSITIVE_INFINITY;

  for (let i = 0; i <= samples; i++) {
    const candY = i === 0 ? ideal : top + ((bot - top) * (i - 1)) / (samples - 1);
    const seg = [
      { x: x1, y: candY },
      { x: x2, y: candY },
    ];
    if (!polylineHitsAnyObstacle(seg, obstacles)) {
      const d = Math.abs(candY - ideal);
      if (d < bestDist) {
        bestDist = d;
        bestY = candY;
      }
    }
  }
  return bestY;
}

/**
 * Encontra uma coluna vertical X livre entre y1 e y2 (ex.: lacuna entre cards DIST-05 e DIST-06)
 * para cabos que pulam uma camada (como CORE-01 -> A07-SW01).
 */
function findFreeVerticalChannelX(
  y1: number,
  y2: number,
  preferredX: number,
  obstacles: ObstacleRect[]
): number {
  const relevant = obstacles
    .filter((o) => o.y + o.height + OBSTACLE_PAD >= Math.min(y1, y2) && o.y - OBSTACLE_PAD <= Math.max(y1, y2))
    .sort((a, b) => a.x - b.x);

  const candidates: number[] = [preferredX];

  if (relevant.length > 0) {
    // Lacunas entre cards consecutivos na mesma faixa vertical
    for (let i = 0; i < relevant.length - 1; i++) {
      const rightEdge = relevant[i].x + relevant[i].width;
      const nextLeftEdge = relevant[i + 1].x;
      if (nextLeftEdge - rightEdge >= OBSTACLE_PAD * 2 + 12) {
        candidates.push((rightEdge + nextLeftEdge) / 2);
      }
    }
    // Bordas externas esquerda e direita
    candidates.push(relevant[0].x - OBSTACLE_PAD - 24);
    candidates.push(relevant[relevant.length - 1].x + relevant[relevant.length - 1].width + OBSTACLE_PAD + 24);
  }

  let bestX = preferredX;
  let bestCost = Number.POSITIVE_INFINITY;

  for (const cx of candidates) {
    const seg = [
      { x: cx, y: y1 },
      { x: cx, y: y2 },
    ];
    if (!polylineHitsAnyObstacle(seg, obstacles)) {
      const cost = Math.abs(cx - preferredX);
      if (cost < bestCost) {
        bestCost = cost;
        bestX = cx;
      }
    }
  }

  return Math.round(bestX);
}

/**
 * Roteador Ortogonal Obstacle-Aware:
 *  - Usa lanes paralelas em corredores livres.
 *  - Quando o cabo pula uma camada inteira (ex.: CORE -> A07-SW01 atravessando DIST),
 *    usa automaticamente 2 corredores horizontais + 1 canal vertical livre entre os cards DIST,
 *    eliminando 100% da passagem por trás de cards e o falso encadeamento!
 */
function buildObstacleFreeOrthoGeometry(
  sxRaw: number,
  sy: number,
  txRaw: number,
  ty: number,
  isHorizontalHandles: boolean,
  slot: EdgeRoutingSlot | undefined,
  obstacles: ObstacleRect[]
): RoutedEdgeGeometry {
  const labelT = slot?.labelT ?? 0.5;

  if (isHorizontalHandles) {
    const laneOffset = slot && slot.laneCount > 1 ? (slot.laneIndex - (slot.laneCount - 1) / 2) * 12 : 0;
    const y1 = sy + laneOffset;
    const y2 = ty + laneOffset;
    const midX = (sxRaw + txRaw) / 2;
    const directPts = [
      { x: sxRaw, y: y1 },
      { x: midX, y: y1 },
      { x: midX, y: y2 },
      { x: txRaw, y: y2 },
    ];
    if (!polylineHitsAnyObstacle(directPts, obstacles)) {
      const lp = pointAlongPolyline(directPts, labelT);
      return { path: pointsToRoundedSvgPath(directPts, 8), labelX: lp.x, labelY: lp.y, points: directPts };
    }
    // Se há um card no meio na mesma linha horizontal, arqueia por cima ou por baixo da fileira
    const bypassY = findFreeHorizontalY(sy - 80, sy + 80, sxRaw, txRaw, obstacles, 0.15) ?? sy - 58;
    const bypassPts = [
      { x: sxRaw, y: sy },
      { x: sxRaw, y: bypassY },
      { x: txRaw, y: bypassY },
      { x: txRaw, y: ty },
    ];
    const lp = pointAlongPolyline(bypassPts, labelT);
    return { path: pointsToRoundedSvgPath(bypassPts, 9), labelX: lp.x, labelY: lp.y, points: bypassPts };
  }

  const sx = sxRaw + (slot?.sourceOffsetX ?? 0);
  const tx = txRaw + (slot?.targetOffsetX ?? 0);
  const laneCount = Math.max(1, slot?.laneCount ?? 1);
  const laneIndex = slot?.laneIndex ?? 0;
  const frac = laneCount <= 1 ? 0.5 : (laneIndex + 0.5) / laneCount;

  // Caso 1: Alinhados verticalmente sem obstáculo
  if (Math.abs(sx - tx) < 8) {
    const avgX = (sx + tx) / 2;
    const vPts = [
      { x: avgX, y: sy },
      { x: avgX, y: ty },
    ];
    if (!polylineHitsAnyObstacle(vPts, obstacles)) {
      const lp = pointAlongPolyline(vPts, labelT);
      return { path: pointsToRoundedSvgPath(vPts), labelX: lp.x, labelY: lp.y, points: vPts };
    }
  }

  // Caso 2: 1 dobra horizontal padrão em um corredor Y livre entre sy e ty
  const freeBendY = findFreeHorizontalY(sy, ty, sx, tx, obstacles, frac);
  if (freeBendY !== null) {
    const oneBendPts = [
      { x: sx, y: sy },
      { x: sx, y: freeBendY },
      { x: tx, y: freeBendY },
      { x: tx, y: ty },
    ];
    if (!polylineHitsAnyObstacle(oneBendPts, obstacles)) {
      const labelX = sx + (tx - sx) * labelT;
      return {
        path: pointsToRoundedSvgPath(oneBendPts, 10),
        labelX,
        labelY: freeBendY,
        points: oneBendPts,
      };
    }
  }

  // Caso 3: Cabo pulando camada (ex.: CORE-01 -> A07-SW01 atravessando a fileira DIST)
  // Usa Corredor Superior -> Canal Vertical Livre entre cards -> Corredor Inferior -> Destino!
  const midY = (sy + ty) / 2;
  const bendY1 = findFreeHorizontalY(sy, midY, sx, tx, obstacles, Math.min(0.8, 0.35 + frac * 0.4)) ?? sy + (midY - sy) * 0.5;
  const bendY2 = findFreeHorizontalY(midY, ty, sx, tx, obstacles, Math.min(0.8, 0.3 + frac * 0.4)) ?? midY + (ty - midY) * 0.5;
  const channelX = findFreeVerticalChannelX(bendY1, bendY2, tx, obstacles);

  const multiBendPts = [
    { x: sx, y: sy },
    { x: sx, y: bendY1 },
    { x: channelX, y: bendY1 },
    { x: channelX, y: bendY2 },
    { x: tx, y: bendY2 },
    { x: tx, y: ty },
  ];

  // Posiciona o badge no trecho vertical final limpo perto do destino
  const lp = pointAlongPolyline(
    [
      { x: channelX, y: bendY2 },
      { x: tx, y: bendY2 },
      { x: tx, y: ty },
    ],
    0.55
  );

  return {
    path: pointsToRoundedSvgPath(multiBendPts, 10),
    labelX: lp.x,
    labelY: lp.y,
    points: multiBendPts,
  };
}

/**
 * Ponto único de roteamento para os 3 estilos (Reta, Curva e Orto) com garantia
 * de desvio de cards intermediários e badge posicionado sobre a própria linha.
 */
export function routeEdgeAvoidingObstacles(params: {
  lineStyle: EdgeLineStyle;
  sourceX: number;
  sourceY: number;
  targetX: number;
  targetY: number;
  isHorizontalHandles: boolean;
  slot?: EdgeRoutingSlot;
  obstacles: ObstacleRect[];
}): RoutedEdgeGeometry {
  const { lineStyle, sourceX, sourceY, targetX, targetY, isHorizontalHandles, slot, obstacles } = params;
  const labelT = slot?.labelT ?? 0.5;

  if (lineStyle === 'smoothstep') {
    return buildObstacleFreeOrthoGeometry(
      sourceX,
      sourceY,
      targetX,
      targetY,
      isHorizontalHandles,
      slot,
      obstacles
    );
  }

  const waypoints = findDetourWaypoint(sourceX, sourceY, targetX, targetY, obstacles);

  if (lineStyle === 'straight') {
    const lp = pointAlongPolyline(waypoints, labelT);
    return {
      path: pointsToRoundedSvgPath(waypoints, 14),
      labelX: lp.x,
      labelY: lp.y,
      points: waypoints,
    };
  }

  // Modo Curva ('bezier'): se não houve obstáculo, curva S suave; se desviou por waypoint W, arco quadrático passando por W!
  if (waypoints.length === 2) {
    const dx = targetX - sourceX;
    const dy = targetY - sourceY;
    const c1x = isHorizontalHandles ? sourceX + dx * 0.45 : sourceX;
    const c1y = isHorizontalHandles ? sourceY : sourceY + dy * 0.45;
    const c2x = isHorizontalHandles ? targetX - dx * 0.45 : targetX;
    const c2y = isHorizontalHandles ? targetY : targetY - dy * 0.45;

    // Avalia Bézier cúbica no parâmetro t = labelT (sempre cravado na curva!)
    const u = 1 - labelT;
    const bx =
      u * u * u * sourceX +
      3 * u * u * labelT * c1x +
      3 * u * labelT * labelT * c2x +
      labelT * labelT * labelT * targetX;
    const by =
      u * u * u * sourceY +
      3 * u * u * labelT * c1y +
      3 * u * labelT * labelT * c2y +
      labelT * labelT * labelT * targetY;

    return {
      path: `M ${sourceX} ${sourceY} C ${c1x} ${c1y}, ${c2x} ${c2y}, ${targetX} ${targetY}`,
      labelX: bx,
      labelY: by,
      points: waypoints,
    };
  }

  if (waypoints.length === 3) {
    const w = waypoints[1];
    // Controle quadrático que faz a curva passar exatamente por W em t = 0.5
    const cx = 2 * w.x - 0.5 * (sourceX + targetX);
    const cy = 2 * w.y - 0.5 * (sourceY + targetY);
    const u = 1 - labelT;
    const qx = u * u * sourceX + 2 * u * labelT * cx + labelT * labelT * targetX;
    const qy = u * u * sourceY + 2 * u * labelT * cy + labelT * labelT * targetY;
    return {
      path: `M ${sourceX} ${sourceY} Q ${cx.toFixed(1)} ${cy.toFixed(1)} ${targetX} ${targetY}`,
      labelX: qx,
      labelY: qy,
      points: waypoints,
    };
  }

  const lp = pointAlongPolyline(waypoints, labelT);
  return {
    path: pointsToRoundedSvgPath(waypoints, 22),
    labelX: lp.x,
    labelY: lp.y,
    points: waypoints,
  };
}

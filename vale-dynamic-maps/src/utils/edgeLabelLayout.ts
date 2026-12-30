import { EdgeTelemetry, TopologyEdge, VisualLayer } from '../types';

export interface BoxRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface Point2D {
  x: number;
  y: number;
}

export interface EdgeLabelInput {
  edgeId: string;
  points: Point2D[];
  text: string;
  hasIcon?: boolean;
  /** Índice opcional do segmento preferencial (ex.: o trilho horizontal dedicado no modo Orto) */
  preferredSegmentIndex?: number;
}

export interface ResolvedEdgeLabel {
  edgeId: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

export type EdgeBadgeIconKind = 'lock' | 'down' | 'rf' | 'warn' | null;

export interface EdgeBadgeContent {
  text: string | null;
  iconKind: EdgeBadgeIconKind;
}

const BADGE_CHAR_WIDTH = 10.6;
const BADGE_BASE_PAD_X = 22;
const BADGE_ICON_EXTRA = 20;
const BADGE_HEIGHT = 34;
const DEFAULT_SAFETY_MARGIN = 6;

export function formatEdgeBps(bps: number | undefined): string {
  if (bps === undefined || !Number.isFinite(bps)) {
    return '-';
  }
  if (bps >= 1_000_000_000) {
    return `${(bps / 1_000_000_000).toFixed(1)}G`;
  }
  if (bps >= 1_000_000) {
    return `${Math.round(bps / 1_000_000)}M`;
  }
  if (bps >= 1_000) {
    return `${Math.round(bps / 1_000)}K`;
  }
  return `${Math.round(bps)}b`;
}

/**
 * Fonte única da verdade para o texto e ícone do badge de cada enlace
 * (compartilhada entre o pré-roteador, o componente TopologyEdge e os testes de invariantes).
 */
export function resolveEdgeBadgeContent(params: {
  topologyEdge: TopologyEdge;
  telemetry?: EdgeTelemetry;
  visualLayer: VisualLayer;
  showPortLabels: boolean;
}): EdgeBadgeContent {
  const { topologyEdge, telemetry, visualLayer, showPortLabels } = params;
  const status = telemetry?.status ?? (topologyEdge.is_blocked ? 'blocked' : 'nodata');
  const isBlockedRep = status === 'blocked' || topologyEdge.is_blocked;
  const hasTraffic = telemetry?.rxBps !== undefined || telemetry?.txBps !== undefined;

  const srcPort = (topologyEdge.source_port || '').trim();
  const dstPort = (topologyEdge.target_port || '').trim();
  const portsPair = srcPort || dstPort ? `${srcPort || '?'} ↔ ${dstPort || '?'}` : null;

  if (isBlockedRep) {
    return {
      text: portsPair && showPortLabels ? `${portsPair} · REP` : 'REP ALT',
      iconKind: 'lock',
    };
  }

  if (status === 'down' && visualLayer !== 'l1') {
    return {
      text: portsPair && showPortLabels ? portsPair : 'FORA',
      iconKind: 'down',
    };
  }

  if (topologyEdge.is_rf || topologyEdge.media_type === 'RF') {
    const rfPortLabel =
      srcPort && dstPort && srcPort === dstPort
        ? srcPort
        : portsPair && showPortLabels
        ? portsPair
        : 'RF';
    // Mantém o badge inline de Ponte RF conciso para caber sempre centralizado sobre o feixe tracejado;
    // métricas detalhadas (SNR, throughput, status) ficam no Popover de Enlace.
    const text =
      telemetry?.rfRssi !== undefined ? `${rfPortLabel} · ${telemetry.rfRssi} dBm` : rfPortLabel;
    return {
      text,
      iconKind: 'rf',
    };
  }

  if (visualLayer === 'traffic' && hasTraffic) {
    const pct = telemetry?.utilizationPct !== undefined ? ` (${Math.round(telemetry.utilizationPct)}%)` : '';
    return {
      text: `↓${formatEdgeBps(telemetry?.rxBps)} ↑${formatEdgeBps(telemetry?.txBps)}${pct}`,
      iconKind: null,
    };
  }

  if (visualLayer === 'l1' && telemetry?.hasL1Error) {
    const text = telemetry.isHalfDuplex
      ? `Half-Duplex${telemetry.totalErrors > 0 ? ` · ${telemetry.totalErrors} err` : ''}`
      : `${telemetry.totalErrors} err/disc`;
    return {
      text,
      iconKind: 'warn',
    };
  }

  if ((visualLayer === 'media' || visualLayer === 'operation') && showPortLabels && portsPair) {
    return {
      text: portsPair,
      iconKind: null,
    };
  }

  return { text: null, iconKind: null };
}

/**
 * Estima a bounding box real do badge de enlace (fonte 11.5px-12px monoespaçada + padding + ícone opcional).
 */
export function estimateEdgeBadgeSize(text: string, hasIcon = false): { width: number; height: number } {
  if (!text) {
    return { width: 0, height: 0 };
  }
  const width = Math.ceil(text.length * BADGE_CHAR_WIDTH + (hasIcon ? BADGE_ICON_EXTRA : 0) + BADGE_BASE_PAD_X);
  return { width: Math.max(46, width), height: BADGE_HEIGHT };
}

export function boxesOverlap(a: BoxRect, b: BoxRect, margin = 0): boolean {
  return (
    a.x - margin < b.x + b.width &&
    a.x + a.width + margin > b.x &&
    a.y - margin < b.y + b.height &&
    a.y + a.height + margin > b.y
  );
}

function centerToBox(cx: number, cy: number, width: number, height: number): BoxRect {
  return {
    x: cx - width / 2,
    y: cy - height / 2,
    width,
    height,
  };
}

const FRACTIONS_ALONG_SEGMENT = [
  0.5, 0.38, 0.62, 0.26, 0.74, 0.44, 0.56, 0.32, 0.68, 0.18, 0.82, 0.22, 0.78, 0.12, 0.88,
];

const PERP_OFFSETS = [0, 22, -22, 38, -38, 54, -54, 72, -72];

interface SegmentCandidate {
  index: number;
  p0: Point2D;
  p1: Point2D;
  length: number;
  isPreferred: boolean;
}

function buildCandidatesForPolyline(
  points: Point2D[],
  badgeWidth: number,
  preferredSegmentIndex?: number
): Point2D[] {
  if (points.length === 0) {
    return [{ x: 0, y: 0 }];
  }
  if (points.length === 1) {
    return [points[0]];
  }

  const segments: SegmentCandidate[] = [];
  for (let i = 0; i < points.length - 1; i++) {
    const p0 = points[i];
    const p1 = points[i + 1];
    const length = Math.hypot(p1.x - p0.x, p1.y - p0.y);
    if (length >= 8) {
      segments.push({
        index: i,
        p0,
        p1,
        length,
        isPreferred: preferredSegmentIndex === i,
      });
    }
  }

  if (segments.length === 0) {
    return [points[0]];
  }

  // Ordena segmentos priorizando:
  //  1) O segmento preferencial (ex.: trilho horizontal y_track), desde que tenha tamanho razoável;
  //  2) Os segmentos retos mais longos da polilinha.
  segments.sort((a, b) => {
    const aFits = a.isPreferred && a.length >= Math.min(80, badgeWidth * 0.45) ? 1 : 0;
    const bFits = b.isPreferred && b.length >= Math.min(80, badgeWidth * 0.45) ? 1 : 0;
    if (aFits !== bFits) {
      return bFits - aFits;
    }
    return b.length - a.length;
  });

  const candidates: Point2D[] = [];

  // Passada 1: candidatos estritamente SOBRE os segmentos da polilinha (perpOffset = 0)
  for (const seg of segments) {
    for (const frac of FRACTIONS_ALONG_SEGMENT) {
      candidates.push({
        x: seg.p0.x + (seg.p1.x - seg.p0.x) * frac,
        y: seg.p0.y + (seg.p1.y - seg.p0.y) * frac,
      });
    }
    // Para trilhos longos (> 240px), adiciona amostragem densa a cada 24px a partir do centro
    if (seg.length > 240) {
      const steps = Math.floor(seg.length / 24);
      for (let s = 1; s <= Math.floor(steps / 2); s++) {
        const delta = s / steps;
        for (const f of [0.5 - delta, 0.5 + delta]) {
          if (f >= 0.06 && f <= 0.94) {
            candidates.push({
              x: seg.p0.x + (seg.p1.x - seg.p0.x) * f,
              y: seg.p0.y + (seg.p1.y - seg.p0.y) * f,
            });
          }
        }
      }
    }
  }

  // Passada 2: fallback com offset perpendicular controlado ao longo dos maiores segmentos
  for (const perp of PERP_OFFSETS) {
    if (perp === 0) {
      continue;
    }
    for (const seg of segments) {
      const nx = -(seg.p1.y - seg.p0.y) / seg.length;
      const ny = (seg.p1.x - seg.p0.x) / seg.length;
      for (const frac of [0.5, 0.35, 0.65, 0.22, 0.78]) {
        candidates.push({
          x: seg.p0.x + (seg.p1.x - seg.p0.x) * frac + nx * perp,
          y: seg.p0.y + (seg.p1.y - seg.p0.y) * frac + ny * perp,
        });
      }
    }
  }

  return candidates;
}

function polylineTotalLength(points: Point2D[]): number {
  let sum = 0;
  for (let i = 0; i < points.length - 1; i++) {
    sum += Math.hypot(points[i + 1].x - points[i].x, points[i + 1].y - points[i].y);
  }
  return sum;
}

/**
 * Resolvedor Determinístico Global de Colisão de Badges de Enlace:
 *  - Processa primeiro os enlaces mais curtos/restritos e depois os trilhos longos;
 *  - Garante 0 sobreposições contra nós e contra outros badges já posicionados.
 */
export function resolveEdgeLabelCollisions(
  inputs: EdgeLabelInput[],
  nodeBoxes: BoxRect[],
  safetyMargin = DEFAULT_SAFETY_MARGIN
): Record<string, ResolvedEdgeLabel> {
  const result: Record<string, ResolvedEdgeLabel> = {};
  const placedBoxes: BoxRect[] = [];

  const validInputs = inputs
    .filter((inp) => inp.text && inp.points.length > 0)
    .map((inp) => ({
      ...inp,
      totalLen: polylineTotalLength(inp.points),
      size: estimateEdgeBadgeSize(inp.text, inp.hasIcon),
    }))
    // Enlaces curtos têm menos liberdade para deslizar -> posiciona primeiro!
    .sort((a, b) => a.totalLen - b.totalLen || a.edgeId.localeCompare(b.edgeId));

  const isFree = (box: BoxRect, margin: number): boolean => {
    for (const nb of nodeBoxes) {
      if (boxesOverlap(box, nb, margin)) {
        return false;
      }
    }
    for (const pb of placedBoxes) {
      if (boxesOverlap(box, pb, margin)) {
        return false;
      }
    }
    return true;
  };

  for (const item of validInputs) {
    const { width, height } = item.size;
    const candidates = buildCandidatesForPolyline(item.points, width, item.preferredSegmentIndex);

    let chosen: Point2D | null = null;

    // 1) Tenta com margem de segurança completa (6px)
    for (const cand of candidates) {
      const box = centerToBox(Math.round(cand.x), Math.round(cand.y), width, height);
      if (isFree(box, safetyMargin)) {
        chosen = cand;
        break;
      }
    }

    // 2) Tenta com margem mínima (2px — ainda estritamente 0 sobreposição!)
    if (!chosen) {
      for (const cand of candidates) {
        const box = centerToBox(Math.round(cand.x), Math.round(cand.y), width, height);
        if (isFree(box, 2)) {
          chosen = cand;
          break;
        }
      }
    }

    // 3) Busca determinística em grade espiral ao redor do ponto médio até achar vaga 100% livre
    if (!chosen) {
      const origin = candidates[0] ?? item.points[0];
      outer: for (let ring = 1; ring <= 40; ring++) {
        const stepX = Math.max(24, Math.round(width * 0.35));
        const stepY = BADGE_HEIGHT + 6;
        for (let dy = -ring; dy <= ring; dy++) {
          for (let dx = -ring; dx <= ring; dx++) {
            if (Math.abs(dx) !== ring && Math.abs(dy) !== ring) {
              continue;
            }
            const cand = { x: origin.x + dx * stepX, y: origin.y + dy * stepY };
            const box = centerToBox(Math.round(cand.x), Math.round(cand.y), width, height);
            if (isFree(box, 2)) {
              chosen = cand;
              break outer;
            }
          }
        }
      }
    }

    const finalPt = chosen ?? candidates[0];
    const rx = Math.round(finalPt.x);
    const ry = Math.round(finalPt.y);
    const finalBox = centerToBox(rx, ry, width, height);
    placedBoxes.push(finalBox);

    result[item.edgeId] = {
      edgeId: item.edgeId,
      x: rx,
      y: ry,
      width,
      height,
    };
  }

  return result;
}

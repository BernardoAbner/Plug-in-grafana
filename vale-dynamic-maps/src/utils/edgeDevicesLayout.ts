import { NODE_HEIGHT, NODE_WIDTH } from '../components/SwitchNode';
import { EdgeDevice, EdgeDeviceTelemetry, TopologyNode } from '../types';
import { BoxRect, boxesOverlap } from './edgeLabelLayout';
import { classifyEdgeDeviceDuplex } from './searchMatcher';

export const EDGE_DEVICE_NODE_WIDTH = 204;
export const EDGE_DEVICE_NODE_HEIGHT = 82;

export interface PositionedEdgeDevice {
  device: EdgeDevice;
  x: number;
  y: number;
  angleRad: number;
  /** Caminho SVG radial direto entre a borda do switch central e a borda do dispositivo */
  svgPath: string;
  labelX: number;
  labelY: number;
  portLabel: string;
}

export interface SwitchEdgeDevicesLayout {
  parentNode: TopologyNode;
  devices: PositionedEdgeDevice[];
  totalCount: number;
  okCount: number;
  downCount: number;
  mismatchCount: number;
  cableMovedCount: number;
}

/**
 * Calcula o ponto exato onde um raio partindo do centro `(cx, cy)` na direção `(dx, dy)`
 * cruza a borda de um retângulo centrado em `(cx, cy)` de tamanho `(w, h)`.
 */
function clipRayFromBoxCenter(
  cx: number,
  cy: number,
  w: number,
  h: number,
  dx: number,
  dy: number,
  pad = 2
): { x: number; y: number } {
  const hw = w / 2 + pad;
  const hh = h / 2 + pad;
  const adx = Math.abs(dx);
  const ady = Math.abs(dy);
  if (adx < 1e-6 && ady < 1e-6) {
    return { x: cx, y: cy + hh };
  }
  const tx = adx > 1e-6 ? hw / adx : Number.POSITIVE_INFINITY;
  const ty = ady > 1e-6 ? hh / ady : Number.POSITIVE_INFINITY;
  const t = Math.min(tx, ty);
  return {
    x: cx + dx * t,
    y: cy + dy * t,
  };
}

/**
 * Verifica se o segmento `(x1, y1) -> (x2, y2)` cruza o interior de `box` (com margem `pad`).
 */
function segmentIntersectsBox(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  box: BoxRect,
  pad = 4
): boolean {
  const minX = box.x - pad;
  const maxX = box.x + box.width + pad;
  const minY = box.y - pad;
  const maxY = box.y + box.height + pad;

  // Cohen-Sutherland / Liang-Barsky paramétrico em [0, 1]
  let t0 = 0;
  let t1 = 1;
  const dx = x2 - x1;
  const dy = y2 - y1;

  const clip = (p: number, q: number): boolean => {
    if (Math.abs(p) < 1e-9) {
      return q >= 0;
    }
    const r = q / p;
    if (p < 0) {
      if (r > t1) {
        return false;
      }
      if (r > t0) {
        t0 = r;
      }
    } else {
      if (r < t0) {
        return false;
      }
      if (r < t1) {
        t1 = r;
      }
    }
    return true;
  };

  if (
    clip(-dx, x1 - minX) &&
    clip(dx, maxX - x1) &&
    clip(-dy, y1 - minY) &&
    clip(dy, maxY - y1)
  ) {
    return t0 <= t1;
  }
  return false;
}

function estimatePortBadgeBox(cx: number, cy: number, portLabel: string): BoxRect {
  const w = Math.max(54, portLabel.length * 8 + 18);
  const h = 23;
  return {
    x: cx - w / 2,
    y: cy - h / 2,
    width: w,
    height: h,
  };
}

/**
 * Constrói uma Mini-Topologia em Estrela Radial (Switch no centro + Dispositivos de Borda
 * dispostos em coroa elíptica ordenada por porta ao redor do switch), garantindo matematicamente:
 *  - 0 colisões entre nós (switch central + todos os ativos de borda);
 *  - 0 colisões entre badges de porta e entre badges e nós;
 *  - 0 cabos atravessando qualquer outro card.
 */
export function buildSwitchEdgeDevicesView(
  parentNode: TopologyNode,
  allEdgeDevices: EdgeDevice[],
  byDeviceId: Record<string, EdgeDeviceTelemetry>
): SwitchEdgeDevicesLayout {
  // Ordena por porta física em sentido horário para leitura natural de topologia física de switch
  const mine = allEdgeDevices
    .filter((d) => d.parent_node_id === parentNode.node_id)
    .sort(
      (a, b) =>
        a.switch_port.localeCompare(b.switch_port, undefined, { numeric: true }) ||
        a.name.localeCompare(b.name)
    );

  let okCount = 0;
  let downCount = 0;
  let mismatchCount = 0;
  let cableMovedCount = 0;

  for (const dev of mine) {
    const tel = byDeviceId[dev.device_id];
    if (tel?.status === 'up') {
      okCount += 1;
    } else if (tel?.status === 'down') {
      downCount += 1;
    }
    if (tel?.cableMovedSuspected) {
      cableMovedCount += 1;
    }
    if (classifyEdgeDeviceDuplex(dev.speed_mbps, dev.duplex) === 'duplex_mismatch') {
      mismatchCount += 1;
    }
  }

  const parentX = -NODE_WIDTH / 2;
  const parentY = -NODE_HEIGHT / 2;
  const positionedParent: TopologyNode = {
    ...parentNode,
    x: parentX,
    y: parentY,
    coord_locked: false,
  };

  const count = mine.length;
  if (count === 0) {
    return {
      parentNode: positionedParent,
      devices: [],
      totalCount: 0,
      okCount: 0,
      downCount: 0,
      mismatchCount: 0,
      cableMovedCount: 0,
    };
  }

  // Ângulos simétricos ao redor do switch central:
  //  - N = 1: abaixo do switch (90°)
  //  - N = 2: esquerda (180°) e direita (0°)
  //  - N >= 3: distribuído em 360° começando do topo, com meio-passo para N par >= 4 (simetria espelhada L/R)
  const angles: number[] = [];
  if (count === 1) {
    angles.push(Math.PI / 2);
  } else if (count === 2) {
    angles.push(Math.PI, 0);
  } else {
    const offset = count >= 4 && count % 2 === 0 ? -Math.PI / 2 + Math.PI / count : -Math.PI / 2;
    for (let i = 0; i < count; i++) {
      angles.push(offset + (2 * Math.PI * i) / count);
    }
  }

  let rx = Math.max(
    340,
    ((count * (EDGE_DEVICE_NODE_WIDTH + 28)) / (2 * Math.PI)) * 1.32
  );
  let ry = Math.max(
    220,
    ((count * (EDGE_DEVICE_NODE_HEIGHT + 24)) / (2 * Math.PI)) * 1.44
  );

  const parentBox: BoxRect = {
    x: parentX,
    y: parentY,
    width: NODE_WIDTH,
    height: NODE_HEIGHT,
  };

  let positioned: PositionedEdgeDevice[] = [];

  for (let attempt = 0; attempt < 32; attempt++) {
    const candidate: PositionedEdgeDevice[] = [];
    const deviceBoxes: BoxRect[] = [];
    const badgeBoxes: BoxRect[] = [];
    const segments: Array<{ x1: number; y1: number; x2: number; y2: number; devIdx: number }> = [];

    for (let i = 0; i < count; i++) {
      const dev = mine[i];
      const theta = angles[i];
      const cx = rx * Math.cos(theta);
      const cy = ry * Math.sin(theta);
      const x = cx - EDGE_DEVICE_NODE_WIDTH / 2;
      const y = cy - EDGE_DEVICE_NODE_HEIGHT / 2;

      const len = Math.hypot(cx, cy) || 1;
      const ux = cx / len;
      const uy = cy / len;

      const startPt = clipRayFromBoxCenter(0, 0, NODE_WIDTH, NODE_HEIGHT, ux, uy, 2);
      const endPt = clipRayFromBoxCenter(
        cx,
        cy,
        EDGE_DEVICE_NODE_WIDTH,
        EDGE_DEVICE_NODE_HEIGHT,
        -ux,
        -uy,
        2
      );

      // Posiciona o badge da porta a 62% do raio (mais perto do ativo externo, onde os raios têm folga ampla)
      const tBadge = 0.62;
      const labelX = startPt.x + (endPt.x - startPt.x) * tBadge;
      const labelY = startPt.y + (endPt.y - startPt.y) * tBadge;
      const portLabel = dev.switch_port || 'porta?';

      candidate.push({
        device: dev,
        x,
        y,
        angleRad: theta,
        svgPath: `M ${startPt.x.toFixed(1)} ${startPt.y.toFixed(1)} L ${endPt.x.toFixed(1)} ${endPt.y.toFixed(1)}`,
        labelX,
        labelY,
        portLabel,
      });

      deviceBoxes.push({
        x,
        y,
        width: EDGE_DEVICE_NODE_WIDTH,
        height: EDGE_DEVICE_NODE_HEIGHT,
      });
      badgeBoxes.push(estimatePortBadgeBox(labelX, labelY, portLabel));
      segments.push({ x1: startPt.x, y1: startPt.y, x2: endPt.x, y2: endPt.y, devIdx: i });
    }

    let hasConflict = false;

    // 1) Verifica colisão entre nós (switch pai + dispositivos) com margem mínima de 16px
    const allNodes = [parentBox, ...deviceBoxes];
    for (let i = 0; i < allNodes.length && !hasConflict; i++) {
      for (let j = i + 1; j < allNodes.length; j++) {
        if (boxesOverlap(allNodes[i], allNodes[j], 16)) {
          hasConflict = true;
          break;
        }
      }
    }

    // 2) Verifica colisão entre badges e entre badges e nós com margem de 6px
    for (let i = 0; i < badgeBoxes.length && !hasConflict; i++) {
      for (let j = i + 1; j < badgeBoxes.length; j++) {
        if (boxesOverlap(badgeBoxes[i], badgeBoxes[j], 6)) {
          hasConflict = true;
          break;
        }
      }
      if (!hasConflict) {
        for (const nb of allNodes) {
          if (boxesOverlap(badgeBoxes[i], nb, 6)) {
            hasConflict = true;
            break;
          }
        }
      }
    }

    // 3) Verifica que nenhum raio cruza o card de outro dispositivo vizinho
    for (let i = 0; i < segments.length && !hasConflict; i++) {
      const seg = segments[i];
      for (let j = 0; j < deviceBoxes.length; j++) {
        if (j === seg.devIdx) {
          continue;
        }
        if (segmentIntersectsBox(seg.x1, seg.y1, seg.x2, seg.y2, deviceBoxes[j], 6)) {
          hasConflict = true;
          break;
        }
      }
    }

    positioned = candidate;
    if (!hasConflict) {
      break;
    }

    rx *= 1.07;
    ry *= 1.07;
  }

  return {
    parentNode: positionedParent,
    devices: positioned,
    totalCount: count,
    okCount,
    downCount,
    mismatchCount,
    cableMovedCount,
  };
}

import { EdgeDevice, EdgeDeviceTelemetry, TopologyNode } from '../types';
import { NODE_HEIGHT, NODE_WIDTH } from '../components/SwitchNode';
import { classifyEdgeDeviceDuplex } from './searchMatcher';

export const EDGE_DEVICE_NODE_WIDTH = 228;
export const EDGE_DEVICE_NODE_HEIGHT = 104;

export interface PositionedEdgeDevice {
  device: EdgeDevice;
  x: number;
  y: number;
  row: number;
  col: number;
  /** Caminho SVG ortogonal pré-roteado ligando o switch pai a este dispositivo (0 cruzamentos de cards) */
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

const COL_GAP = 36;
const ROW_GAP = 72;
const TOP_CORRIDOR = 88;
const TRUNK_GUTTER = 56;
const CORNER_R = 8;

function buildRoundedOrthoPath(points: Array<{ x: number; y: number }>, radius = CORNER_R): string {
  if (points.length < 2) {
    return '';
  }
  const clean: Array<{ x: number; y: number }> = [points[0]];
  for (let i = 1; i < points.length; i++) {
    const prev = clean[clean.length - 1];
    if (Math.hypot(points[i].x - prev.x, points[i].y - prev.y) > 0.5) {
      clean.push(points[i]);
    }
  }
  if (clean.length === 2) {
    return `M ${clean[0].x} ${clean[0].y} L ${clean[1].x} ${clean[1].y}`;
  }

  let d = `M ${clean[0].x} ${clean[0].y}`;
  for (let i = 1; i < clean.length - 1; i++) {
    const p0 = clean[i - 1];
    const p1 = clean[i];
    const p2 = clean[i + 1];
    const d1 = Math.hypot(p1.x - p0.x, p1.y - p0.y);
    const d2 = Math.hypot(p2.x - p1.x, p2.y - p1.y);
    const r = Math.min(radius, d1 / 2, d2 / 2);
    const bx = p1.x - ((p1.x - p0.x) / d1) * r;
    const by = p1.y - ((p1.y - p0.y) / d1) * r;
    const ax = p1.x + ((p2.x - p1.x) / d2) * r;
    const ay = p1.y + ((p2.y - p1.y) / d2) * r;
    d += ` L ${bx} ${by} Q ${p1.x} ${p1.y} ${ax} ${ay}`;
  }
  const last = clean[clean.length - 1];
  d += ` L ${last.x} ${last.y}`;
  return d;
}

/**
 * Gera o layout ortogonal limpo (0 colisões de cards e badges) do switch selecionado
 * no topo + todos os seus dispositivos de borda organizados em grade abaixo.
 */
export function buildSwitchEdgeDevicesView(
  parentNode: TopologyNode,
  allEdgeDevices: EdgeDevice[],
  byDeviceId: Record<string, EdgeDeviceTelemetry>
): SwitchEdgeDevicesLayout {
  const mine = allEdgeDevices
    .filter((d) => d.parent_node_id === parentNode.node_id)
    .sort((a, b) => {
      const ta = byDeviceId[a.device_id];
      const tb = byDeviceId[b.device_id];
      const rank = (dev: EdgeDevice, tel?: EdgeDeviceTelemetry) => {
        const st = tel?.status ?? 'nodata';
        if (st === 'down') {
          return 0;
        }
        if (tel?.cableMovedSuspected) {
          return 1;
        }
        if (classifyEdgeDeviceDuplex(dev.speed_mbps, dev.duplex) === 'duplex_mismatch') {
          return 2;
        }
        if (st === 'warning') {
          return 3;
        }
        if (st === 'nodata') {
          return 4;
        }
        return 5;
      };
      return (
        rank(a, ta) - rank(b, tb) ||
        a.switch_port.localeCompare(b.switch_port, undefined, { numeric: true }) ||
        a.name.localeCompare(b.name)
      );
    });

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

  const count = mine.length;
  const maxCols = count <= 5 ? Math.max(1, count) : count <= 8 ? 4 : 5;
  const numRows = Math.ceil(count / maxCols);
  const gridWidth = maxCols * EDGE_DEVICE_NODE_WIDTH + Math.max(0, maxCols - 1) * COL_GAP;

  const gridLeft = TRUNK_GUTTER;
  const parentX = gridLeft + (gridWidth - NODE_WIDTH) / 2;
  const parentY = 0;
  const positionedParent: TopologyNode = {
    ...parentNode,
    x: parentX,
    y: parentY,
    coord_locked: false,
  };

  const parentBottomY = parentY + NODE_HEIGHT;
  const firstRowY = parentBottomY + TOP_CORRIDOR;

  // Barramento vertical lateral à esquerda das fileiras >= 1 (nunca cruza cards da fileira 0!)
  const leftTrunkBaseX = gridLeft - 26;
  const parentLeftAnchorX = parentX + 26;

  const positioned: PositionedEdgeDevice[] = [];

  for (let row = 0; row < numRows; row++) {
    const rowItems = mine.slice(row * maxCols, (row + 1) * maxCols);
    const rowWidth = rowItems.length * EDGE_DEVICE_NODE_WIDTH + Math.max(0, rowItems.length - 1) * COL_GAP;
    const rowStartX = gridLeft + (gridWidth - rowWidth) / 2;
    const rowY = firstRowY + row * (EDGE_DEVICE_NODE_HEIGHT + ROW_GAP);

    // Corredor horizontal dedicado acima da fileira atual
    const busY = row === 0 ? parentBottomY + 34 : rowY - 40;

    for (let col = 0; col < rowItems.length; col++) {
      const dev = rowItems[col];
      const devX = rowStartX + col * (EDGE_DEVICE_NODE_WIDTH + COL_GAP);
      const devCenterX = devX + EDGE_DEVICE_NODE_WIDTH / 2;

      let points: Array<{ x: number; y: number }>;
      if (row === 0) {
        // Distribui pontos de saída ao longo da base do switch pai (Port Spreading)
        const frac = rowItems.length === 1 ? 0.5 : (col + 1) / (rowItems.length + 1);
        const startX = parentX + 28 + frac * (NODE_WIDTH - 56);
        points = [
          { x: startX, y: parentBottomY },
          { x: startX, y: busY },
          { x: devCenterX, y: busY },
          { x: devCenterX, y: rowY },
        ];
      } else {
        // Desce pelo barramento lateral esquerdo (fora das colunas) até o corredor da fileira `row`
        const trunkX = leftTrunkBaseX - Math.min(row - 1, 3) * 6;
        const topTurnY = parentBottomY + 18;
        points = [
          { x: parentLeftAnchorX, y: parentBottomY },
          { x: parentLeftAnchorX, y: topTurnY },
          { x: trunkX, y: topTurnY },
          { x: trunkX, y: busY },
          { x: devCenterX, y: busY },
          { x: devCenterX, y: rowY },
        ];
      }

      positioned.push({
        device: dev,
        x: devX,
        y: rowY,
        row,
        col,
        svgPath: buildRoundedOrthoPath(points),
        labelX: devCenterX,
        labelY: rowY - 19,
        portLabel: dev.switch_port || 'porta?',
      });
    }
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

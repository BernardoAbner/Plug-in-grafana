import * as fs from 'fs';
import * as path from 'path';
import { NODE_HEIGHT, NODE_WIDTH } from '../components/SwitchNode';
import { EdgeDevice, TopologyEdge, TopologyNode } from '../types';
import { BoxRect, boxesOverlap } from './edgeLabelLayout';
import {
  buildSwitchEdgeDevicesView,
  EDGE_DEVICE_NODE_HEIGHT,
  EDGE_DEVICE_NODE_WIDTH,
} from './edgeDevicesLayout';
import { buildSimulatedTelemetry } from './telemetrySimulator';

interface RawLabDataset {
  nodes: TopologyNode[];
  edges: TopologyEdge[];
  edge_devices?: EdgeDevice[];
}

function loadLabDataset(filename: string): RawLabDataset {
  const fullPath = path.resolve(__dirname, '../../lab_casa_grafana', filename);
  return JSON.parse(fs.readFileSync(fullPath, 'utf-8')) as RawLabDataset;
}

describe('edgeDevicesLayout — Mini-Topologia em Estrela Radial por Switch', () => {
  it('arranges A07-SW04 (17 devices), A07-SW06 (20 devices) and DIST-03 (6 devices) in a 360-degree radial star around the central switch with 0 node/badge collisions', () => {
    const se01 = loadLabDataset('topology_sim-se01.json');
    const simTel = buildSimulatedTelemetry('incident_demo', se01.nodes, se01.edges, se01.edge_devices ?? [])!;

    for (const nodeId of ['SIM-SE01-A07-SW04', 'SIM-SE01-A07-SW06', 'SIM-SE01-DIST-03']) {
      const parent = se01.nodes.find((n) => n.node_id === nodeId)!;
      const layout = buildSwitchEdgeDevicesView(parent, se01.edge_devices ?? [], simTel.byDeviceId);

      expect(layout.totalCount).toBeGreaterThanOrEqual(6);
      expect(layout.devices.length).toBe(layout.totalCount);

      // Switch central posicionado exatamente no centro (0, 0) da estrela
      expect(layout.parentNode.x).toBe(-NODE_WIDTH / 2);
      expect(layout.parentNode.y).toBe(-NODE_HEIGHT / 2);

      // Dispositivos distribuídos nos 4 quadrantes ao redor do switch central (estrela real, não grade embaixo!)
      const centers = layout.devices.map((d) => ({
        cx: d.x + EDGE_DEVICE_NODE_WIDTH / 2,
        cy: d.y + EDGE_DEVICE_NODE_HEIGHT / 2,
      }));
      expect(centers.some((c) => c.cx < -100)).toBe(true);
      expect(centers.some((c) => c.cx > 100)).toBe(true);
      expect(centers.some((c) => c.cy < -100)).toBe(true);
      expect(centers.some((c) => c.cy > 100)).toBe(true);

      const nodeBoxes: BoxRect[] = [
        {
          x: layout.parentNode.x,
          y: layout.parentNode.y,
          width: NODE_WIDTH,
          height: NODE_HEIGHT,
        },
        ...layout.devices.map((d) => ({
          x: d.x,
          y: d.y,
          width: EDGE_DEVICE_NODE_WIDTH,
          height: EDGE_DEVICE_NODE_HEIGHT,
        })),
      ];

      // 0 colisões entre nós
      for (let i = 0; i < nodeBoxes.length; i++) {
        for (let j = i + 1; j < nodeBoxes.length; j++) {
          expect(boxesOverlap(nodeBoxes[i], nodeBoxes[j], 0)).toBe(false);
        }
      }

      // 0 colisões entre badges de porta e entre badges e nós
      const badgeBoxes: BoxRect[] = layout.devices.map((d) => {
        expect(d.svgPath.startsWith('M ')).toBe(true);
        const w = Math.max(54, d.portLabel.length * 8 + 18);
        const h = 23;
        return {
          x: d.labelX - w / 2,
          y: d.labelY - h / 2,
          width: w,
          height: h,
        };
      });

      for (let i = 0; i < badgeBoxes.length; i++) {
        for (let j = i + 1; j < badgeBoxes.length; j++) {
          expect(boxesOverlap(badgeBoxes[i], badgeBoxes[j], 0)).toBe(false);
        }
        for (const nb of nodeBoxes) {
          expect(boxesOverlap(badgeBoxes[i], nb, 0)).toBe(false);
        }
      }
    }
  });
});

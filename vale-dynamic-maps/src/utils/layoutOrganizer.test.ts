import { NODE_HEIGHT, NODE_WIDTH } from '../components/SwitchNode';
import { TopologyEdge, TopologyNode } from '../types';
import {
  computeOrthogonalEdgeSlots,
  computeStructuredTopologyLayout,
  organizeHierarchyPositions,
  RF_LINK_GAP_X,
  RING_COL_GAP,
  RING_ROW_GAP,
} from './layoutOrganizer';

function makeNode(
  id: string,
  role: string,
  x: number,
  y: number,
  locked = false,
  ringId?: string
): TopologyNode {
  return {
    node_id: id,
    hostname: id,
    label: id,
    ip: '10.0.0.1',
    ring_id: ringId ?? (role === 'core' ? 'CORE' : role === 'distribution' ? 'DIST' : 'ANEL-01'),
    role,
    x,
    y,
    coord_locked: locked,
    review_status: 'confirmed',
    vendor_model: 'Cisco',
    is_ring_aggregator: role !== 'access',
    drill_target_sala: '',
  };
}

function makeEdge(id: string, src: string, dst: string, isRf = false): TopologyEdge {
  return {
    edge_id: id,
    source_id: src,
    target_id: dst,
    source_port: isRf ? 'RF1' : 'Gi1/0/1',
    target_port: isRf ? 'RF1' : 'Gi1/0/2',
    ring_id: isRf ? 'RF-LINK' : 'ANEL-01',
    speed_mbps: 1000,
    media_type: isRf ? 'RF' : 'FO_Multimodo_1Gb',
    is_rf: isRf,
    is_blocked: false,
    review_status: 'confirmed',
  };
}

describe('layoutOrganizer', () => {
  it('centers unlocked CORE and DIST symmetrically while preserving coord_locked nodes', () => {
    const nodes = [
      makeNode('CORE-1', 'core', 200, 80, false),
      makeNode('DIST-1', 'distribution', 100, 320, false),
      makeNode('DIST-2', 'distribution', 300, 320, false),
      makeNode('SW-LEFT', 'access', 100, 580, false),
      makeNode('SW-RIGHT', 'access', 1900, 580, false),
    ];

    const organized = organizeHierarchyPositions(nodes, true);
    const core = organized.find((n) => n.node_id === 'CORE-1')!;
    expect(core.x).toBe(1000);

    const lockedNodes = nodes.map((n) => (n.node_id === 'CORE-1' ? { ...n, coord_locked: true } : n));
    const organizedLocked = organizeHierarchyPositions(lockedNodes, true);
    expect(organizedLocked.find((n) => n.node_id === 'CORE-1')!.x).toBe(200);
  });

  it('structures 2-column rings with calibrated horizontal/vertical gaps and respects coord_locked', () => {
    const nodes = [
      makeNode('CORE-1', 'core', 900, 80, true),
      makeNode('DIST-1', 'distribution', 200, 320),
      makeNode('A01-SW01', 'access', 100, 580, false, 'ANEL-01'),
      makeNode('A01-SW02', 'access', 100, 620, false, 'ANEL-01'),
      makeNode('A01-SW03', 'access', 150, 580, false, 'ANEL-01'),
      makeNode('A01-SW04', 'access', 150, 620, false, 'ANEL-01'),
    ];
    const edges = [
      makeEdge('E0', 'CORE-1', 'DIST-1'),
      makeEdge('E1', 'DIST-1', 'A01-SW01'),
      makeEdge('E2', 'A01-SW01', 'A01-SW02'),
      makeEdge('E3', 'A01-SW02', 'A01-SW04'),
      makeEdge('E4', 'A01-SW04', 'A01-SW03'),
      makeEdge('E5', 'A01-SW03', 'DIST-1'),
    ];

    const laidOut = computeStructuredTopologyLayout(nodes, edges, {
      cardWidth: NODE_WIDTH,
      cardHeight: NODE_HEIGHT,
    });
    const byId = new Map(laidOut.map((n) => [n.node_id, n]));

    // Locked CORE-1 preserves exact (x, y)
    expect(byId.get('CORE-1')!.x).toBe(900);
    expect(byId.get('CORE-1')!.y).toBe(80);

    // Column gap inside ring adapts >= RING_COL_GAP so wide port badges (Gi1/0/1 <-> Gi1/0/2) fit cleanly
    const sw1 = byId.get('A01-SW01')!;
    const sw3 = byId.get('A01-SW03')!;
    expect(Math.abs(sw3.x - sw1.x) - NODE_WIDTH).toBeGreaterThanOrEqual(RING_COL_GAP);

    // Row gap inside ring equals RING_ROW_GAP
    const sw2 = byId.get('A01-SW02')!;
    expect(sw2.y - (sw1.y + NODE_HEIGHT)).toBe(RING_ROW_GAP);
  });

  it('aligns RF bridge pairs horizontally on identical Y with >= 220px gap', () => {
    const nodes = [
      makeNode('CORE-1', 'core', 500, 80),
      makeNode('RAD-BASE', 'radio', 300, 220, false, 'RF-LINK'),
      makeNode('RAD-REM', 'radio', 600, 290, false, 'RF-LINK'),
      makeNode('DIST-1', 'distribution', 500, 450),
    ];
    const edges = [
      makeEdge('E1', 'CORE-1', 'RAD-BASE', false),
      makeEdge('E2', 'RAD-BASE', 'RAD-REM', true),
      makeEdge('E3', 'RAD-REM', 'DIST-1', false),
    ];

    const laidOut = computeStructuredTopologyLayout(nodes, edges, {
      cardWidth: NODE_WIDTH,
      cardHeight: NODE_HEIGHT,
    });
    const byId = new Map(laidOut.map((n) => [n.node_id, n]));
    const base = byId.get('RAD-BASE')!;
    const rem = byId.get('RAD-REM')!;

    expect(base.y).toBe(rem.y);
    expect(rem.x - (base.x + NODE_WIDTH)).toBe(RF_LINK_GAP_X);
    expect(rem.x - (base.x + NODE_WIDTH)).toBeGreaterThanOrEqual(220);
  });

  it('keeps port badges strictly on each edge line while avoiding collisions via parametric labelT', () => {
    const nodes = [
      makeNode('DIST-1', 'distribution', 800, 320),
      makeNode('SW-1', 'access', 300, 620),
      makeNode('SW-2', 'access', 520, 620),
      makeNode('SW-3', 'access', 740, 620),
      makeNode('SW-4', 'access', 960, 620),
    ];
    const edges = [
      makeEdge('E1', 'DIST-1', 'SW-1'),
      makeEdge('E2', 'DIST-1', 'SW-2'),
      makeEdge('E3', 'DIST-1', 'SW-3'),
      makeEdge('E4', 'DIST-1', 'SW-4'),
    ];

    const slots = computeOrthogonalEdgeSlots(nodes, edges);
    for (const e of edges) {
      expect(slots[e.edge_id].labelT).toBeGreaterThanOrEqual(0.22);
      expect(slots[e.edge_id].labelT).toBeLessThanOrEqual(0.78);
    }
  });

  it('places Star / Ramais groups on a single horizontal row (row=0) and Cascade groups vertically beneath their uplink', () => {
    const nodes = [
      makeNode('CORE-1', 'core', 800, 80),
      makeNode('R01-SW01', 'access', 100, 500, false, 'RAMAIS-01'),
      makeNode('R01-SW02', 'access', 100, 700, false, 'RAMAIS-01'),
      makeNode('R01-SW03', 'access', 300, 500, false, 'RAMAIS-01'),
      makeNode('R01-SW04', 'access', 300, 700, false, 'RAMAIS-01'),
      makeNode('C01-SW01', 'access', 700, 500, false, 'CASCATA-01'),
      makeNode('C01-SW02', 'access', 700, 650, false, 'CASCATA-01'),
      makeNode('C01-SW03', 'access', 700, 800, false, 'CASCATA-01'),
    ];
    const edges = [
      // 4 ramais independentes em estrela direto no CORE-1 (0 enlaces internos entre si)
      makeEdge('ER1', 'CORE-1', 'R01-SW01'),
      makeEdge('ER2', 'CORE-1', 'R01-SW02'),
      makeEdge('ER3', 'CORE-1', 'R01-SW03'),
      makeEdge('ER4', 'CORE-1', 'R01-SW04'),
      // Cascata linear de 3 switches onde apenas C01-SW01 recebe uplink do CORE-1
      makeEdge('EC1', 'CORE-1', 'C01-SW01'),
      makeEdge('EC2', 'C01-SW01', 'C01-SW02'),
      makeEdge('EC3', 'C01-SW02', 'C01-SW03'),
    ];

    const laidOut = computeStructuredTopologyLayout(nodes, edges, {
      cardWidth: NODE_WIDTH,
      cardHeight: NODE_HEIGHT,
    });

    const ramais = laidOut.filter((n) => n.ring_id === 'RAMAIS-01');
    // Todos os 4 ramais devem ficar exatamente na mesma linha horizontal Y (sem empilhar em 2 andares)
    expect(new Set(ramais.map((n) => n.y)).size).toBe(1);
    expect(new Set(ramais.map((n) => n.x)).size).toBe(4);

    // Na cascata linear de 3 switches, C01-SW01 fica no topo (row 0) e os filhos descem alinhados na mesma coluna X
    const c1 = laidOut.find((n) => n.node_id === 'C01-SW01')!;
    const c2 = laidOut.find((n) => n.node_id === 'C01-SW02')!;
    const c3 = laidOut.find((n) => n.node_id === 'C01-SW03')!;
    expect(c1.x).toBe(c2.x);
    expect(c2.x).toBe(c3.x);
    expect(c1.y).toBeLessThan(c2.y);
    expect(c2.y).toBeLessThan(c3.y);
  });
});

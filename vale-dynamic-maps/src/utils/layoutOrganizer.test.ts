import { TopologyEdge, TopologyNode } from '../types';
import { computeOrthogonalEdgeSlots, organizeHierarchyPositions } from './layoutOrganizer';

function makeNode(id: string, role: string, x: number, y: number, locked = false): TopologyNode {
  return {
    node_id: id,
    hostname: id,
    label: id,
    ip: '10.0.0.1',
    ring_id: role === 'core' ? 'CORE' : role === 'distribution' ? 'DIST' : 'ANEL-01',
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

function makeEdge(id: string, src: string, dst: string): TopologyEdge {
  return {
    edge_id: id,
    source_id: src,
    target_id: dst,
    source_port: 'Gi1/1',
    target_port: 'Gi1/2',
    ring_id: 'ANEL-01',
    speed_mbps: 1000,
    media_type: 'FO_Multimodo_1Gb',
    is_rf: false,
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

    // Respeita coord_locked: true
    const lockedNodes = nodes.map((n) => (n.node_id === 'CORE-1' ? { ...n, coord_locked: true } : n));
    const organizedLocked = organizeHierarchyPositions(lockedNodes, true);
    expect(organizedLocked.find((n) => n.node_id === 'CORE-1')!.x).toBe(200);
  });

  it('separates edge labels in 2D so badges do not stack on top of each other', () => {
    const nodes = [
      makeNode('DIST-1', 'distribution', 800, 320),
      makeNode('SW-1', 'access', 300, 580),
      makeNode('SW-2', 'access', 600, 580),
      makeNode('SW-3', 'access', 900, 580),
      makeNode('SW-4', 'access', 1200, 580),
    ];
    const edges = [
      makeEdge('E1', 'DIST-1', 'SW-1'),
      makeEdge('E2', 'DIST-1', 'SW-2'),
      makeEdge('E3', 'DIST-1', 'SW-3'),
      makeEdge('E4', 'DIST-1', 'SW-4'),
    ];

    const slots = computeOrthogonalEdgeSlots(nodes, edges);
    const labels = Object.values(slots);

    for (let i = 0; i < labels.length; i++) {
      for (let j = i + 1; j < labels.length; j++) {
        const dx = Math.abs((labels[i].labelX ?? 0) - (labels[j].labelX ?? 0));
        const dy = Math.abs((labels[i].labelY ?? 0) - (labels[j].labelY ?? 0));
        expect(dx >= 100 || dy >= 22).toBe(true);
      }
    }
  });
});

import { TopologyEdge, TopologyNode } from '../types';
import { buildCircularRingView } from './ringLayout';

function makeNode(id: string, ring: string, role: string, x = 0, y = 0): TopologyNode {
  return {
    node_id: id,
    hostname: id,
    label: id,
    ip: '10.250.10.1',
    ring_id: ring,
    role,
    x,
    y,
    coord_locked: false,
    review_status: 'confirmed',
    vendor_model: 'Cisco',
    is_ring_aggregator: role !== 'access',
    drill_target_sala: '',
  };
}

function makeEdge(id: string, src: string, dst: string, ring: string): TopologyEdge {
  return {
    edge_id: id,
    source_id: src,
    target_id: dst,
    source_port: 'Gi1/1',
    target_port: 'Gi1/2',
    ring_id: ring,
    speed_mbps: 1000,
    media_type: 'FO_Multimodo_1Gb',
    is_rf: false,
    is_blocked: false,
    review_status: 'confirmed',
  };
}

describe('ringLayout v2', () => {
  it('renders genuine redundant rings in circular layout Mode', () => {
    const nodes = [
      makeNode('DIST-1', 'DIST', 'distribution', 200, 200),
      makeNode('A01-SW1', 'ANEL-01', 'access', 100, 400),
      makeNode('A01-SW2', 'ANEL-01', 'access', 100, 600),
      makeNode('A01-SW3', 'ANEL-01', 'access', 300, 400),
    ];
    const edges = [
      makeEdge('E1', 'DIST-1', 'A01-SW1', 'ANEL-01'),
      makeEdge('E2', 'A01-SW1', 'A01-SW2', 'ANEL-01'),
      makeEdge('E3', 'A01-SW2', 'A01-SW3', 'ANEL-01'),
      makeEdge('E4', 'A01-SW3', 'DIST-1', 'ANEL-01'),
    ];

    const view = buildCircularRingView('ANEL-01', nodes, edges);
    expect(view.isRedundantRing).toBe(true);
    expect(view.layoutMode).toBe('ring');
    expect(view.nodes).toHaveLength(4);
  });

  it('renders non-redundant radial groups (ANEL-06) in honest radial tree layout instead of fake circle', () => {
    const nodes = [
      makeNode('DIST-3', 'DIST', 'distribution', 500, 320),
      makeNode('A06-SW1', 'ANEL-06', 'access', 2400, 580),
      makeNode('A06-SW2', 'ANEL-06', 'access', 2400, 770),
    ];
    const edges = [
      makeEdge('LNK-22', 'DIST-3', 'A06-SW1', 'ANEL-06'),
      makeEdge('LNK-23', 'DIST-3', 'A06-SW2', 'ANEL-06'),
    ];

    const view = buildCircularRingView('ANEL-06', nodes, edges);
    expect(view.isRedundantRing).toBe(false);
    expect(view.layoutMode).toBe('tree');
    // DIST-3 no topo (y=120) e A06-SW1 / A06-SW2 lado a lado abaixo (y=350)
    const dist = view.nodes.find((n) => n.node_id === 'DIST-3')!;
    const sw1 = view.nodes.find((n) => n.node_id === 'A06-SW1')!;
    const sw2 = view.nodes.find((n) => n.node_id === 'A06-SW2')!;
    expect(dist.y).toBeLessThan(sw1.y);
    expect(sw1.y).toBe(sw2.y);
    expect(sw1.x).not.toBe(sw2.x);
  });
});

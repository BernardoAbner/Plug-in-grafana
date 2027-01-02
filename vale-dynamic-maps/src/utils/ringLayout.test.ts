import { NODE_HEIGHT, NODE_WIDTH } from '../components/SwitchNode';
import { TopologyEdge, TopologyNode } from '../types';
import { boxesOverlap } from './edgeLabelLayout';
import { analyzeTopologyGraph } from './graphIntelligence';
import { buildCircularRingView } from './ringLayout';
import { sanitizePhysicalPortLabel } from './topologyParser';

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

  it('closes dual-homed rings automatically via upstream CORE (no open horseshoe) and detects backbone break as Open Ring', () => {
    // Espelha exatamente SIM-SE09 ANEL-05: DIST-05 e DIST-06 fecham o anel passando pelo CORE-01
    const nodes = [
      makeNode('CORE-01', 'CORE', 'core', 500, 80),
      makeNode('DIST-05', 'DIST', 'distribution', 300, 260),
      makeNode('DIST-06', 'DIST', 'distribution', 700, 260),
      makeNode('A05-SW01', 'ANEL-05', 'access', 300, 480),
      makeNode('A05-SW02', 'ANEL-05', 'access', 300, 650),
      makeNode('A05-SW03', 'ANEL-05', 'access', 700, 480),
    ];
    const edges = [
      makeEdge('B1', 'CORE-01', 'DIST-05', 'BACKBONE'),
      makeEdge('B2', 'CORE-01', 'DIST-06', 'BACKBONE'),
      makeEdge('R1', 'DIST-05', 'A05-SW01', 'ANEL-05'),
      makeEdge('R2', 'A05-SW01', 'A05-SW02', 'ANEL-05'),
      makeEdge('R3', 'A05-SW02', 'A05-SW03', 'ANEL-05'),
      makeEdge('R4', 'A05-SW03', 'DIST-06', 'ANEL-05'),
    ];

    const view = buildCircularRingView('ANEL-05', nodes, edges);
    expect(view.isRedundantRing).toBe(true);
    // CORE-01 deve estar incluído no círculo para fechar DIST-05 <-> CORE-01 <-> DIST-06!
    expect(view.nodes.some((n) => n.node_id === 'CORE-01')).toBe(true);
    expect(view.edges.some((e) => e.edge_id === 'B1')).toBe(true);
    expect(view.edges.some((e) => e.edge_id === 'B2')).toBe(true);

    // E se o enlace de backbone B1 (CORE-01 <-> DIST-05) cair, o anel DEVE ser detectado como ABERTO!
    const byNodeUp = Object.fromEntries(nodes.map((n) => [n.node_id, { status: 'up' as const, ports: {} }]));
    const byEdgeAllUp = Object.fromEntries(
      edges.map((e) => [e.edge_id, { status: 'up' as const, hasL1Error: false, isHalfDuplex: false, totalErrors: 0 }])
    );
    expect(analyzeTopologyGraph(nodes, edges, byNodeUp, byEdgeAllUp).openRingIds.has('ANEL-05')).toBe(false);

    const byEdgeBackboneBroken = {
      ...byEdgeAllUp,
      B1: { status: 'down' as const, hasL1Error: false, isHalfDuplex: false, totalErrors: 0 },
    };
    expect(
      analyzeTopologyGraph(nodes, edges, byNodeUp, byEdgeBackboneBroken).openRingIds.has('ANEL-05')
    ).toBe(true);
  });

  it('projects spurs radially OUTSIDE the ring perimeter (MQ10 ANEL-01) and decomposes figure-8 multi-rings cleanly (SE09 ANEL-02)', () => {
    // 1) Anel com cauda (spur): DIST-01 -> SW01 -> SW02 -> SW03 -> DIST-01 + cauda SW03 -> SW04 -> SW05
    const spurNodes = [
      makeNode('DIST-01', 'DIST', 'distribution'),
      makeNode('SW01', 'ANEL-01', 'access'),
      makeNode('SW02', 'ANEL-01', 'access'),
      makeNode('SW03', 'ANEL-01', 'access'),
      makeNode('SW04', 'ANEL-01', 'access'),
      makeNode('SW05', 'ANEL-01', 'access'),
    ];
    const spurEdges = [
      makeEdge('E1', 'DIST-01', 'SW01', 'ANEL-01'),
      makeEdge('E2', 'SW01', 'SW02', 'ANEL-01'),
      makeEdge('E3', 'SW02', 'SW03', 'ANEL-01'),
      makeEdge('E4', 'SW03', 'DIST-01', 'ANEL-01'),
      makeEdge('ES1', 'SW03', 'SW04', 'ANEL-01'),
      makeEdge('ES2', 'SW04', 'SW05', 'ANEL-01'),
    ];

    const spurView = buildCircularRingView('ANEL-01', spurNodes, spurEdges);
    expect(spurView.isRedundantRing).toBe(true);
    expect(spurView.cycleMemberCount).toBe(3);
    expect(spurView.spurMemberCount).toBe(2);

    const cycleMembers = spurView.nodes.filter((n) => ['DIST-01', 'SW01', 'SW02', 'SW03'].includes(n.node_id));
    const cx = cycleMembers.reduce((s, n) => s + n.x, 0) / cycleMembers.length;
    const cy = cycleMembers.reduce((s, n) => s + n.y, 0) / cycleMembers.length;
    const sw3 = spurView.nodes.find((n) => n.node_id === 'SW03')!;
    const sw4 = spurView.nodes.find((n) => n.node_id === 'SW04')!;
    const sw5 = spurView.nodes.find((n) => n.node_id === 'SW05')!;
    expect(Math.hypot(sw4.x - cx, sw4.y - cy)).toBeGreaterThan(Math.hypot(sw3.x - cx, sw3.y - cy));
    expect(Math.hypot(sw5.x - cx, sw5.y - cy)).toBeGreaterThan(Math.hypot(sw4.x - cx, sw4.y - cy));

    // 2) Figura-8 (2 sub-anéis acoplados no hub SW01) -> multi_ring com 0 colisões de cards
    const fig8Nodes = [
      makeNode('DIST-01', 'DIST', 'distribution'),
      makeNode('SW01', 'ANEL-02', 'access'),
      makeNode('SW02', 'ANEL-02', 'access'),
      makeNode('SW03', 'ANEL-02', 'access'),
      makeNode('SW04', 'ANEL-02', 'access'),
      makeNode('SW05', 'ANEL-02', 'access'),
    ];
    const fig8Edges = [
      makeEdge('F1', 'DIST-01', 'SW01', 'ANEL-02'),
      makeEdge('F2', 'SW01', 'SW02', 'ANEL-02'),
      makeEdge('F3', 'SW02', 'SW03', 'ANEL-02'),
      makeEdge('F4', 'SW03', 'DIST-01', 'ANEL-02'),
      makeEdge('F5', 'SW01', 'SW04', 'ANEL-02'),
      makeEdge('F6', 'SW04', 'SW05', 'ANEL-02'),
      makeEdge('F7', 'SW05', 'SW01', 'ANEL-02'),
    ];
    const fig8View = buildCircularRingView('ANEL-02', fig8Nodes, fig8Edges);
    expect(fig8View.layoutMode).toBe('multi_ring');
    expect(fig8View.cycleCount).toBe(2);
    for (let i = 0; i < fig8View.nodes.length; i++) {
      for (let j = i + 1; j < fig8View.nodes.length; j++) {
        const bi = { x: fig8View.nodes[i].x, y: fig8View.nodes[i].y, width: NODE_WIDTH, height: NODE_HEIGHT };
        const bj = { x: fig8View.nodes[j].x, y: fig8View.nodes[j].y, width: NODE_WIDTH, height: NODE_HEIGHT };
        expect(boxesOverlap(bi, bj, 0)).toBe(false);
      }
    }

    // 3) Sanitização defensiva de portas contra vazamento de ifAlias / description do exportador
    expect(sanitizePhysicalPortLabel('DOWN')).toBe('');
    expect(sanitizePhysicalPortLabel('UP::TU-VV05-PNSWC01::10.40.25.51')).toBe('');
    expect(sanitizePhysicalPortLabel('TU-RC02A-GISWC03')).toBe('');
    expect(sanitizePhysicalPortLabel('Gi1/0/12')).toBe('Gi1/0/12');
    expect(sanitizePhysicalPortLabel('2x Gi0/1..2')).toBe('2x Gi0/1..2');
    expect(sanitizePhysicalPortLabel('RF1')).toBe('RF1');
  });
});

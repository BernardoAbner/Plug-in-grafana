import { EdgeTelemetry, SwitchTelemetry, TopologyEdge, TopologyNode } from '../types';
import { analyzeTopologyGraph, checkRingStructuralRedundancy, computeFocusSet } from './graphIntelligence';

function makeNode(id: string, ring: string, role: string): TopologyNode {
  return {
    node_id: id,
    hostname: id,
    label: id,
    ip: '10.0.0.1',
    ring_id: ring,
    role,
    x: 0,
    y: 0,
    coord_locked: false,
    review_status: 'confirmed',
    vendor_model: 'Cisco',
    is_ring_aggregator: role === 'distribution',
    drill_target_sala: '',
  };
}

function makeEdge(id: string, src: string, dst: string, ring: string, isBlocked = false): TopologyEdge {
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
    is_blocked: isBlocked,
    review_status: 'confirmed',
  };
}

describe('graphIntelligence v2', () => {
  const nodes: TopologyNode[] = [
    makeNode('CORE-1', 'CORE', 'core'),
    makeNode('DIST-1', 'DIST', 'distribution'),
    makeNode('SW-1', 'ANEL-01', 'access'),
    makeNode('SW-2', 'ANEL-01', 'access'),
    makeNode('DIST-2', 'DIST', 'distribution'),
    makeNode('A06-SW1', 'ANEL-06', 'access'),
    makeNode('A06-SW2', 'ANEL-06', 'access'),
  ];

  // ANEL-01 é fechado (DIST-1 <-> SW-1 <-> SW-2 <-> DIST-1); ANEL-06 é radial sem enlace entre A06-SW1 e A06-SW2
  const edges: TopologyEdge[] = [
    makeEdge('E1', 'CORE-1', 'DIST-1', 'DIST'),
    makeEdge('E2', 'DIST-1', 'SW-1', 'ANEL-01'),
    makeEdge('E3', 'SW-1', 'SW-2', 'ANEL-01'),
    makeEdge('E4', 'SW-2', 'DIST-1', 'ANEL-01', true), // REP ALT
    makeEdge('E5', 'CORE-1', 'DIST-2', 'DIST'),
    makeEdge('E6', 'DIST-2', 'A06-SW1', 'ANEL-06'),
    makeEdge('E7', 'DIST-2', 'A06-SW2', 'ANEL-06'),
  ];

  it('distinguishes genuine redundant rings (ANEL-01) from radial non-redundant groups (ANEL-06)', () => {
    expect(checkRingStructuralRedundancy('ANEL-01', nodes, edges)).toBe(true);
    expect(checkRingStructuralRedundancy('ANEL-06', nodes, edges)).toBe(false);
  });

  it('identifies Probable Cause vs Impacted downstream nodes and groups them into a single incident', () => {
    const byNodeId: Record<string, SwitchTelemetry> = {
      'CORE-1': { status: 'up', ports: {} },
      'DIST-1': { status: 'down', ports: {} },
      'SW-1': { status: 'down', ports: {} },
      'SW-2': { status: 'down', ports: {} },
      'DIST-2': { status: 'up', ports: {} },
      'A06-SW1': { status: 'up', ports: {} },
      'A06-SW2': { status: 'up', ports: {} },
    };
    const byEdgeId: Record<string, EdgeTelemetry> = {};

    const analysis = analyzeTopologyGraph(nodes, edges, byNodeId, byEdgeId);
    expect(analysis.probableCauseMap['DIST-1']).toBe(2);
    expect(analysis.impactedByMap['SW-1']).toBe('DIST-1');
    expect(analysis.impactedByMap['SW-2']).toBe('DIST-1');
    expect(analysis.noRedundancyRingIds.has('ANEL-06')).toBe(true);
    expect(analysis.repAltPortsByNode['SW-2']).toContain('Gi1/1');

    // 3 switches caídos viram 1 único incidente agrupado por causa provável!
    const outages = analysis.incidents.filter((i) => i.category === 'outage');
    expect(outages).toHaveLength(1);
    expect(outages[0].affectedSwitches).toBe(3);
  });

  it('detects Open Ring and computes 2nd-failure isolation prediction', () => {
    const byNodeId: Record<string, SwitchTelemetry> = {
      'CORE-1': { status: 'up', ports: {} },
      'DIST-1': { status: 'up', ports: {} },
      'SW-1': { status: 'up', ports: {} },
      'SW-2': { status: 'up', ports: {} },
      'DIST-2': { status: 'up', ports: {} },
      'A06-SW1': { status: 'up', ports: {} },
      'A06-SW2': { status: 'up', ports: {} },
    };
    const byEdgeId: Record<string, EdgeTelemetry> = {
      E2: { status: 'down', hasL1Error: false, isHalfDuplex: false, totalErrors: 0 },
      E4: { status: 'blocked', hasL1Error: false, isHalfDuplex: false, totalErrors: 0 },
    };

    const analysis = analyzeTopologyGraph(nodes, edges, byNodeId, byEdgeId);
    expect(analysis.openRingIds.has('ANEL-01')).toBe(true);
    expect(analysis.openRingRisks['ANEL-01']).toBeDefined();
    expect(analysis.openRingRisks['ANEL-01'].maxIsolatedSwitches).toBe(2);
  });

  it('computes Focus Mode set correctly', () => {
    const focus = computeFocusSet('SW-1', nodes, edges);
    expect(focus.nodeIds.has('CORE-1')).toBe(true);
    expect(focus.nodeIds.has('A06-SW1')).toBe(false);
  });
});

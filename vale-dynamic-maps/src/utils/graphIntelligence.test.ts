import { EdgeTelemetry, SwitchTelemetry, TopologyEdge, TopologyNode } from '../types';
import { analyzeTopologyGraph, computeFocusSet } from './graphIntelligence';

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

describe('graphIntelligence', () => {
  const nodes: TopologyNode[] = [
    makeNode('CORE-1', 'CORE', 'core'),
    makeNode('DIST-1', 'DIST', 'distribution'),
    makeNode('SW-1', 'ANEL-01', 'access'),
    makeNode('SW-2', 'ANEL-01', 'access'),
    makeNode('DIST-2', 'DIST', 'distribution'),
    makeNode('SW-3', 'ANEL-02', 'access'),
  ];

  const edges: TopologyEdge[] = [
    makeEdge('E1', 'CORE-1', 'DIST-1', 'DIST'),
    makeEdge('E2', 'DIST-1', 'SW-1', 'ANEL-01'),
    makeEdge('E3', 'SW-1', 'SW-2', 'ANEL-01'),
    makeEdge('E4', 'SW-2', 'DIST-1', 'ANEL-01', true), // REP ALT
    makeEdge('E5', 'CORE-1', 'DIST-2', 'DIST'),
    makeEdge('E6', 'DIST-2', 'SW-3', 'ANEL-02'),
  ];

  it('identifies Root Cause vs Impacted downstream nodes via BFS', () => {
    const byNodeId: Record<string, SwitchTelemetry> = {
      'CORE-1': { status: 'up', ports: {} },
      'DIST-1': { status: 'down', ports: {} },
      'SW-1': { status: 'down', ports: {} },
      'SW-2': { status: 'down', ports: {} },
      'DIST-2': { status: 'up', ports: {} },
      'SW-3': { status: 'up', ports: {} },
    };
    const byEdgeId: Record<string, EdgeTelemetry> = {};

    const analysis = analyzeTopologyGraph(nodes, edges, byNodeId, byEdgeId);
    expect(analysis.rootCauseMap['DIST-1']).toBe(2);
    expect(analysis.impactedByMap['SW-1']).toBe('DIST-1');
    expect(analysis.impactedByMap['SW-2']).toBe('DIST-1');
    expect(analysis.rootCauseMap['SW-1']).toBeUndefined();
  });

  it('detects Open Ring (SPOF) when 1 active ring link drops even with all switches UP', () => {
    const byNodeId: Record<string, SwitchTelemetry> = {
      'CORE-1': { status: 'up', ports: {} },
      'DIST-1': { status: 'up', ports: {} },
      'SW-1': { status: 'up', ports: {} },
      'SW-2': { status: 'up', ports: {} },
      'DIST-2': { status: 'up', ports: {} },
      'SW-3': { status: 'up', ports: {} },
    };
    const byEdgeId: Record<string, EdgeTelemetry> = {
      E2: { status: 'down', hasL1Error: false, isHalfDuplex: false, totalErrors: 0 },
      E4: { status: 'blocked', hasL1Error: false, isHalfDuplex: false, totalErrors: 0 },
    };

    const analysis = analyzeTopologyGraph(nodes, edges, byNodeId, byEdgeId);
    expect(analysis.openRingIds.has('ANEL-01')).toBe(true);
    expect(analysis.openRingIds.has('ANEL-02')).toBe(false);
  });

  it('computes Focus Mode set with upstream path to Core and downstream dependents, excluding unrelated rings', () => {
    const focus = computeFocusSet('SW-1', nodes, edges);
    expect(focus.nodeIds.has('SW-1')).toBe(true);
    expect(focus.nodeIds.has('DIST-1')).toBe(true);
    expect(focus.nodeIds.has('CORE-1')).toBe(true);
    expect(focus.nodeIds.has('SW-2')).toBe(true);
    expect(focus.nodeIds.has('DIST-2')).toBe(false);
    expect(focus.nodeIds.has('SW-3')).toBe(false);
    expect(focus.edgeIds.has('E1')).toBe(true);
    expect(focus.edgeIds.has('E2')).toBe(true);
    expect(focus.edgeIds.has('E6')).toBe(false);
  });
});

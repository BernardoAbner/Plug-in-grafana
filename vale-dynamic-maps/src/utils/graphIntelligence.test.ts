import * as fs from 'fs';
import * as path from 'path';
import { EdgeDevice, EdgeTelemetry, SwitchTelemetry, TopologyEdge, TopologyNode } from '../types';
import {
  analyzeRingStructure,
  analyzeTopologyGraph,
  checkRingStructuralRedundancy,
  computeFocusSet,
  isAccessRingGroup,
} from './graphIntelligence';
import { buildSimulatedTelemetry } from './telemetrySimulator';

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
    makeNode('SW-3', 'ANEL-01', 'access'),
    makeNode('DIST-2', 'DIST', 'distribution'),
    makeNode('A06-SW1', 'ANEL-06', 'access'),
    makeNode('A06-SW2', 'ANEL-06', 'access'),
  ];

  // ANEL-01 é fechado (DIST-1 <-> SW-1 <-> SW-2 <-> SW-3 <-> DIST-1); ANEL-06 é radial sem fechamento
  const edges: TopologyEdge[] = [
    makeEdge('E1', 'CORE-1', 'DIST-1', 'DIST'),
    makeEdge('E2', 'DIST-1', 'SW-1', 'ANEL-01'),
    makeEdge('E3', 'SW-1', 'SW-2', 'ANEL-01'),
    makeEdge('E3B', 'SW-2', 'SW-3', 'ANEL-01'),
    makeEdge('E4', 'SW-3', 'DIST-1', 'ANEL-01', true), // REP ALT
    makeEdge('E5', 'CORE-1', 'DIST-2', 'DIST'),
    makeEdge('E6', 'DIST-2', 'A06-SW1', 'ANEL-06'),
    makeEdge('E7', 'DIST-2', 'A06-SW2', 'ANEL-06'),
  ];

  const edgeDevices: EdgeDevice[] = [
    {
      device_id: 'DEV-1',
      parent_node_id: 'SW-2',
      switch_port: 'Fa0/1',
      name: 'PLC-01',
      ip: '10.0.1.1',
      device_type: 'plc',
      zabbix_host: 'PLC-01',
      speed_mbps: 100,
      duplex: 'Full-Duplex',
      dep_nivel: 'porta',
    },
    {
      device_id: 'DEV-2',
      parent_node_id: 'SW-3',
      switch_port: 'Fa0/2',
      name: 'INV-01',
      ip: '10.0.1.2',
      device_type: 'Inversores',
      zabbix_host: 'INV-01',
      speed_mbps: 100,
      duplex: 'Full-Duplex',
      dep_nivel: 'porta',
    },
  ];

  function allUpTelemetry(): {
    byNodeId: Record<string, SwitchTelemetry>;
    byEdgeId: Record<string, EdgeTelemetry>;
  } {
    return {
      byNodeId: {
        'CORE-1': { status: 'up', icmpPing: 1, ports: {} },
        'DIST-1': { status: 'up', icmpPing: 1, ports: {} },
        'SW-1': { status: 'up', icmpPing: 1, ports: {} },
        'SW-2': { status: 'up', icmpPing: 1, ports: {} },
        'SW-3': { status: 'up', icmpPing: 1, ports: {} },
        'DIST-2': { status: 'up', icmpPing: 1, ports: {} },
        'A06-SW1': { status: 'up', icmpPing: 1, ports: {} },
        'A06-SW2': { status: 'up', icmpPing: 1, ports: {} },
      },
      byEdgeId: {
        E1: { status: 'up', hasL1Error: false, isHalfDuplex: false, totalErrors: 0 },
        E2: { status: 'up', hasL1Error: false, isHalfDuplex: false, totalErrors: 0 },
        E3: { status: 'up', hasL1Error: false, isHalfDuplex: false, totalErrors: 0 },
        E3B: { status: 'up', hasL1Error: false, isHalfDuplex: false, totalErrors: 0 },
        E4: { status: 'blocked', hasL1Error: false, isHalfDuplex: false, totalErrors: 0 },
        E5: { status: 'up', hasL1Error: false, isHalfDuplex: false, totalErrors: 0 },
        E6: { status: 'up', hasL1Error: false, isHalfDuplex: false, totalErrors: 0 },
        E7: { status: 'up', hasL1Error: false, isHalfDuplex: false, totalErrors: 0 },
      },
    };
  }

  it('distinguishes genuine redundant rings (ANEL-01) from radial non-redundant groups (ANEL-06)', () => {
    expect(checkRingStructuralRedundancy('ANEL-01', nodes, edges)).toBe(true);
    expect(checkRingStructuralRedundancy('ANEL-06', nodes, edges)).toBe(false);
  });

  it('does NOT open the ring when switch is UP with health alerts (CPU/temp/latency/L1/Half-Duplex/edge device down)', () => {
    const { byNodeId, byEdgeId } = allUpTelemetry();
    byNodeId['SW-1'] = {
      status: 'warning',
      icmpPing: 1,
      icmpLoss: 25,
      icmpSec: 0.08,
      cpuUtil: 96,
      temperature: 74,
      ports: {},
    };
    byEdgeId['E2'] = {
      status: 'warning',
      utilizationPct: 92,
      hasL1Error: true,
      isHalfDuplex: true,
      totalErrors: 120,
    };

    const analysis = analyzeTopologyGraph(nodes, edges, byNodeId, byEdgeId, edgeDevices);
    expect(analysis.openRingIds.has('ANEL-01')).toBe(false);
    expect(analysis.openRingRisks['ANEL-01']).toBeUndefined();
    // O incidente de degradação no switch ainda deve ser reportado normalmente
    expect(analysis.incidents.some((i) => i.category === 'degradation' && i.probableCauseLabel === 'SW-1')).toBe(true);
  });

  it('marks ring as OPEN when a switch inside the redundant ring is DOWN, with probable cause and 2nd-failure risk', () => {
    const { byNodeId, byEdgeId } = allUpTelemetry();
    byNodeId['SW-1'] = { status: 'down', icmpPing: 0, ports: {} };

    const analysis = analyzeTopologyGraph(nodes, edges, byNodeId, byEdgeId, edgeDevices);
    expect(analysis.openRingIds.has('ANEL-01')).toBe(true);
    expect(analysis.probableCauseMap['SW-1']).toBe(0);
    expect(analysis.openRingRisks['ANEL-01']).toBeDefined();
    expect(analysis.openRingRisks['ANEL-01'].maxIsolatedSwitches).toBe(2); // SW-2 e SW-3
    expect(analysis.openRingRisks['ANEL-01'].maxIsolatedEdgeDevices).toBe(2);
  });

  it('marks ring as OPEN when a cycle link has interface DOWN even with all switches UP', () => {
    const { byNodeId, byEdgeId } = allUpTelemetry();
    byEdgeId['E2'] = { status: 'down', hasL1Error: false, isHalfDuplex: false, totalErrors: 0 };

    const analysis = analyzeTopologyGraph(nodes, edges, byNodeId, byEdgeId, edgeDevices);
    expect(analysis.openRingIds.has('ANEL-01')).toBe(true);
    expect(analysis.openRingRisks['ANEL-01']).toBeDefined();
    expect(analysis.openRingRisks['ANEL-01'].maxIsolatedSwitches).toBe(3);
  });

  it('supports simulatedDownNodeIds (What-If) without mutating input telemetry objects', () => {
    const { byNodeId, byEdgeId } = allUpTelemetry();
    const snapshotNodes = JSON.stringify(byNodeId);
    const snapshotEdges = JSON.stringify(byEdgeId);

    const analysis = analyzeTopologyGraph(nodes, edges, byNodeId, byEdgeId, edgeDevices, {
      simulatedDownNodeIds: new Set(['SW-1']),
    });

    expect(analysis.openRingIds.has('ANEL-01')).toBe(true);
    expect(analysis.probableCauseMap['SW-1']).toBe(0);
    expect(analysis.openRingRisks['ANEL-01']).toBeDefined();
    expect(analysis.openRingRisks['ANEL-01'].maxIsolatedSwitches).toBe(2);
    // Garante imutabilidade absoluta dos objetos de telemetria originais
    expect(JSON.stringify(byNodeId)).toBe(snapshotNodes);
    expect(JSON.stringify(byEdgeId)).toBe(snapshotEdges);
  });

  it('identifies Probable Cause vs Impacted downstream nodes and groups them into a single incident', () => {
    const { byNodeId, byEdgeId } = allUpTelemetry();
    byNodeId['DIST-1'] = { status: 'down', icmpPing: 0, ports: {} };
    byNodeId['SW-1'] = { status: 'down', icmpPing: 0, ports: {} };
    byNodeId['SW-2'] = { status: 'down', icmpPing: 0, ports: {} };
    byNodeId['SW-3'] = { status: 'down', icmpPing: 0, ports: {} };

    const analysis = analyzeTopologyGraph(nodes, edges, byNodeId, byEdgeId, edgeDevices);
    expect(analysis.probableCauseMap['DIST-1']).toBe(3);
    expect(analysis.impactedByMap['SW-1']).toBe('DIST-1');
    expect(analysis.impactedByMap['SW-2']).toBe('DIST-1');
    expect(analysis.impactedByMap['SW-3']).toBe('DIST-1');
    expect(analysis.noRedundancyRingIds.has('ANEL-06')).toBe(true);
    expect(analysis.repAltPortsByNode['SW-3']).toContain('Gi1/1');

    const outages = analysis.incidents.filter((i) => i.category === 'outage');
    expect(outages).toHaveLength(1);
    expect(outages[0].affectedSwitches).toBe(4);
  });

  it('computes Focus Mode set correctly', () => {
    const focus = computeFocusSet('SW-1', nodes, edges);
    expect(focus.nodeIds.has('CORE-1')).toBe(true);
    expect(focus.nodeIds.has('A06-SW1')).toBe(false);
  });

  describe('Blindagem matemática de Anéis por Componentes Biconexos (Tarjan)', () => {
    it('1) Rejects parallel cables (LACP/EtherChannel) between A <-> B as a false ring', () => {
      const lacpNodes: TopologyNode[] = [
        makeNode('CORE-1', 'CORE', 'core'),
        makeNode('DIST-1', 'DIST', 'distribution'),
        makeNode('SW-A', 'GRP-LACP', 'access'),
        makeNode('SW-B', 'GRP-LACP', 'access'),
      ];
      const lacpEdges: TopologyEdge[] = [
        makeEdge('E0', 'CORE-1', 'DIST-1', 'BACKBONE'),
        // 2 cabos paralelos LACP entre DIST-1 <-> SW-A e 2 cabos paralelos entre SW-A <-> SW-B
        makeEdge('LACP-1A', 'DIST-1', 'SW-A', 'GRP-LACP'),
        makeEdge('LACP-1B', 'DIST-1', 'SW-A', 'GRP-LACP'),
        makeEdge('LACP-2A', 'SW-A', 'SW-B', 'GRP-LACP'),
        makeEdge('LACP-2B', 'SW-A', 'SW-B', 'GRP-LACP'),
      ];

      expect(checkRingStructuralRedundancy('GRP-LACP', lacpNodes, lacpEdges)).toBe(false);
      const structure = analyzeRingStructure('GRP-LACP', lacpNodes, lacpEdges);
      expect(structure.isRedundantRing).toBe(false);
      expect(structure.cycleMemberNodeIds.size).toBe(0);
    });

    it('2) Rejects pure cascade / linear chain without closure as a false ring', () => {
      const cascadeNodes: TopologyNode[] = [
        makeNode('DIST-1', 'DIST', 'distribution'),
        makeNode('SW-1', 'GRP-CASC', 'access'),
        makeNode('SW-2', 'GRP-CASC', 'access'),
        makeNode('SW-3', 'GRP-CASC', 'access'),
      ];
      const cascadeEdges: TopologyEdge[] = [
        makeEdge('C1', 'DIST-1', 'SW-1', 'GRP-CASC'),
        makeEdge('C2', 'SW-1', 'SW-2', 'GRP-CASC'),
        makeEdge('C3', 'SW-2', 'SW-3', 'GRP-CASC'),
      ];

      expect(checkRingStructuralRedundancy('GRP-CASC', cascadeNodes, cascadeEdges)).toBe(false);
    });

    it('3) Excludes Radio / RF groups (even with custom group names) from ring detection and ring counters', () => {
      const rfNodes: TopologyNode[] = [
        makeNode('CORE-1', 'CORE', 'core'),
        makeNode('RAD-1', 'PONTE-CUSTOM', 'radio'),
        makeNode('RAD-2', 'PONTE-CUSTOM', 'radio'),
        makeNode('RAD-3', 'PONTE-CUSTOM', 'radio'),
        makeNode('RAD-4', 'PONTE-CUSTOM', 'radio'),
        makeNode('DIST-1', 'DIST', 'distribution'),
      ];
      const rfEdges: TopologyEdge[] = [
        makeEdge('R1', 'CORE-1', 'RAD-1', 'PONTE-CUSTOM'),
        makeEdge('R2', 'CORE-1', 'RAD-2', 'PONTE-CUSTOM'),
        { ...makeEdge('R3', 'RAD-1', 'RAD-3', 'PONTE-CUSTOM'), is_rf: true, media_type: 'RF' },
        { ...makeEdge('R4', 'RAD-2', 'RAD-4', 'PONTE-CUSTOM'), is_rf: true, media_type: 'RF' },
        makeEdge('R5', 'RAD-3', 'DIST-1', 'PONTE-CUSTOM'),
        makeEdge('R6', 'RAD-4', 'DIST-1', 'PONTE-CUSTOM'),
      ];

      expect(isAccessRingGroup('PONTE-CUSTOM', rfNodes, rfEdges)).toBe(false);
      expect(checkRingStructuralRedundancy('PONTE-CUSTOM', rfNodes, rfEdges)).toBe(false);
      const analysis = analyzeTopologyGraph(rfNodes, rfEdges, {}, {});
      expect(analysis.redundantRingIds.size).toBe(0);
      expect(analysis.noRedundancyRingIds.size).toBe(0);
    });

    it('4) Supports Ring + Tail/Spur (real SIM-MQ01): ANEL-01 is redundant with spur SW06/SW07 and counts 2/2 open rings (excluding RF-LINK)', () => {
      const mqPath = path.resolve(__dirname, '../../lab_casa_grafana/topology_sim-mq01.json');
      const raw = JSON.parse(fs.readFileSync(mqPath, 'utf-8')) as {
        nodes: TopologyNode[];
        edges: TopologyEdge[];
        edge_devices: EdgeDevice[];
      };
      const nodeIds = new Set(raw.nodes.map((n) => n.node_id));
      const mqEdges = raw.edges.filter((e) => nodeIds.has(e.source_id) && nodeIds.has(e.target_id));

      // RF-LINK excluído da contagem de anéis -> apenas 2 anéis reais (ANEL-01 e ANEL-02)
      expect(isAccessRingGroup('RF-LINK', raw.nodes, mqEdges)).toBe(false);
      const anel01 = analyzeRingStructure('ANEL-01', raw.nodes, mqEdges);
      expect(anel01.isRedundantRing).toBe(true);
      expect(anel01.cycleMemberNodeIds.has('SIM-MQ01-A01-SW05')).toBe(true);
      expect(anel01.cycleMemberNodeIds.has('SIM-MQ01-A01-SW08')).toBe(true);
      expect(anel01.spurNodeIds.has('SIM-MQ01-A01-SW06')).toBe(true);
      expect(anel01.spurNodeIds.has('SIM-MQ01-A01-SW07')).toBe(true);

      // Com telemetria incident_demo (A01-SW05 fora + enlace do ANEL-02 rompido): 2/2 anéis abertos!
      const simTel = buildSimulatedTelemetry('incident_demo', raw.nodes, mqEdges, raw.edge_devices ?? [])!;
      const analysis = analyzeTopologyGraph(
        raw.nodes,
        mqEdges,
        simTel.byNodeId,
        simTel.byEdgeId,
        raw.edge_devices ?? []
      );
      expect(analysis.redundantRingIds.size).toBe(2);
      expect(analysis.openRingIds.size).toBe(2);
      expect(analysis.openRingIds.has('ANEL-01')).toBe(true);
      expect(analysis.openRingIds.has('ANEL-02')).toBe(true);
      expect(analysis.spurNodeIds.has('SIM-MQ01-A01-SW06')).toBe(true);
      expect(analysis.spurNodeIds.has('SIM-MQ01-A01-SW07')).toBe(true);

      // Queda exclusiva em nó da cauda (A01-SW06) NÃO abre o ciclo redundante do ANEL-01
      const allUp = buildSimulatedTelemetry('normal', raw.nodes, mqEdges, raw.edge_devices ?? [])!;
      allUp.byNodeId['SIM-MQ01-A01-SW06'] = { status: 'down', icmpPing: 0, ports: {} };
      const spurOnlyAnalysis = analyzeTopologyGraph(
        raw.nodes,
        mqEdges,
        allUp.byNodeId,
        allUp.byEdgeId,
        raw.edge_devices ?? []
      );
      expect(spurOnlyAnalysis.openRingIds.has('ANEL-01')).toBe(false);
    });
  });
});

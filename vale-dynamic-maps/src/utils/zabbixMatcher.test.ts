import type { DataFrame } from '@grafana/data';
import { TopologyEdge, TopologyNode } from '../types';
import { extractInterfaceFromMetricName, interfacesMatch, normalizeInterfaceName } from './interfaceNormalizer';
import { analyzeTopologyGraph } from './graphIntelligence';
import { extractZabbixProblems, matchZabbixTelemetry } from './zabbixMatcher';

function makeMetricFrame(name: string, values: number[]): DataFrame {
  return {
    name,
    length: values.length,
    fields: [
      {
        name: 'Time',
        type: 'time' as DataFrame['fields'][number]['type'],
        config: {},
        values: values.map((_, idx) => 1700000000000 + idx * 60000),
      },
      {
        name: 'Value',
        type: 'number' as DataFrame['fields'][number]['type'],
        config: {},
        values,
      },
    ],
  };
}

describe('interfaceNormalizer', () => {
  it('normalizes Cisco interface abbreviations and matches numeric-only slots', () => {
    expect(normalizeInterfaceName('GigabitEthernet1/0/6')).toBe('gi1/0/6');
    expect(normalizeInterfaceName('Gi1/0/6')).toBe('gi1/0/6');
    expect(normalizeInterfaceName('FastEthernet0/4')).toBe('fa0/4');
    expect(interfacesMatch('Gi1/0/6', 'GigabitEthernet1/0/6')).toBe(true);
    expect(interfacesMatch('1/0/6', 'GigabitEthernet1/0/6')).toBe(true);
    expect(interfacesMatch('Gi1/0/6', 'Gi1/0/7')).toBe(false);
  });

  it('extracts interface before ({#IFALIAS}) immune to description changes', () => {
    expect(
      extractInterfaceFromMetricName(
        'Interface GigabitEthernet1/0/6 (UPLINK PARA SALA NOVA (MODIFICADA)): Bits received'
      )
    ).toBe('gi1/0/6');
    expect(extractInterfaceFromMetricName('net.if.in[ifHCInOctets.Gi1_1]')).toBe('gi1/1');
  });
});

describe('zabbixMatcher', () => {
  const nodes: TopologyNode[] = [
    {
      node_id: 'SW-01',
      hostname: 'SIM-SE01-A01-SW01',
      label: 'A01-SW01',
      ip: '10.250.10.18',
      ring_id: 'ANEL-01',
      role: 'access',
      x: 100,
      y: 100,
      coord_locked: false,
      review_status: 'confirmed',
      vendor_model: 'Cisco IE',
      is_ring_aggregator: false,
      drill_target_sala: '',
    },
    {
      node_id: 'SW-02',
      hostname: 'SIM-SE01-A01-SW02',
      label: 'A01-SW02',
      ip: '10.250.10.19',
      ring_id: 'ANEL-01',
      role: 'access',
      x: 100,
      y: 300,
      coord_locked: false,
      review_status: 'confirmed',
      vendor_model: 'Cisco IE',
      is_ring_aggregator: false,
      drill_target_sala: '',
    },
  ];

  const edges: TopologyEdge[] = [
    {
      edge_id: 'LNK-1',
      source_id: 'SW-01',
      target_id: 'SW-02',
      source_port: 'Gi1/1',
      target_port: 'Gi1/2',
      ring_id: 'ANEL-01',
      speed_mbps: 1000,
      media_type: 'FO_Multimodo_1Gb',
      is_rf: false,
      is_blocked: false,
      review_status: 'confirmed',
    },
    {
      edge_id: 'LNK-ALT',
      source_id: 'SW-01',
      target_id: 'SW-02',
      source_port: 'Gi1/2',
      target_port: 'Gi1/1',
      ring_id: 'ANEL-01',
      speed_mbps: 1000,
      media_type: 'FO_Multimodo_1Gb',
      is_rf: false,
      is_blocked: true,
      review_status: 'confirmed',
    },
  ];

  it('matches switch by hostname (case-insensitive) and fallback by IP, without cross-refId leaks', () => {
    const pingSw1 = makeMetricFrame('sim-se01-a01-sw01: ICMP ping [avg]', [1, 1]);
    const rxSw1 = makeMetricFrame(
      'SIM-SE01-A01-SW01: Interface GigabitEthernet1/1 (DESC ALTERADA): Bits received',
      [250_000_000, 340_000_000]
    );
    const pingSw2ByIp = makeMetricFrame('10.250.10.19: ICMP ping', [1]);

    const result = matchZabbixTelemetry({
      series: [pingSw1, rxSw1, pingSw2ByIp],
      nodes,
      edges,
      edgeDevices: [],
    });

    expect(result.byNodeId['SW-01'].status).toBe('up');
    expect(result.byNodeId['SW-01'].matchedBy).toBe('hostname');
    expect(result.byNodeId['SW-02'].status).toBe('up');
    expect(result.byNodeId['SW-02'].matchedBy).toBe('ip');

    expect(result.byEdgeId['LNK-1'].status).toBe('up');
    expect(result.byEdgeId['LNK-1'].rxBps).toBe(340_000_000);
    expect(result.byEdgeId['LNK-1'].utilizationPct).toBeCloseTo(34, 1);

    // [REP ALT] deve sempre ser 'blocked' (redundância saudável, nunca erro)
    expect(result.byEdgeId['LNK-ALT'].status).toBe('blocked');
  });

  it('returns nodata when host metrics are absent', () => {
    const result = matchZabbixTelemetry({
      series: [],
      nodes,
      edges,
      edgeDevices: [],
    });
    expect(result.byNodeId['SW-01'].status).toBe('nodata');
    expect(result.byEdgeId['LNK-1'].status).toBe('nodata');
    expect(result.byEdgeId['LNK-ALT'].status).toBe('blocked');
    expect(Object.keys(result.byDeviceId)).toHaveLength(0);
  });

  it('recovers edge RX/TX bidirectionally from peer switch port when source lacks SNMP and tracks trafficFromPeerFallback', () => {
    // SW-01 (source_port Gi1/1) só responde ping; SW-02 (target_port Gi1/2) reporta RX/TX via SNMP
    const pingSw1 = makeMetricFrame('SIM-SE01-A01-SW01: ICMP ping', [1]);
    const pingSw2 = makeMetricFrame('SIM-SE01-A01-SW02: ICMP ping', [1]);
    const peerTx = makeMetricFrame(
      'SIM-SE01-A01-SW02: Interface GigabitEthernet1/2(LINK SW01): Bits sent',
      [180_000_000]
    );
    const peerRx = makeMetricFrame(
      'SIM-SE01-A01-SW02: Interface GigabitEthernet1/2(LINK SW01): Bits received',
      [95_000_000]
    );

    const result = matchZabbixTelemetry({
      series: [pingSw1, pingSw2, peerTx, peerRx],
      nodes,
      edges,
      edgeDevices: [],
    });

    const lnk = result.byEdgeId['LNK-1'];
    expect(lnk.status).toBe('up');
    expect(lnk.rxBps).toBe(180_000_000);
    expect(lnk.txBps).toBe(95_000_000);
    expect(lnk.trafficFromPeerFallback).toBe(true);
  });

  it('supports Maintenance (OM), Acknowledge (ACK), Zone C port-derived Edge Device status, and dynamic customMetrics', () => {
    const maintFrame = makeMetricFrame('SIM-SE01-A01-SW01: Host maintenance status', [1]);
    const ackFrame = makeMetricFrame('SIM-SE01-A01-SW01: Event acknowledged', [1]);
    const pingSw1Down = makeMetricFrame('SIM-SE01-A01-SW01: ICMP ping', [0]);

    const pingSw2Up = makeMetricFrame('SIM-SE01-A01-SW02: ICMP ping', [1]);
    const portFa04Up = makeMetricFrame(
      'SIM-SE01-A01-SW02: Interface FastEthernet0/4(RELE ZONA C): Operational status',
      [1]
    );
    const portFa04Rx = makeMetricFrame(
      'SIM-SE01-A01-SW02: Interface FastEthernet0/4(RELE ZONA C): Bits received',
      [64_000]
    );
    const portFa05Down = makeMetricFrame(
      'SIM-SE01-A01-SW02: Interface FastEthernet0/5(CLP MOVIDO): Operational status',
      [2]
    );
    const plcPing = makeMetricFrame('PLC-ZONA-B: ICMP ping', [1]);
    const plcCustom = makeMetricFrame('PLC-ZONA-B: Modbus scan cycle ms', [14.5]);

    const result = matchZabbixTelemetry({
      series: [
        maintFrame,
        ackFrame,
        pingSw1Down,
        pingSw2Up,
        portFa04Up,
        portFa04Rx,
        portFa05Down,
        plcPing,
        plcCustom,
      ],
      nodes,
      edges,
      edgeDevices: [
        {
          device_id: 'ED-ZONAC',
          parent_node_id: 'SW-02',
          switch_port: 'Fa0/4',
          name: 'RELE-IED-04',
          ip: '',
          device_type: 'IED',
          zabbix_host: '',
          speed_mbps: 10,
          duplex: 'Half',
          dep_nivel: 'porta',
        },
        {
          device_id: 'ED-ZONAB',
          parent_node_id: 'SW-02',
          switch_port: 'Fa0/5',
          name: 'PLC-ZONA-B',
          ip: '10.250.50.90',
          device_type: 'PLC',
          zabbix_host: 'PLC-ZONA-B',
          speed_mbps: 100,
          duplex: 'Full',
          dep_nivel: 'porta',
          in_maintenance: true,
        },
      ],
    });

    expect(result.byNodeId['SW-01'].status).toBe('down');
    expect(result.byNodeId['SW-01'].inMaintenance).toBe(true);
    expect(result.byNodeId['SW-01'].acknowledged).toBe(true);

    // Zona C: sem IP/ICMP próprio, herda status UP e tráfego da porta Fa0/4 do switch pai
    expect(result.byDeviceId['ED-ZONAC'].status).toBe('up');
    expect(result.byDeviceId['ED-ZONAC'].portOperStatus).toBe(1);
    expect(result.byDeviceId['ED-ZONAC'].portRxBps).toBe(64_000);

    // Zona B: responde ICMP mas porta Fa0/5 está DOWN -> cableMovedSuspected + customMetrics + OM
    expect(result.byDeviceId['ED-ZONAB'].status).toBe('up');
    expect(result.byDeviceId['ED-ZONAB'].cableMovedSuspected).toBe(true);
    expect(result.byDeviceId['ED-ZONAB'].inMaintenance).toBe(true);
    expect(result.byDeviceId['ED-ZONAB'].customMetrics).toEqual([
      { name: 'Modbus scan cycle ms', value: 14.5 },
    ]);
  });

  it('parses Zabbix Problems DataFrame (queryType=2) for switches and edge devices and surfaces them in graphIntelligence incidents', () => {
    const pingSw1 = makeMetricFrame('SIM-SE01-A01-SW01: ICMP ping', [1]);
    const pingSw2 = makeMetricFrame('SIM-SE01-A01-SW02: ICMP ping', [1]);
    const pingPlc = makeMetricFrame('SIM-SE01-PLC-01: ICMP ping', [1]);

    const problemsFrame: DataFrame = {
      name: 'Problems',
      length: 2,
      fields: [
        { name: 'Host', type: 'string' as any, config: {}, values: ['SIM-SE01-A01-SW01', 'SIM-SE01-PLC-01'] as any },
        {
          name: 'Problem',
          type: 'string' as any,
          config: {},
          values: ['Interface Fa0/1: High CRC errors', 'Link in 100M Half-Duplex mismatch'] as any,
        },
        { name: 'Severity', type: 'string' as any, config: {}, values: ['Warning', 'High'] as any },
        { name: 'Acknowledged', type: 'string' as any, config: {}, values: ['Yes', 'No'] as any },
        { name: 'Operational data', type: 'string' as any, config: {}, values: ['42 err/s', 'Half-Duplex'] as any },
      ],
    };

    const extracted = extractZabbixProblems([problemsFrame]);
    expect(extracted.problems).toHaveLength(2);
    expect(extracted.problems[0].severity).toBe(2);
    expect(extracted.problems[0].acknowledged).toBe(true);
    expect(extracted.problems[1].severity).toBe(4);

    const edgeDevices = [
      {
        device_id: 'ED-PLC-01',
        parent_node_id: 'SW-02',
        switch_port: 'Fa0/4',
        name: 'SIM-SE01-PLC-01',
        ip: '10.250.50.91',
        device_type: 'PLC',
        zabbix_host: 'SIM-SE01-PLC-01',
        speed_mbps: 100,
        duplex: 'Half',
        dep_nivel: 'porta',
      },
    ];

    const tel = matchZabbixTelemetry({
      series: [pingSw1, pingSw2, pingPlc, problemsFrame],
      nodes,
      edges,
      edgeDevices,
    });

    expect(tel.byNodeId['SW-01'].status).toBe('warning');
    expect(tel.byNodeId['SW-01'].acknowledged).toBe(true);
    expect(tel.byNodeId['SW-01'].activeProblems).toHaveLength(1);

    expect(tel.byDeviceId['ED-PLC-01'].status).toBe('warning');
    expect(tel.byDeviceId['ED-PLC-01'].activeProblems).toHaveLength(1);

    const analysis = analyzeTopologyGraph(nodes, edges, tel.byNodeId, tel.byEdgeId, edgeDevices, {
      byDeviceId: tel.byDeviceId,
    });
    expect(analysis.incidents.some((i) => i.id === 'degrad:SW-01' && i.title.includes('High CRC errors'))).toBe(true);
    expect(analysis.incidents.some((i) => i.id === 'edge-dev:SW-02' && i.severity === 'critical')).toBe(true);
  });
});

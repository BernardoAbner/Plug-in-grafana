import type { DataFrame } from '@grafana/data';
import { TopologyEdge, TopologyNode } from '../types';
import { extractInterfaceFromMetricName, interfacesMatch, normalizeInterfaceName } from './interfaceNormalizer';
import { matchZabbixTelemetry } from './zabbixMatcher';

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
  });
});

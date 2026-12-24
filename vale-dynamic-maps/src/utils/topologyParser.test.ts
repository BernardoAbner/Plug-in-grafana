import type { DataFrame } from '@grafana/data';
import { parseTopologyFromSeries } from './topologyParser';

function makeFrame(
  fields: Array<{ name: string; type: string; values: unknown[] }>,
  refId?: string
): DataFrame {
  return {
    refId,
    length: fields[0]?.values.length ?? 0,
    fields: fields.map((f) => ({
      name: f.name,
      type: f.type as DataFrame['fields'][number]['type'],
      config: {},
      values: f.values,
    })),
  };
}

describe('topologyParser', () => {
  it('parses separated tabular DataFrames (nodes, edges, edge_devices)', () => {
    const nodesFrame = makeFrame(
      [
        { name: 'node_id', type: 'string', values: ['SIM-SE01-CORE-01', 'SIM-SE01-DIST-01'] },
        { name: 'hostname', type: 'string', values: ['SIM-SE01-CORE-01', 'SIM-SE01-DIST-01'] },
        { name: 'label', type: 'string', values: ['CORE-01', 'DIST-01'] },
        { name: 'ip', type: 'string', values: ['10.250.10.11', '10.250.10.12'] },
        { name: 'ring_id', type: 'string', values: ['CORE', 'DIST'] },
        { name: 'role', type: 'string', values: ['core', 'distribution'] },
        { name: 'x', type: 'number', values: [900, 220] },
        { name: 'y', type: 'number', values: [80, 320] },
        { name: 'coord_locked', type: 'boolean', values: [true, false] },
        { name: 'review_status', type: 'string', values: ['confirmed', 'pending'] },
        { name: 'drill_target_sala', type: 'string', values: ['', 'sim-mq01'] },
      ],
      'A'
    );

    const edgesFrame = makeFrame(
      [
        { name: 'edge_id', type: 'string', values: ['LNK-001'] },
        { name: 'source_id', type: 'string', values: ['SIM-SE01-CORE-01'] },
        { name: 'target_id', type: 'string', values: ['SIM-SE01-DIST-01'] },
        { name: 'source_port', type: 'string', values: ['Gi1/0/1'] },
        { name: 'target_port', type: 'string', values: ['Gi1/0/2'] },
        { name: 'ring_id', type: 'string', values: ['DIST'] },
        { name: 'speed_mbps', type: 'number', values: [1000] },
        { name: 'media_type', type: 'string', values: ['FO_Multimodo_1Gb'] },
        { name: 'is_rf', type: 'boolean', values: [false] },
        { name: 'is_blocked', type: 'boolean', values: [true] },
      ],
      'B'
    );

    const devicesFrame = makeFrame(
      [
        { name: 'device_id', type: 'string', values: ['DEV-0001'] },
        { name: 'parent_node_id', type: 'string', values: ['SIM-SE01-DIST-01'] },
        { name: 'switch_port', type: 'string', values: ['Gi1/3'] },
        { name: 'name', type: 'string', values: ['SIM-SE01-OTBO-001'] },
        { name: 'ip', type: 'string', values: ['10.250.11.11'] },
        { name: 'device_type', type: 'string', values: ['plc'] },
      ],
      'C'
    );

    const parsed = parseTopologyFromSeries({ series: [nodesFrame, edgesFrame, devicesFrame] });
    expect(parsed.nodes).toHaveLength(2);
    expect(parsed.nodes[0].x).toBe(900);
    expect(parsed.nodes[0].coord_locked).toBe(true);
    expect(parsed.nodes[1].drill_target_sala).toBe('sim-mq01');
    expect(parsed.edges).toHaveLength(1);
    expect(parsed.edges[0].is_blocked).toBe(true);
    expect(parsed.edgeDevices).toHaveLength(1);
    expect(parsed.edgeDevices[0].device_type).toBe('plc');
  });

  it('parses consolidated JSON DataFrame from Infinity', () => {
    const jsonFrame = makeFrame(
      [
        { name: 'meta', type: 'other', values: [{ sala_id: 'sim-mq01', anonymized: true }] },
        {
          name: 'nodes',
          type: 'other',
          values: [
            [
              {
                node_id: 'SIM-MQ01-CORE-01',
                hostname: 'SIM-MQ01-CORE-01',
                label: 'CORE-01',
                ip: '10.250.20.11',
                ring_id: 'CORE',
                role: 'core',
                x: 900,
                y: 80,
                drill_target_sala: 'sim-se01',
              },
            ],
          ],
        },
        { name: 'edges', type: 'other', values: [[]] },
        { name: 'edge_devices', type: 'other', values: [[]] },
      ],
      'A'
    );

    const parsed = parseTopologyFromSeries({ series: [jsonFrame] });
    expect(parsed.meta.sala_id).toBe('sim-mq01');
    expect(parsed.nodes).toHaveLength(1);
    expect(parsed.nodes[0].drill_target_sala).toBe('sim-se01');
  });
});

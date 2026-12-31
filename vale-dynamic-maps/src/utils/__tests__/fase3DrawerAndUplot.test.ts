const mockGetDataSourceSrv = jest.fn();
jest.mock('@grafana/runtime', () => ({
  getDataSourceSrv: () => mockGetDataSourceSrv(),
}));

import type { DataFrame } from '@grafana/data';
import {
  EdgeDevice,
  EdgeDeviceTelemetry,
  EdgeTelemetry,
  SwitchTelemetry,
  TopologyEdge,
  TopologyNode,
} from '../../types';
import { analyzeTopologyGraph } from '../graphIntelligence';
import { resolveDeviceTypeProfile } from '../deviceMetricProfiles';
import { buildEdgeDeviceOmSummary, buildOmDiagnosticSummary } from '../omSummaryBuilder';
import {
  buildAlignedDataWithGaps,
  estimateTypicalStepMs,
  findClosestTimeIndex,
} from '../uplotGapEngine';
import {
  buildSimulatedEdgeDeviceHistory,
  buildSimulatedSwitchHistory,
  extractEdgeDeviceHistoryFromFrames,
  extractSwitchHistoryFromFrames,
  fetchOnDemandEdgeDeviceHistory,
  fetchOnDemandSwitchHistory,
} from '../zabbixHistoryFetcher';

function makeMetricFrame(name: string, times: number[], values: number[]): DataFrame {
  return {
    name,
    length: values.length,
    fields: [
      {
        name: 'Time',
        type: 'time' as DataFrame['fields'][number]['type'],
        config: {},
        values: times,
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

function makeNode(
  id: string,
  ip: string,
  role: TopologyNode['role'] = 'access',
  ringId = 'ANEL-02'
): TopologyNode {
  return {
    node_id: id,
    hostname: id,
    label: id,
    ip,
    ring_id: ringId,
    role,
    x: 0,
    y: 0,
    coord_locked: false,
    review_status: 'confirmed',
    vendor_model: 'Cisco IE-3300',
    is_ring_aggregator: role === 'distribution',
    drill_target_sala: '',
  };
}

describe('Fase 3 — uPlot Gap Engine, On-Demand Zabbix History & Resumo OM', () => {
  it('uplotGapEngine: computes median step immune to long outages and injects explicit nulls on Zabbix gaps', () => {
    const t0 = 1_700_000_000_000;
    const points = [
      { timeMs: t0, value: 18 },
      { timeMs: t0 + 60_000, value: 20 },
      { timeMs: t0 + 120_000, value: 22 },
      // Hiato de 20 minutos sem coleta no Zabbix (switch offline)
      { timeMs: t0 + 22 * 60_000, value: 19 },
      { timeMs: t0 + 23 * 60_000, value: 21 },
    ];

    expect(estimateTypicalStepMs(points.map((p) => p.timeMs))).toBe(60_000);

    const aligned = buildAlignedDataWithGaps([points], 'auto');
    const timesSec = aligned[0];
    const vals = aligned[1] as Array<number | null>;

    // Deve ter injetado pontos `null` explícitos dentro da lacuna de 20 min
    expect(vals.some((v) => v === null)).toBe(true);
    expect(vals.filter((v) => v !== null)).toEqual([18, 20, 22, 19, 21]);

    const idx = findClosestTimeIndex(timesSec, (t0 + 61_000) / 1000);
    expect(vals[idx]).toBe(20);
  });

  it('zabbixHistoryFetcher: queries getDataSourceSrv() scoped strictly to the single clicked switch without cross-host leakage', async () => {
    const targetNode = makeNode('SIM-SE01-A02-SW05', '10.250.10.25');
    const otherNode = makeNode('SIM-SE01-A02-SW06', '10.250.10.26');
    const edges: TopologyEdge[] = [
      {
        edge_id: 'E1',
        source_id: targetNode.node_id,
        target_id: otherNode.node_id,
        source_port: 'Gi1/1',
        target_port: 'Gi1/2',
        ring_id: 'ANEL-02',
        speed_mbps: 1000,
        media_type: 'FO_Multimodo_1Gb',
        is_rf: false,
        is_blocked: false,
        review_status: 'confirmed',
      },
    ];

    const t0 = 1_700_000_000_000;
    const times = [t0, t0 + 60_000, t0 + 120_000];
    const cpuFrame = makeMetricFrame('SIM-SE01-A02-SW05: #1: CPU utilization', times, [24, 27, 25]);
    const rxFrame = makeMetricFrame(
      'SIM-SE01-A02-SW05: Interface GigabitEthernet1/1(UPLINK SW06): Bits received',
      times,
      [12_000_000, 15_000_000, 14_000_000]
    );
    const unrelatedFrame = makeMetricFrame(
      'SIM-SE01-A02-SW06: #1: CPU utilization',
      times,
      [99, 99, 99]
    );

    const queryMock = jest.fn().mockResolvedValue({ data: [cpuFrame, rxFrame, unrelatedFrame] });
    mockGetDataSourceSrv.mockReturnValue({
      get: jest.fn().mockResolvedValue({ query: queryMock }),
    });

    const panelData: any = {
      state: 'Done',
      series: [],
      timeRange: { from: { valueOf: () => t0 }, to: { valueOf: () => t0 + 120_000 } },
      request: {
        targets: [
          {
            refId: 'D',
            datasource: { type: 'alexanderzobnin-zabbix-datasource', uid: 'zbx-1' },
            host: { filter: '/.*/' },
            item: { filter: '/.*/' },
          },
        ],
      },
    };

    const bundle = await fetchOnDemandSwitchHistory({
      node: targetNode,
      edges,
      panelData,
      simulationPreset: 'off',
    });

    expect(queryMock).toHaveBeenCalledTimes(1);
    const passedTarget = queryMock.mock.calls[0][0].targets[0];
    // Garante que a query sob demanda filtrou estritamente pelo hostname/IP do switch clicado!
    expect(passedTarget.host.filter).toContain('SIM-SE01-A02-SW05');
    expect(bundle.source).toBe('ondemand_datasource');
    expect(bundle.cpuPct.map((p) => p.value)).toEqual([24, 27, 25]);
    expect(bundle.uplinkTotalRxBps.map((p) => p.value)).toEqual([12_000_000, 15_000_000, 14_000_000]);

    // Testa também que extractSwitchHistoryFromFrames nunca vaza dados de outro switch
    const direct = extractSwitchHistoryFromFrames({
      frames: [unrelatedFrame],
      node: targetNode,
      edges,
    });
    expect(direct.source).toBe('empty');
    expect(direct.cpuPct).toHaveLength(0);

    // Simulação para switch DOWN gera gap real que o uPlot quebra com null
    const downHist = buildSimulatedSwitchHistory({
      node: targetNode,
      edges,
      telemetry: { status: 'down', ports: {} },
      fromMs: t0,
      toMs: t0 + 36 * 60_000,
    });
    expect(downHist.pingStatus[downHist.pingStatus.length - 1].value).toBe(0);
    expect(downHist.cpuPct.length).toBeLessThan(downHist.pingStatus.length);
  });

  it('omSummaryBuilder: builds structured shift-ready OM diagnostic text with 0 emojis', () => {
    const core = makeNode('CORE-01', '10.250.10.1', 'core', 'CORE');
    const dist = makeNode('DIST-02', '10.250.10.2', 'distribution', 'DIST');
    const sw1 = makeNode('A02-SW01', '10.250.10.21', 'access', 'ANEL-02');
    const sw2 = makeNode('A02-SW02', '10.250.10.22', 'access', 'ANEL-02');
    const nodes = [core, dist, sw1, sw2];
    const edges: TopologyEdge[] = [
      {
        edge_id: 'E-CORE',
        source_id: core.node_id,
        target_id: dist.node_id,
        source_port: 'Gi1/0/1',
        target_port: 'Gi1/0/1',
        ring_id: 'BACKBONE',
        speed_mbps: 1000,
        media_type: 'FO_Multimodo_1Gb',
        is_rf: false,
        is_blocked: false,
        review_status: 'confirmed',
      },
      {
        edge_id: 'E-1',
        source_id: dist.node_id,
        target_id: sw1.node_id,
        source_port: 'Gi1/1',
        target_port: 'Gi1/1',
        ring_id: 'ANEL-02',
        speed_mbps: 1000,
        media_type: 'FO_Multimodo_1Gb',
        is_rf: false,
        is_blocked: false,
        review_status: 'confirmed',
      },
      {
        edge_id: 'E-2',
        source_id: sw1.node_id,
        target_id: sw2.node_id,
        source_port: 'Gi1/2',
        target_port: 'Gi1/1',
        ring_id: 'ANEL-02',
        speed_mbps: 1000,
        media_type: 'FO_Multimodo_1Gb',
        is_rf: false,
        is_blocked: false,
        review_status: 'confirmed',
      },
      {
        edge_id: 'E-3',
        source_id: sw2.node_id,
        target_id: dist.node_id,
        source_port: 'Gi1/2',
        target_port: 'Gi1/2',
        ring_id: 'ANEL-02',
        speed_mbps: 1000,
        media_type: 'FO_Multimodo_1Gb',
        is_rf: false,
        is_blocked: true,
        review_status: 'confirmed',
      },
    ];
    const devices: EdgeDevice[] = [
      {
        device_id: 'D1',
        parent_node_id: sw2.node_id,
        switch_port: 'Fa0/3',
        name: 'PLC-MOAGEM-01',
        ip: '10.250.50.10',
        device_type: 'PLC',
        zabbix_host: 'PLC-MOAGEM-01',
        speed_mbps: 100,
        duplex: 'Half',
        dep_nivel: 'porta',
      },
    ];
    const byNodeId: Record<string, SwitchTelemetry> = {
      'CORE-01': { status: 'up', ports: {} },
      'DIST-02': { status: 'up', ports: {} },
      'A02-SW01': { status: 'up', ports: {} },
      'A02-SW02': { status: 'down', icmpPing: 0, cpuUtil: 41, temperature: 52, ports: {} },
    };
    const byEdgeId: Record<string, EdgeTelemetry> = {
      'E-CORE': { status: 'up', hasL1Error: false, isHalfDuplex: false, totalErrors: 0 },
      'E-1': { status: 'up', hasL1Error: false, isHalfDuplex: false, totalErrors: 0 },
      'E-2': { status: 'down', hasL1Error: false, isHalfDuplex: false, totalErrors: 0 },
      'E-3': { status: 'down', hasL1Error: false, isHalfDuplex: false, totalErrors: 0 },
    };
    const byDeviceId: Record<string, EdgeDeviceTelemetry> = {
      D1: { status: 'down', cableMovedSuspected: false },
    };

    const analysis = analyzeTopologyGraph(nodes, edges, byNodeId, byEdgeId, devices);
    const summary = buildOmDiagnosticSummary({
      salaId: 'sim-se01',
      node: sw2,
      allNodes: nodes,
      edges,
      edgeDevices: devices,
      byNodeId,
      byEdgeId,
      byDeviceId,
      graphAnalysis: analysis,
    });

    expect(summary).toContain('[RESUMO DIAGNOSTICO OT - SIM-SE01]');
    expect(summary).toContain('Equipamento: A02-SW02');
    expect(summary).toContain('[CAUSA PROVAVEL / RAIZ]');
    expect(summary).toContain('ANEL-02 ABERTO');
    expect(summary).toContain('PLC-MOAGEM-01');
    expect(summary).toContain('100M Half Mismatch');
    expect(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u.test(summary)).toBe(false);
  });

  it('EdgeDeviceSideDrawer Engine: queries on-demand history for 1 Edge Device + parent switch port and generates 0-emoji Edge OM Summary', async () => {
    mockGetDataSourceSrv.mockReset();
    const parentSwitch = makeNode('SIM-SE01-A07-SW04', '10.250.10.47', 'access', 'ANEL-07');
    const device: EdgeDevice = {
      device_id: 'DEV-OTBO-105',
      parent_node_id: parentSwitch.node_id,
      switch_port: 'Fa0/3',
      name: 'SIM-SE01-OTBO-105',
      ip: '10.250.11.115',
      device_type: 'PLC',
      zabbix_host: 'SIM-SE01-OTBO-105',
      speed_mbps: 100,
      duplex: 'Half',
      dep_nivel: 'porta',
      in_maintenance: true,
      acknowledged: true,
    };

    const t0 = 1_700_000_000_000;
    const times = [t0, t0 + 60_000, t0 + 120_000];
    const devRtt = makeMetricFrame('SIM-SE01-OTBO-105: ICMP response time', times, [0.0021, 0.0024, 0.0022]);
    const devCustom = makeMetricFrame('SIM-SE01-OTBO-105: Scan time PLC ms', times, [11.2, 11.4, 11.1]);
    const parentPortRx = makeMetricFrame(
      'SIM-SE01-A07-SW04: Interface FastEthernet0/3(PLC OTBO-105): Bits received',
      times,
      [1_400_000, 1_550_000, 1_480_000]
    );
    const otherPortFrame = makeMetricFrame(
      'SIM-SE01-A07-SW04: Interface FastEthernet0/9(OUTRO ATIVO): Bits received',
      times,
      [99_000_000, 99_000_000, 99_000_000]
    );

    const queryMock = jest
      .fn()
      .mockResolvedValue({ data: [devRtt, devCustom, parentPortRx, otherPortFrame] });
    mockGetDataSourceSrv.mockReturnValue({
      get: jest.fn().mockResolvedValue({ query: queryMock }),
    });

    const panelData: any = {
      state: 'Done',
      series: [],
      timeRange: { from: { valueOf: () => t0 }, to: { valueOf: () => t0 + 120_000 } },
      request: {
        targets: [
          {
            refId: 'D',
            datasource: { type: 'alexanderzobnin-zabbix-datasource', uid: 'zbx-1' },
            host: { filter: '/.*/' },
          },
        ],
      },
    };

    const bundle = await fetchOnDemandEdgeDeviceHistory({
      device,
      parentNode: parentSwitch,
      panelData,
      simulationPreset: 'off',
    });

    expect(queryMock).toHaveBeenCalledTimes(1);
    const passedHostFilter = queryMock.mock.calls[0][0].targets[0].host.filter;
    expect(passedHostFilter).toContain('SIM-SE01-OTBO-105');
    expect(passedHostFilter).toContain('SIM-SE01-A07-SW04');
    expect(bundle.source).toBe('ondemand_datasource');
    expect(bundle.rttMs.map((p) => Number(p.value?.toFixed(1)))).toEqual([2.1, 2.4, 2.2]);
    expect(bundle.portRxBps.map((p) => p.value)).toEqual([1_400_000, 1_550_000, 1_480_000]);
    // Como device_type = 'PLC', o item 'Scan time PLC ms' é capturado automaticamente no gráfico do perfil PLC!
    expect(bundle.profileId).toBe('plc');
    expect(bundle.profiledCharts).toHaveLength(1);
    expect(bundle.profiledCharts[0].title).toContain('PLC');
    expect(bundle.profiledCharts[0].series[0].points.map((p) => p.value)).toEqual([11.2, 11.4, 11.1]);
    // Garante que group.filter foi alargado para /.*/ para localizar hosts de borda em outro Host Group do Zabbix
    expect(queryMock.mock.calls[0][0].targets[0].group.filter).toBe('/.*/');

    // Testa também extractEdgeDeviceHistoryFromFrames isolado contra vazamento de outras portas/hosts
    const isolated = extractEdgeDeviceHistoryFromFrames({
      frames: [otherPortFrame],
      device,
      parentNode: parentSwitch,
    });
    expect(isolated.source).toBe('empty');
    expect(isolated.portRxBps).toHaveLength(0);

    // Simulador para ativo de borda DOWN gera corte para o uPlot
    const simDown = buildSimulatedEdgeDeviceHistory({
      device,
      telemetry: { status: 'down', cableMovedSuspected: false },
      fromMs: t0,
      toMs: t0 + 36 * 60_000,
    });
    expect(simDown.pingStatus[simDown.pingStatus.length - 1].value).toBe(0);

    // Resumo OM do Dispositivo de Borda: inclui switch pai, porta física, 100M Half Mismatch, Cabo movido?, OM, ACK e 0 emojis
    const edgeOm = buildEdgeDeviceOmSummary({
      salaId: 'sim-se01',
      device,
      parentNode: parentSwitch,
      deviceTelemetry: {
        status: 'up',
        cableMovedSuspected: true,
        inMaintenance: true,
        acknowledged: true,
        icmpSec: 0.0022,
        icmpLoss: 0,
        portRxBps: 1_480_000,
        portTxBps: 620_000,
        portErrors: 3,
        customMetrics: [{ name: 'Scan time PLC', value: 11.1, unit: 'ms' }],
      },
      parentTelemetry: { status: 'up', ports: {} },
    });

    expect(edgeOm).toContain('[RESUMO DIAGNOSTICO BORDA OT - SIM-SE01]');
    expect(edgeOm).toContain('SIM-SE01-OTBO-105');
    expect(edgeOm).toContain('Porta Fisica: Fa0/3');
    expect(edgeOm).toContain('EM MANUTENCAO (OM)');
    expect(edgeOm).toContain('[RECONHECIDO / ACK]');
    expect(edgeOm).toContain('100M HALF-DUPLEX MISMATCH');
    expect(edgeOm).toContain('SUSPEITA DE CABO MOVIDO');
    expect(edgeOm).toContain('Scan time PLC=11.1 ms');
    expect(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u.test(edgeOm)).toBe(false);
  });

  it('Radio RF History & Custom Device Profiles: fetches RSSI/SNR for radios and resolves GPS/Camera/Custom JSON profiles', async () => {
    mockGetDataSourceSrv.mockReset();
    const radioNode = makeNode('SIM-MQ01-RAD-02', '10.250.20.14', 'radio', 'RF-LINK');
    const t0 = 1_700_000_000_000;
    const times = [t0, t0 + 60_000, t0 + 120_000];
    const rssiFrame = makeMetricFrame('SIM-MQ01-RAD-02: RF RSSI Signal', times, [-61, -60, -59]);
    const snrFrame = makeMetricFrame('SIM-MQ01-RAD-02: RF SNR', times, [27, 28, 29]);

    const queryMock = jest.fn().mockResolvedValue({ data: [rssiFrame, snrFrame] });
    mockGetDataSourceSrv.mockReturnValue({
      get: jest.fn().mockResolvedValue({ query: queryMock }),
    });

    const panelData: any = {
      state: 'Done',
      series: [],
      timeRange: { from: { valueOf: () => t0 }, to: { valueOf: () => t0 + 120_000 } },
      request: {
        targets: [
          {
            refId: 'D',
            datasource: { type: 'alexanderzobnin-zabbix-datasource', uid: 'zbx-1' },
            group: { filter: 'OT/Switches' },
            host: { filter: '/.*/' },
          },
        ],
      },
    };

    const radioHist = await fetchOnDemandSwitchHistory({
      node: radioNode,
      edges: [],
      panelData,
      simulationPreset: 'off',
    });

    expect(radioHist.source).toBe('ondemand_datasource');
    expect(radioHist.rfRssiDbm.map((p) => p.value)).toEqual([-61, -60, -59]);
    expect(radioHist.rfSnrDb.map((p) => p.value)).toEqual([27, 28, 29]);
    expect(queryMock.mock.calls[0][0].targets[0].item.filter).toMatch(/RSSI/i);
    expect(queryMock.mock.calls[0][0].targets[0].group.filter).toBe('/.*/');

    // Simulação para rádio também gera RSSI & SNR
    const simRadio = buildSimulatedSwitchHistory({
      node: radioNode,
      edges: [],
      telemetry: { status: 'up', rfRssi: -60, rfSnr: 28, ports: {} },
      fromMs: t0,
      toMs: t0 + 36 * 60_000,
    });
    expect(simRadio.rfRssiDbm.length).toBeGreaterThan(10);
    expect(simRadio.rfSnrDb.length).toBeGreaterThan(10);

    // Perfis de Dispositivos de Borda: GPS, Câmera, IED (Zona C) e JSON customizado (Balança)
    expect(resolveDeviceTypeProfile('GPS').id).toBe('gps');
    expect(resolveDeviceTypeProfile('Camera PTZ').id).toBe('camera');
    expect(resolveDeviceTypeProfile('IED').includeIcmpChart).toBe(false);

    const customJson = JSON.stringify([
      {
        id: 'balanca',
        label: 'Balança Rodoviária',
        deviceTypes: ['balanca'],
        charts: [
          {
            id: 'estab',
            title: 'Estabilidade da Célula',
            unit: 'mV',
            metrics: [{ label: 'Célula (mV)', pattern: 'cell_mv' }],
          },
        ],
      },
    ]);
    const balancaProfile = resolveDeviceTypeProfile('Balanca', customJson);
    expect(balancaProfile.id).toBe('balanca');
    expect(balancaProfile.charts[0].title).toBe('Estabilidade da Célula');

    // JSON inválido nunca quebra (fallback seguro)
    expect(resolveDeviceTypeProfile('PLC', '{json quebrado').id).toBe('plc');
  });
});

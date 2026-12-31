import { TopologyNode } from '../types';
import {
  buildBreadcrumbItems,
  inferTopologyIdFromNodes,
  markPendingDrillThrough,
  resolveActiveTopologyId,
  resolveSalaTrailOnTopologyLoad,
  saveStoredSalaTrail,
  updateSalaBreadcrumbTrail,
} from './breadcrumb';

function makeNode(hostname: string): TopologyNode {
  return {
    node_id: hostname,
    hostname,
    label: hostname,
    ip: '10.0.0.1',
    ring_id: 'ANEL-01',
    role: 'access',
    x: 0,
    y: 0,
    coord_locked: false,
    review_status: 'confirmed',
    vendor_model: 'Cisco',
    is_ring_aggregator: false,
    drill_target_sala: '',
  };
}

describe('breadcrumb & dynamic topology title resolution', () => {
  it('resolves active topology dynamically from $sala, URL fallback, meta.sala_id, or common hostname prefix', () => {
    const mqNodes = [makeNode('SIM-MQ01-CORE-01'), makeNode('SIM-MQ01-DIST-01')];

    // 1) Variável $sala resolvida ao vivo tem prioridade máxima
    expect(
      resolveActiveTopologyId({
        resolvedVariable: 'sim-mq01',
        salaVarName: 'sala',
        urlParamValue: 'sim-se01',
        metaSalaId: 'sim-se01',
        nodes: mqNodes,
      })
    ).toBe('sim-mq01');

    // 2) Se $sala vier literal '${sala}', cai para URL var-sala
    expect(
      resolveActiveTopologyId({
        resolvedVariable: '${sala}',
        salaVarName: 'sala',
        urlParamValue: 'usina-02',
        metaSalaId: 'meta-01',
        nodes: mqNodes,
      })
    ).toBe('usina-02');

    // 3) Se não houver $sala nem URL, usa meta.sala_id
    expect(
      resolveActiveTopologyId({
        resolvedVariable: '${sala}',
        salaVarName: 'sala',
        metaSalaId: 'porto-sul',
        nodes: mqNodes,
      })
    ).toBe('porto-sul');

    // 4) Se não houver nenhum dos anteriores, infere prefixo comum dos hostnames sem hardcode
    expect(inferTopologyIdFromNodes(mqNodes)).toBe('SIM-MQ01');
    expect(
      resolveActiveTopologyId({
        resolvedVariable: '${sala}',
        salaVarName: 'sala',
        nodes: mqNodes,
      })
    ).toBe('SIM-MQ01');
  });

  it('maintains drill-through hierarchy stack and unwinds cleanly when navigating back to an ancestor', () => {
    let trail: string[] = [];
    trail = updateSalaBreadcrumbTrail(trail, 'sim-se01');
    expect(trail).toEqual(['sim-se01']);

    trail = updateSalaBreadcrumbTrail(trail, 'sim-mq01');
    expect(trail).toEqual(['sim-se01', 'sim-mq01']);

    trail = updateSalaBreadcrumbTrail(trail, 'sub-area-3');
    expect(trail).toEqual(['sim-se01', 'sim-mq01', 'sub-area-3']);

    // Clicar no ancestral 'sim-se01' recua a pilha até ele
    trail = updateSalaBreadcrumbTrail(trail, 'sim-se01');
    expect(trail).toEqual(['sim-se01']);
  });

  it('builds folder-style breadcrumb items across sala -> ring -> focused node with only the last item marked current', () => {
    const items = buildBreadcrumbItems({
      salaTrail: ['sim-se01', 'sim-mq01'],
      activeSala: 'sim-mq01',
      activeRing: 'ANEL-01',
      focusedNodeLabel: 'A01-SW05',
    });

    expect(items.map((i) => `${i.kind}:${i.label}:${i.isCurrent}`)).toEqual([
      'sala:SIM-SE01:false',
      'sala:SIM-MQ01:false',
      'ring:ANEL-01:false',
      'node:A01-SW05:true',
    ]);

    const isolatedItems = buildBreadcrumbItems({
      salaTrail: ['sim-se01', 'sim-mq01'],
      activeSala: 'sim-mq01',
      activeRing: null,
      focusedNodeLabel: null,
      isolatedPathLabel: 'A01-SW05',
    });

    expect(isolatedItems.map((i) => `${i.kind}:${i.label}:${i.isCurrent}`)).toEqual([
      'sala:SIM-SE01:false',
      'sala:SIM-MQ01:false',
      'path:A01-SW05 (CAMINHO):true',
    ]);
  });

  it('never keeps SIM-SE01 as a phantom parent on direct dashboard open, preserving hierarchy only on explicit drill-through', () => {
    // Simula resquício antigo de SIM-SE01 no sessionStorage
    saveStoredSalaTrail(['sim-se01', 'sim-mq07']);

    // Abrir diretamente o dashboard de SIM-DC01 ou SIM-SE10 deve resetar para apenas a sala atual!
    expect(resolveSalaTrailOnTopologyLoad({ activeSala: 'sim-dc01' })).toEqual(['sim-dc01']);
    expect(resolveSalaTrailOnTopologyLoad({ activeSala: 'sim-se10' })).toEqual(['sim-se10']);

    // Bloqueia tokens reservados de tempo do Grafana (ex.: "now-15m" do Time Picker)
    expect(
      resolveSalaTrailOnTopologyLoad({ activeSala: 'sim-se06', urlFromParam: 'now-15m' })
    ).toEqual(['sim-se06']);

    // Quando o operador navega via URL de drill-through (?valeFrom=sim-se06), preserva o ancestral real
    // mesmo em múltiplos renders consecutivos (redirect de slug ou refresh de 30s do Grafana!)
    expect(
      resolveSalaTrailOnTopologyLoad({ activeSala: 'sim-mq12', urlFromParam: 'sim-se06' })
    ).toEqual(['sim-se06', 'sim-mq12']);
    expect(resolveSalaTrailOnTopologyLoad({ activeSala: 'sim-mq12' })).toEqual([
      'sim-se06',
      'sim-mq12',
    ]);

    // Mas se abrir qualquer OUTRO dashboard pela pasta (ex.: sim-dc01), descarta a trilha anterior na hora!
    expect(resolveSalaTrailOnTopologyLoad({ activeSala: 'sim-dc01' })).toEqual(['sim-dc01']);

    // Ou quando disparou markPendingDrillThrough no clique do portal de um switch
    markPendingDrillThrough(['sim-se08', 'sim-mq20'], 'sim-mq20');
    expect(resolveSalaTrailOnTopologyLoad({ activeSala: 'sim-mq20' })).toEqual([
      'sim-se08',
      'sim-mq20',
    ]);

    // fixedTopologyId tem precedência explícita em dashboards dedicados sem variável $sala
    expect(
      resolveActiveTopologyId({
        fixedTopologyId: 'sim-dc01',
        resolvedVariable: '${sala}',
        salaVarName: 'sala',
        nodes: [],
      })
    ).toBe('sim-dc01');
  });
});

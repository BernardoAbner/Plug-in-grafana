import * as fs from 'fs';
import * as path from 'path';
import { NODE_HEIGHT, NODE_WIDTH } from '../components/SwitchNode';
import { EdgeDevice, TopologyEdge, TopologyNode } from '../types';
import { BoxRect, boxesOverlap, resolveEdgeBadgeContent } from './edgeLabelLayout';
import { analyzeTopologyGraph } from './graphIntelligence';
import { computeStructuredTopologyLayout } from './layoutOrganizer';
import { canIsolateNodePath, extractUpstreamPathSubgraph } from './pathExtractor';
import { buildSimulatedTelemetry } from './telemetrySimulator';
import { computeFullTopologyRouting } from './trackRouter';

interface RawLabDataset {
  nodes: TopologyNode[];
  edges: TopologyEdge[];
  edge_devices?: EdgeDevice[];
}

function loadLabDataset(filename: string): RawLabDataset {
  const fullPath = path.resolve(__dirname, '../../lab_casa_grafana', filename);
  const raw = JSON.parse(fs.readFileSync(fullPath, 'utf-8')) as RawLabDataset;
  const nodeIds = new Set(raw.nodes.map((n) => n.node_id));
  return {
    nodes: raw.nodes.map((n) => ({ ...n })),
    edges: raw.edges
      .filter((e) => nodeIds.has(e.source_id) && nodeIds.has(e.target_id))
      .map((e) => ({ ...e })),
    edge_devices: raw.edge_devices ?? [],
  };
}

describe('pathExtractor — Isolar caminho (Mini-Topologia Sob Demanda)', () => {
  it('SIM-SE01: extracts full redundant ring ANEL-02 (both legs + REP ALT + DOWN) + redundant DIST path to CORE, excluding sibling rings', () => {
    const se01 = loadLabDataset('topology_sim-se01.json');
    const simTel = buildSimulatedTelemetry('incident_demo', se01.nodes, se01.edges, se01.edge_devices ?? [])!;
    const analysis = analyzeTopologyGraph(
      se01.nodes,
      se01.edges,
      simTel.byNodeId,
      simTel.byEdgeId,
      se01.edge_devices ?? []
    );

    // CORE único não precisa isolar caminho upstream
    expect(canIsolateNodePath('SIM-SE01-CORE-01', se01.nodes, se01.edges)).toBe(false);
    expect(canIsolateNodePath('SIM-SE01-A02-SW05', se01.nodes, se01.edges)).toBe(true);

    const res = extractUpstreamPathSubgraph({
      targetNodeId: 'SIM-SE01-A02-SW05',
      nodes: se01.nodes,
      edges: se01.edges,
      byNodeId: simTel.byNodeId,
      byEdgeId: simTel.byEdgeId,
      graphAnalysis: analysis,
    })!;

    expect(res).not.toBeNull();
    expect(res.rootLabel).toBe('CORE-01');

    // Inclui todos os 9 switches do ANEL-02 + DIST-02 + redundância DIST-01 & DIST-03 + CORE-01
    expect(res.nodeIds.has('SIM-SE01-A02-SW01')).toBe(true);
    expect(res.nodeIds.has('SIM-SE01-A02-SW02')).toBe(true); // Nó DOWN preservado para diagnóstico!
    expect(res.nodeIds.has('SIM-SE01-A02-SW05')).toBe(true);
    expect(res.nodeIds.has('SIM-SE01-A02-SW06')).toBe(true);
    expect(res.nodeIds.has('SIM-SE01-DIST-02')).toBe(true);
    expect(res.nodeIds.has('SIM-SE01-DIST-01')).toBe(true);
    expect(res.nodeIds.has('SIM-SE01-DIST-03')).toBe(true);
    expect(res.nodeIds.has('SIM-SE01-CORE-01')).toBe(true);

    // Inclui enlace REP ALT do anel (LNK-010)
    expect(res.edgeIds.has('LNK-010')).toBe(true);

    // Exclui anéis irmãos e DISTs fora do trajeto
    expect(res.nodeIds.has('SIM-SE01-A01-SW01')).toBe(false);
    expect(res.nodeIds.has('SIM-SE01-A04-SW01')).toBe(false);
    expect(res.nodeIds.has('SIM-SE01-A07-SW01')).toBe(false);
    expect(res.nodeIds.has('SIM-SE01-DIST-04')).toBe(false);
    expect(res.nodeIds.has('SIM-SE01-DIST-06')).toBe(false);

    // Com A02-SW02 fora, o trajeto continua alcançável pela outra perna, porém degradado
    expect(res.healthStatus).toBe('degraded');
  });

  it('SIM-SE01: extracts pure linear chain for non-redundant radial ANEL-06 without sibling switch', () => {
    const se01 = loadLabDataset('topology_sim-se01.json');
    const normalTel = buildSimulatedTelemetry('normal', se01.nodes, se01.edges, se01.edge_devices ?? [])!;
    const res = extractUpstreamPathSubgraph({
      targetNodeId: 'SIM-SE01-A06-SW01',
      nodes: se01.nodes,
      edges: se01.edges,
      byNodeId: normalTel.byNodeId,
      byEdgeId: normalTel.byEdgeId,
    })!;

    expect(res.nodeIds.has('SIM-SE01-A06-SW01')).toBe(true);
    expect(res.nodeIds.has('SIM-SE01-DIST-03')).toBe(true);
    expect(res.nodeIds.has('SIM-SE01-CORE-01')).toBe(true);
    // Inclui backup de backbone DIST-03 -> DIST-02 -> DIST-01 -> CORE-01, mas exclui irmão radial A06-SW02
    expect(res.nodeIds.has('SIM-SE01-A06-SW02')).toBe(false);
    expect(res.downstreamCount).toBe(0);
    // Acesso radial tem ponto único de falha (A06-SW01 <-> DIST-03)
    expect(res.healthStatus).toBe('no_redundancy');
  });

  it('SIM-SE01: eliminates false single-path warning on rings attached to DIST-01/DIST-03 via backbone redundancy', () => {
    const se01 = loadLabDataset('topology_sim-se01.json');
    const normalTel = buildSimulatedTelemetry('normal', se01.nodes, se01.edges, se01.edge_devices ?? [])!;

    const resA01 = extractUpstreamPathSubgraph({
      targetNodeId: 'SIM-SE01-A01-SW01',
      nodes: se01.nodes,
      edges: se01.edges,
      byNodeId: normalTel.byNodeId,
      byEdgeId: normalTel.byEdgeId,
    })!;
    expect(resA01.nodeIds.has('SIM-SE01-DIST-01')).toBe(true);
    expect(resA01.nodeIds.has('SIM-SE01-DIST-02')).toBe(true);
    expect(resA01.nodeIds.has('SIM-SE01-DIST-03')).toBe(true);
    expect(resA01.nodeIds.has('SIM-SE01-CORE-01')).toBe(true);
    expect(resA01.downstreamCount).toBe(0);
    expect(resA01.healthStatus).toBe('redundant');

    const resA04 = extractUpstreamPathSubgraph({
      targetNodeId: 'SIM-SE01-A04-SW01',
      nodes: se01.nodes,
      edges: se01.edges,
      byNodeId: normalTel.byNodeId,
      byEdgeId: normalTel.byEdgeId,
    })!;
    expect(resA04.healthStatus).toBe('redundant');
    expect(resA04.nodeIds.has('SIM-SE01-DIST-04')).toBe(false);

    // ANEL-07: clicar em A07-SW06 (meio da perna direita) ou A07-SW07 (base) deve destacar o ANEL-07 completo + DIST-05 + CORE-01
    const resA07Mid = extractUpstreamPathSubgraph({
      targetNodeId: 'SIM-SE01-A07-SW06',
      nodes: se01.nodes,
      edges: se01.edges,
      byNodeId: normalTel.byNodeId,
      byEdgeId: normalTel.byEdgeId,
    })!;
    const resA07Bottom = extractUpstreamPathSubgraph({
      targetNodeId: 'SIM-SE01-A07-SW07',
      nodes: se01.nodes,
      edges: se01.edges,
      byNodeId: normalTel.byNodeId,
      byEdgeId: normalTel.byEdgeId,
    })!;
    expect(Array.from(resA07Mid.nodeIds).sort()).toEqual(Array.from(resA07Bottom.nodeIds).sort());
    expect(resA07Mid.nodeIds.has('SIM-SE01-A07-SW01')).toBe(true);
    expect(resA07Mid.nodeIds.has('SIM-SE01-A07-SW04')).toBe(true);
    expect(resA07Mid.nodeIds.has('SIM-SE01-DIST-05')).toBe(true);
    expect(resA07Mid.nodeIds.has('SIM-SE01-CORE-01')).toBe(true);
    expect(resA07Mid.healthStatus).toBe('redundant');
  });

  it('SIM-SE01: isolates distribution switch DIST-02 with upstream backbone to CORE + downstream dependent rings (ANEL-02 & ANEL-03)', () => {
    const se01 = loadLabDataset('topology_sim-se01.json');
    const normalTel = buildSimulatedTelemetry('normal', se01.nodes, se01.edges, se01.edge_devices ?? [])!;
    const res = extractUpstreamPathSubgraph({
      targetNodeId: 'SIM-SE01-DIST-02',
      nodes: se01.nodes,
      edges: se01.edges,
      byNodeId: normalTel.byNodeId,
      byEdgeId: normalTel.byEdgeId,
    })!;

    // Upstream: DIST-01, DIST-03, CORE-01
    expect(Array.from(res.upstreamNodeIds).sort()).toEqual([
      'SIM-SE01-CORE-01',
      'SIM-SE01-DIST-01',
      'SIM-SE01-DIST-03',
    ]);
    expect(res.upstreamCount).toBe(3);

    // Downstream: ANEL-02 (9 switches) + ANEL-03 (4 switches) = 13 dependentes
    expect(res.downstreamCount).toBe(13);
    expect(res.downstreamNodeIds.has('SIM-SE01-A02-SW05')).toBe(true);
    expect(res.downstreamNodeIds.has('SIM-SE01-A03-SW01')).toBe(true);
    // Exclui anéis não dependentes de DIST-02 e DISTs irrelevantes
    expect(res.nodeIds.has('SIM-SE01-A01-SW01')).toBe(false);
    expect(res.nodeIds.has('SIM-SE01-A04-SW01')).toBe(false);
    expect(res.nodeIds.has('SIM-SE01-DIST-04')).toBe(false);
    expect(res.healthStatus).toBe('redundant');
  });

  it('SIM-MQ01: includes full PONTE RF bridges + ANEL-01 cycle (and spur only when spur node is selected), excluding ANEL-02', () => {
    const mq01 = loadLabDataset('topology_sim-mq01.json');
    const normalTel = buildSimulatedTelemetry('normal', mq01.nodes, mq01.edges, mq01.edge_devices ?? [])!;

    // Selecionando nó do ciclo (A01-SW05): inclui ciclo ANEL-01 + DIST-01 + 4 rádios RF + CORE-01
    const resCycle = extractUpstreamPathSubgraph({
      targetNodeId: 'SIM-MQ01-A01-SW05',
      nodes: mq01.nodes,
      edges: mq01.edges,
      byNodeId: normalTel.byNodeId,
      byEdgeId: normalTel.byEdgeId,
    })!;

    expect(resCycle.nodeIds.has('SIM-MQ01-CORE-01')).toBe(true);
    expect(resCycle.nodeIds.has('SIM-MQ01-DIST-01')).toBe(true);
    expect(resCycle.nodeIds.has('SIM-MQ01-RAD-01')).toBe(true);
    expect(resCycle.nodeIds.has('SIM-MQ01-RAD-02')).toBe(true);
    expect(resCycle.nodeIds.has('SIM-MQ01-RAD-03')).toBe(true);
    expect(resCycle.nodeIds.has('SIM-MQ01-RAD-04')).toBe(true);
    expect(resCycle.nodeIds.has('SIM-MQ01-A01-SW01')).toBe(true);
    expect(resCycle.nodeIds.has('SIM-MQ01-A01-SW08')).toBe(true);
    // Exclui ANEL-02 e cauda SW06/SW07 que não estão no caminho de SW05
    expect(resCycle.nodeIds.has('SIM-MQ01-A02-SW01')).toBe(false);
    expect(resCycle.nodeIds.has('SIM-MQ01-A01-SW06')).toBe(false);
    expect(resCycle.healthStatus).toBe('redundant');

    // Selecionando nó da cauda/spur (A01-SW06): inclui SW06 -> SW07 -> SW08 + ciclo + PONTE RF + CORE
    const resSpur = extractUpstreamPathSubgraph({
      targetNodeId: 'SIM-MQ01-A01-SW06',
      nodes: mq01.nodes,
      edges: mq01.edges,
      byNodeId: normalTel.byNodeId,
      byEdgeId: normalTel.byEdgeId,
    })!;
    expect(resSpur.nodeIds.has('SIM-MQ01-A01-SW06')).toBe(true);
    expect(resSpur.nodeIds.has('SIM-MQ01-A01-SW07')).toBe(true);
    expect(resSpur.nodeIds.has('SIM-MQ01-A01-SW08')).toBe(true);
    expect(resSpur.nodeIds.has('SIM-MQ01-RAD-01')).toBe(true);
    expect(resSpur.nodeIds.has('SIM-MQ01-A02-SW01')).toBe(false);
    // Cauda tem ponto único de falha (SW06-SW07)
    expect(resSpur.healthStatus).toBe('no_redundancy');

    // Selecionando A01-SW08 (nó do ciclo que alimenta a cauda SW07 -> SW06): inclui cauda em downstreamNodeIds
    const resSpurParent = extractUpstreamPathSubgraph({
      targetNodeId: 'SIM-MQ01-A01-SW08',
      nodes: mq01.nodes,
      edges: mq01.edges,
      byNodeId: normalTel.byNodeId,
      byEdgeId: normalTel.byEdgeId,
    })!;
    expect(Array.from(resSpurParent.downstreamNodeIds).sort()).toEqual([
      'SIM-MQ01-A01-SW06',
      'SIM-MQ01-A01-SW07',
    ]);
    expect(resSpurParent.downstreamCount).toBe(2);
    expect(resSpurParent.healthStatus).toBe('redundant');
  });

  it('Isolated mini-topologies preserve 0 node/badge collisions through the orthogonal track router', () => {
    const cases: Array<{ file: string; targetId: string }> = [
      { file: 'topology_sim-se01.json', targetId: 'SIM-SE01-A02-SW05' },
      { file: 'topology_sim-se01.json', targetId: 'SIM-SE01-DIST-02' },
      { file: 'topology_sim-se01.json', targetId: 'SIM-SE01-A06-SW01' },
      { file: 'topology_sim-mq01.json', targetId: 'SIM-MQ01-A01-SW05' },
      { file: 'topology_sim-mq01.json', targetId: 'SIM-MQ01-A01-SW08' },
    ];

    for (const c of cases) {
      const ds = loadLabDataset(c.file);
      const simTel = buildSimulatedTelemetry('incident_demo', ds.nodes, ds.edges, ds.edge_devices ?? [])!;
      const res = extractUpstreamPathSubgraph({
        targetNodeId: c.targetId,
        nodes: ds.nodes,
        edges: ds.edges,
        byNodeId: simTel.byNodeId,
        byEdgeId: simTel.byEdgeId,
      })!;

      const subNodes = ds.nodes
        .filter((n) => res.nodeIds.has(n.node_id))
        .map((n) => ({ ...n, coord_locked: false }));
      const subEdges = ds.edges.filter((e) => res.edgeIds.has(e.edge_id));

      const laidOut = computeStructuredTopologyLayout(subNodes, subEdges, {
        cardWidth: NODE_WIDTH,
        cardHeight: NODE_HEIGHT,
        autoLayout: true,
      });

      const badgeMap: Record<string, { text: string; hasIcon?: boolean }> = {};
      for (const e of subEdges) {
        const content = resolveEdgeBadgeContent({
          topologyEdge: e,
          telemetry: simTel.byEdgeId[e.edge_id],
          visualLayer: 'operation',
          showPortLabels: true,
        });
        if (content.text) {
          badgeMap[e.edge_id] = { text: content.text, hasIcon: content.iconKind !== null };
        }
      }

      const routed = computeFullTopologyRouting({
        nodes: laidOut,
        edges: subEdges,
        lineStyle: 'smoothstep',
        cardWidth: NODE_WIDTH,
        cardHeight: NODE_HEIGHT,
        badgeTextByEdgeId: badgeMap,
      });

      const nodeBoxes: BoxRect[] = laidOut.map((n) => ({
        x: n.x,
        y: n.y,
        width: NODE_WIDTH,
        height: NODE_HEIGHT,
      }));
      for (let i = 0; i < nodeBoxes.length; i++) {
        for (let j = i + 1; j < nodeBoxes.length; j++) {
          expect(boxesOverlap(nodeBoxes[i], nodeBoxes[j], 0)).toBe(false);
        }
      }

      const labels = Object.values(routed.labelsByEdgeId);
      for (let i = 0; i < labels.length; i++) {
        const boxA: BoxRect = {
          x: labels[i].x - labels[i].width / 2,
          y: labels[i].y - labels[i].height / 2,
          width: labels[i].width,
          height: labels[i].height,
        };
        for (let j = i + 1; j < labels.length; j++) {
          const boxB: BoxRect = {
            x: labels[j].x - labels[j].width / 2,
            y: labels[j].y - labels[j].height / 2,
            width: labels[j].width,
            height: labels[j].height,
          };
          expect(boxesOverlap(boxA, boxB, 0)).toBe(false);
        }
        for (const nb of nodeBoxes) {
          expect(boxesOverlap(boxA, nb, 0)).toBe(false);
        }
      }
    }
  });
});

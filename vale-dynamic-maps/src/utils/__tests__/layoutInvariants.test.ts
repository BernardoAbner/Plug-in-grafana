import * as fs from 'fs';
import * as path from 'path';
import { NODE_HEIGHT, NODE_WIDTH } from '../../components/SwitchNode';
import { EdgeLineStyle, TopologyEdge, TopologyNode } from '../../types';
import { BoxRect, boxesOverlap, resolveEdgeBadgeContent } from '../edgeLabelLayout';
import {
  computeStructuredTopologyLayout,
  RING_COL_GAP,
  RING_GAP_X,
  RING_PAD_BOTTOM,
  RING_PAD_TOP,
  RING_PAD_X,
  RING_ROW_GAP,
} from '../layoutOrganizer';
import { ObstacleRect, segmentIntersectsRect } from '../obstacleRouter';
import { buildCircularRingView } from '../ringLayout';
import { buildSimulatedTelemetry } from '../telemetrySimulator';
import {
  computeFullTopologyRouting,
  computeGroupHeaderKeepOutBoxes,
  isRadioEquipment,
} from '../trackRouter';

interface RawLabDataset {
  nodes: TopologyNode[];
  edges: TopologyEdge[];
}

function loadLabDataset(filename: string): RawLabDataset {
  const fullPath = path.resolve(__dirname, '../../../lab_casa_grafana', filename);
  const raw = JSON.parse(fs.readFileSync(fullPath, 'utf-8')) as RawLabDataset;
  const nodeIds = new Set(raw.nodes.map((n) => n.node_id));
  return {
    nodes: raw.nodes.map((n) => ({ ...n })),
    edges: raw.edges
      .filter((e) => nodeIds.has(e.source_id) && nodeIds.has(e.target_id))
      .map((e) => ({ ...e })),
  };
}

function buildBadgeMap(edges: TopologyEdge[]): Record<string, { text: string; hasIcon?: boolean }> {
  const map: Record<string, { text: string; hasIcon?: boolean }> = {};
  for (const edge of edges) {
    const content = resolveEdgeBadgeContent({
      topologyEdge: edge,
      visualLayer: 'operation',
      showPortLabels: true,
    });
    if (content.text) {
      map[edge.edge_id] = {
        text: content.text,
        hasIcon: content.iconKind !== null,
      };
    }
  }
  return map;
}

/**
 * Valida matematicamente as 4 invariantes geométricas inegociáveis de topologia:
 *  1) 0 colisões entre bounding boxes de nós
 *  2) 0 colisões entre bounding boxes de badges de enlace
 *  3) 0 colisões entre badges de enlace e bounding boxes de nós
 *  4) 0 arestas atravessando o interior de um nó intermediário
 */
function assertAllGeometricInvariants(
  scenarioName: string,
  rawNodes: TopologyNode[],
  rawEdges: TopologyEdge[],
  lineStyle: EdgeLineStyle = 'smoothstep'
) {
  const laidOutNodes = computeStructuredTopologyLayout(rawNodes, rawEdges, {
    cardWidth: NODE_WIDTH,
    cardHeight: NODE_HEIGHT,
    autoLayout: true,
  });

  const badgeTextByEdgeId = buildBadgeMap(rawEdges);
  const routing = computeFullTopologyRouting({
    nodes: laidOutNodes,
    edges: rawEdges,
    lineStyle,
    cardWidth: NODE_WIDTH,
    cardHeight: NODE_HEIGHT,
    badgeTextByEdgeId,
  });

  const nodeBoxes: Array<{ id: string; box: BoxRect }> = laidOutNodes.map((n) => ({
    id: n.node_id,
    box: { x: n.x, y: n.y, width: NODE_WIDTH, height: NODE_HEIGHT },
  }));

  // Invariante 1: 0 colisões entre bounding boxes de nós
  const nodeCollisions: string[] = [];
  for (let i = 0; i < nodeBoxes.length; i++) {
    for (let j = i + 1; j < nodeBoxes.length; j++) {
      if (boxesOverlap(nodeBoxes[i].box, nodeBoxes[j].box, 0)) {
        nodeCollisions.push(`${nodeBoxes[i].id} <-> ${nodeBoxes[j].id}`);
      }
    }
  }
  expect({ scenarioName, lineStyle, nodeCollisions }).toEqual({
    scenarioName,
    lineStyle,
    nodeCollisions: [],
  });

  // Invariante 2: 0 colisões entre bounding boxes de badges de enlace
  const labels = Object.values(routing.labelsByEdgeId);
  const badgeBoxes: Array<{ edgeId: string; box: BoxRect }> = labels.map((lbl) => ({
    edgeId: lbl.edgeId,
    box: {
      x: lbl.x - lbl.width / 2,
      y: lbl.y - lbl.height / 2,
      width: lbl.width,
      height: lbl.height,
    },
  }));

  const badgeCollisions: string[] = [];
  for (let i = 0; i < badgeBoxes.length; i++) {
    for (let j = i + 1; j < badgeBoxes.length; j++) {
      if (boxesOverlap(badgeBoxes[i].box, badgeBoxes[j].box, 0)) {
        badgeCollisions.push(`${badgeBoxes[i].edgeId} <-> ${badgeBoxes[j].edgeId}`);
      }
    }
  }
  expect({ scenarioName, lineStyle, badgeCollisions }).toEqual({
    scenarioName,
    lineStyle,
    badgeCollisions: [],
  });

  // Invariante 3: 0 colisões entre badges de enlace e bounding boxes de nós
  const badgeNodeCollisions: string[] = [];
  for (const bb of badgeBoxes) {
    for (const nb of nodeBoxes) {
      if (boxesOverlap(bb.box, nb.box, 0)) {
        badgeNodeCollisions.push(`badge(${bb.edgeId}) <-> node(${nb.id})`);
      }
    }
  }
  expect({ scenarioName, lineStyle, badgeNodeCollisions }).toEqual({
    scenarioName,
    lineStyle,
    badgeNodeCollisions: [],
  });

  // Invariante 4: Nenhuma aresta atravessando o interior de um nó intermediário
  const edgeInteriorCrossings: string[] = [];
  for (const edge of rawEdges) {
    const pre = routing.byEdgeId[edge.edge_id];
    expect(pre).toBeDefined();
    const pts = pre.points;
    for (let s = 0; s < pts.length - 1; s++) {
      const p0 = pts[s];
      const p1 = pts[s + 1];
      for (const n of laidOutNodes) {
        if (n.node_id === edge.source_id || n.node_id === edge.target_id) {
          continue;
        }
        const interiorRect: ObstacleRect = {
          id: n.node_id,
          x: n.x + 2,
          y: n.y + 2,
          width: NODE_WIDTH - 4,
          height: NODE_HEIGHT - 4,
        };
        if (segmentIntersectsRect(p0.x, p0.y, p1.x, p1.y, interiorRect, 0)) {
          edgeInteriorCrossings.push(`edge(${edge.edge_id}) seg#${s} crosses node(${n.node_id})`);
        }
      }
    }
  }
  expect({ scenarioName, lineStyle, edgeInteriorCrossings }).toEqual({
    scenarioName,
    lineStyle,
    edgeInteriorCrossings: [],
  });

  return { laidOutNodes, routing };
}

function makeSyntheticNode(
  id: string,
  role: string,
  ringId: string,
  x = 0,
  y = 0
): TopologyNode {
  return {
    node_id: id,
    hostname: id,
    label: id,
    ip: '10.250.99.1',
    ring_id: ringId,
    role,
    x,
    y,
    coord_locked: false,
    review_status: 'confirmed',
    vendor_model: 'Cisco IE-4000',
    is_ring_aggregator: role === 'core' || role === 'distribution',
    drill_target_sala: '',
  };
}

function makeSyntheticEdge(
  id: string,
  src: string,
  dst: string,
  ringId: string,
  opts?: { srcPort?: string; dstPort?: string; isRf?: boolean; isBlocked?: boolean }
): TopologyEdge {
  const isRf = opts?.isRf ?? false;
  return {
    edge_id: id,
    source_id: src,
    target_id: dst,
    source_port: opts?.srcPort ?? (isRf ? 'RF1' : 'Gi1/0/12'),
    target_port: opts?.dstPort ?? (isRf ? 'RF1' : 'Gi1/0/12'),
    ring_id: ringId,
    speed_mbps: isRf ? 100 : 1000,
    media_type: isRf ? 'RF' : 'FO_Multimodo_1Gb',
    is_rf: isRf,
    is_blocked: opts?.isBlocked ?? false,
    review_status: 'confirmed',
  };
}

describe('layoutInvariants — Blindagem Geométrica para 30-50 Mapas OT', () => {
  it('Scenario 1: Real dataset sim-se01 (40 switches, 7 grupos) satisfies all geometric & ring invariants', () => {
    const se01 = loadLabDataset('topology_sim-se01.json');
    expect(se01.nodes.length).toBe(40);

    const { laidOutNodes } = assertAllGeometricInvariants('sim-se01', se01.nodes, se01.edges, 'smoothstep');
    assertAllGeometricInvariants('sim-se01', se01.nodes, se01.edges, 'straight');
    assertAllGeometricInvariants('sim-se01', se01.nodes, se01.edges, 'bezier');

    const anel02 = laidOutNodes.filter((n) => n.ring_id === 'ANEL-02');
    const anel06 = laidOutNodes.filter((n) => n.ring_id === 'ANEL-06');
    const anel03 = laidOutNodes.filter((n) => n.ring_id === 'ANEL-03');

    const colXs03 = Array.from(new Set(anel03.map((n) => n.x))).sort((a, b) => a - b);
    expect(colXs03.length).toBe(2);
    const clearColGap03 = colXs03[1] - (colXs03[0] + NODE_WIDTH);
    expect(clearColGap03).toBeGreaterThanOrEqual(180);
    expect(clearColGap03).toBe(RING_COL_GAP);

    const rowYs02 = Array.from(new Set(anel02.map((n) => n.y))).sort((a, b) => a - b);
    expect(rowYs02.length).toBe(5);
    const clearRowGap02 = rowYs02[1] - (rowYs02[0] + NODE_HEIGHT);
    expect(clearRowGap02).toBeGreaterThanOrEqual(76);
    expect(clearRowGap02).toBe(RING_ROW_GAP);

    const heightAnel02 =
      Math.max(...anel02.map((n) => n.y + NODE_HEIGHT)) -
      Math.min(...anel02.map((n) => n.y)) +
      RING_PAD_TOP +
      RING_PAD_BOTTOM;
    const heightAnel06 =
      Math.max(...anel06.map((n) => n.y + NODE_HEIGHT)) -
      Math.min(...anel06.map((n) => n.y)) +
      RING_PAD_TOP +
      RING_PAD_BOTTOM;
    expect(heightAnel06).toBeLessThan(heightAnel02);

    const ringBounds = ['ANEL-01', 'ANEL-02', 'ANEL-03', 'ANEL-04', 'ANEL-05', 'ANEL-06', 'ANEL-07'].map(
      (rid) => {
        const rNodes = laidOutNodes.filter((n) => n.ring_id === rid);
        return {
          rid,
          left: Math.min(...rNodes.map((n) => n.x)) - RING_PAD_X,
          right: Math.max(...rNodes.map((n) => n.x + NODE_WIDTH)) + RING_PAD_X,
        };
      }
    );
    for (let i = 0; i < ringBounds.length - 1; i++) {
      expect(ringBounds[i + 1].left - ringBounds[i].right).toBeGreaterThanOrEqual(48);
      expect(ringBounds[i + 1].left - ringBounds[i].right).toBe(RING_GAP_X);
    }
  });

  it('Scenario 2: Real dataset sim-mq01 (Ponte RF dupla + 2 anéis REP) satisfies all geometric & RF invariants', () => {
    const mq01 = loadLabDataset('topology_sim-mq01.json');
    expect(mq01.nodes.length).toBe(20);

    const { laidOutNodes } = assertAllGeometricInvariants('sim-mq01', mq01.nodes, mq01.edges, 'smoothstep');
    assertAllGeometricInvariants('sim-mq01', mq01.nodes, mq01.edges, 'straight');
    assertAllGeometricInvariants('sim-mq01', mq01.nodes, mq01.edges, 'bezier');

    const byId = new Map(laidOutNodes.map((n) => [n.node_id, n]));
    const rfEdges = mq01.edges.filter((e) => e.is_rf || e.media_type === 'RF');
    expect(rfEdges.length).toBe(2);

    for (const rfEdge of rfEdges) {
      const a = byId.get(rfEdge.source_id)!;
      const b = byId.get(rfEdge.target_id)!;
      expect(isRadioEquipment(a, mq01.edges)).toBe(true);
      expect(isRadioEquipment(b, mq01.edges)).toBe(true);
      expect(a.y).toBe(b.y);
      const left = a.x <= b.x ? a : b;
      const right = a.x <= b.x ? b : a;
      expect(right.x - (left.x + NODE_WIDTH)).toBeGreaterThanOrEqual(220);
    }
  });

  it('Scenario 3 (Synthetic Stress A): Dynamic +3 switches added to ANEL-03 and -1 switch removed from ANEL-04', () => {
    const se01 = loadLabDataset('topology_sim-se01.json');
    let nodes = [...se01.nodes];
    let edges = [...se01.edges];

    nodes = nodes.filter((n) => n.node_id !== 'SIM-SE01-A04-SW03');
    edges = edges.filter(
      (e) => e.source_id !== 'SIM-SE01-A04-SW03' && e.target_id !== 'SIM-SE01-A04-SW03'
    );
    edges.push(
      makeSyntheticEdge('LNK-HEAL-A04', 'SIM-SE01-A04-SW02', 'SIM-SE01-A04-SW05', 'ANEL-04')
    );

    const newSw5 = makeSyntheticNode('SIM-SE01-A03-SW05', 'access', 'ANEL-03');
    const newSw6 = makeSyntheticNode('SIM-SE01-A03-SW06', 'access', 'ANEL-03');
    const newSw7 = makeSyntheticNode('SIM-SE01-A03-SW07', 'access', 'ANEL-03');
    nodes.push(newSw5, newSw6, newSw7);

    edges = edges.filter((e) => e.edge_id !== 'LNK-002');
    edges.push(
      makeSyntheticEdge('LNK-A03-N1', 'SIM-SE01-A03-SW02', 'SIM-SE01-A03-SW05', 'ANEL-03'),
      makeSyntheticEdge('LNK-A03-N2', 'SIM-SE01-A03-SW05', 'SIM-SE01-A03-SW06', 'ANEL-03'),
      makeSyntheticEdge('LNK-A03-N3', 'SIM-SE01-A03-SW06', 'SIM-SE01-A03-SW07', 'ANEL-03'),
      makeSyntheticEdge('LNK-A03-N4', 'SIM-SE01-A03-SW07', 'SIM-SE01-A03-SW04', 'ANEL-03')
    );

    assertAllGeometricInvariants('sim-se01-mutated(+3/-1)', nodes, edges, 'smoothstep');
  });

  it('Scenario 4 (Synthetic Stress B): 1 Distribution Switch with high fan-out to 6 simultaneous rings (12 uplinks)', () => {
    const nodes: TopologyNode[] = [
      makeSyntheticNode('STRESS-CORE-01', 'core', 'CORE'),
      makeSyntheticNode('STRESS-DIST-01', 'distribution', 'DIST'),
    ];
    const edges: TopologyEdge[] = [
      makeSyntheticEdge('E-CORE-DIST', 'STRESS-CORE-01', 'STRESS-DIST-01', 'BACKBONE', {
        srcPort: 'Te1/1/1',
        dstPort: 'Te1/1/1',
      }),
    ];

    const ringSizes = [3, 5, 4, 7, 6, 4];
    ringSizes.forEach((size, rIdx) => {
      const ringId = `ANEL-0${rIdx + 1}`;
      const swIds: string[] = [];
      for (let s = 1; s <= size; s++) {
        const swId = `R${rIdx + 1}-SW0${s}`;
        swIds.push(swId);
        nodes.push(makeSyntheticNode(swId, 'access', ringId));
      }

      edges.push(
        makeSyntheticEdge(`UP-${ringId}-A`, 'STRESS-DIST-01', swIds[0], ringId, {
          srcPort: `Gi1/0/${rIdx * 2 + 1}`,
          dstPort: 'Gi1/0/1',
        }),
        makeSyntheticEdge(`UP-${ringId}-B`, 'STRESS-DIST-01', swIds[swIds.length - 1], ringId, {
          srcPort: `Gi1/0/${rIdx * 2 + 2}`,
          dstPort: 'Gi1/0/2',
          isBlocked: true,
        })
      );

      for (let s = 0; s < swIds.length - 1; s++) {
        edges.push(
          makeSyntheticEdge(`RING-${ringId}-${s}`, swIds[s], swIds[s + 1], ringId, {
            srcPort: 'Gi1/0/11',
            dstPort: 'Gi1/0/12',
          })
        );
      }
    });

    assertAllGeometricInvariants('stress-fanout-6-rings', nodes, edges, 'smoothstep');
  });

  it('Scenario 5 (Synthetic Stress C): Yard machine with 3 parallel RF bridges + backbone + 2 REP rings', () => {
    const nodes: TopologyNode[] = [
      makeSyntheticNode('MQ-CORE-01', 'core', 'CORE'),
      makeSyntheticNode('MQ-RAD-B1', 'radio', 'RF-LINK'),
      makeSyntheticNode('MQ-RAD-B2', 'radio', 'RF-LINK'),
      makeSyntheticNode('MQ-RAD-B3', 'radio', 'RF-LINK'),
      makeSyntheticNode('MQ-RAD-R1', 'radio', 'RF-LINK'),
      makeSyntheticNode('MQ-RAD-R2', 'radio', 'RF-LINK'),
      makeSyntheticNode('MQ-RAD-R3', 'radio', 'RF-LINK'),
      makeSyntheticNode('MQ-DIST-01', 'distribution', 'DIST'),
    ];

    const edges: TopologyEdge[] = [];
    for (let i = 1; i <= 3; i++) {
      edges.push(
        makeSyntheticEdge(`RF-UP-${i}`, 'MQ-CORE-01', `MQ-RAD-B${i}`, 'RF-LINK', {
          srcPort: `Gi1/0/${i}`,
          dstPort: 'ETH1',
        }),
        makeSyntheticEdge(`RF-AIR-${i}`, `MQ-RAD-B${i}`, `MQ-RAD-R${i}`, 'RF-LINK', {
          srcPort: `RF${i}`,
          dstPort: `RF${i}`,
          isRf: true,
        }),
        makeSyntheticEdge(`RF-DN-${i}`, `MQ-RAD-R${i}`, 'MQ-DIST-01', 'RF-LINK', {
          srcPort: 'ETH1',
          dstPort: `Gi1/0/${i}`,
        })
      );
    }

    for (let r = 1; r <= 2; r++) {
      const ringId = `ANEL-0${r}`;
      const swIds = [1, 2, 3, 4, 5].map((s) => `MQ-A0${r}-SW0${s}`);
      swIds.forEach((id) => nodes.push(makeSyntheticNode(id, 'access', ringId)));

      edges.push(
        makeSyntheticEdge(`MQ-UP-${r}-1`, 'MQ-DIST-01', swIds[0], ringId, {
          srcPort: `Gi2/0/${r * 2 - 1}`,
          dstPort: 'Gi1/1',
        }),
        makeSyntheticEdge(`MQ-UP-${r}-2`, 'MQ-DIST-01', swIds[swIds.length - 1], ringId, {
          srcPort: `Gi2/0/${r * 2}`,
          dstPort: 'Gi1/2',
          isBlocked: true,
        })
      );
      for (let s = 0; s < swIds.length - 1; s++) {
        edges.push(
          makeSyntheticEdge(`MQ-CH-${r}-${s}`, swIds[s], swIds[s + 1], ringId, {
            srcPort: 'Gi1/1',
            dstPort: 'Gi1/2',
          })
        );
      }
    }

    const { laidOutNodes } = assertAllGeometricInvariants('stress-3-rf-bridges', nodes, edges, 'smoothstep');
    const byId = new Map(laidOutNodes.map((n) => [n.node_id, n]));

    const ys: number[] = [];
    for (let i = 1; i <= 3; i++) {
      const b = byId.get(`MQ-RAD-B${i}`)!;
      const r = byId.get(`MQ-RAD-R${i}`)!;
      expect(b.y).toBe(r.y);
      expect(r.x - (b.x + NODE_WIDTH)).toBeGreaterThanOrEqual(220);
      ys.push(b.y);
    }
    expect(ys[1]).toBeGreaterThan(ys[0] + NODE_HEIGHT);
    expect(ys[2]).toBeGreaterThan(ys[1] + NODE_HEIGHT);
  });

  it('Scenario 6: REP ALT + Incident telemetry badges and isolated Ring Views maintain 0 collisions', () => {
    for (const file of ['topology_sim-se01.json', 'topology_sim-mq01.json']) {
      const ds = loadLabDataset(file);
      const laidOut = computeStructuredTopologyLayout(ds.nodes, ds.edges, {
        cardWidth: NODE_WIDTH,
        cardHeight: NODE_HEIGHT,
        autoLayout: true,
      });
      const simTel = buildSimulatedTelemetry('incident_demo', laidOut, ds.edges, []);
      const badgeMap: Record<string, { text: string; hasIcon?: boolean }> = {};
      for (const e of ds.edges) {
        const c = resolveEdgeBadgeContent({
          topologyEdge: e,
          telemetry: simTel?.byEdgeId[e.edge_id],
          visualLayer: 'operation',
          showPortLabels: true,
        });
        if (c.text) {
          badgeMap[e.edge_id] = { text: c.text, hasIcon: c.iconKind !== null };
        }
      }

      const routed = computeFullTopologyRouting({
        nodes: laidOut,
        edges: ds.edges,
        lineStyle: 'smoothstep',
        cardWidth: NODE_WIDTH,
        cardHeight: NODE_HEIGHT,
        badgeTextByEdgeId: badgeMap,
      });

      const nodeBoxes = laidOut.map((n) => ({
        x: n.x,
        y: n.y,
        width: NODE_WIDTH,
        height: NODE_HEIGHT,
      }));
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

      const ringIds = Array.from(
        new Set(
          ds.nodes
            .map((n) => n.ring_id)
            .filter((r) => r && !['CORE', 'DIST', 'RF-LINK'].includes(r.toUpperCase()))
        )
      );
      for (const rid of ringIds) {
        const rv = buildCircularRingView(rid, laidOut, ds.edges);
        const rvRouting = computeFullTopologyRouting({
          nodes: rv.nodes,
          edges: rv.edges,
          lineStyle: 'smoothstep',
          cardWidth: NODE_WIDTH,
          cardHeight: NODE_HEIGHT,
          badgeTextByEdgeId: buildBadgeMap(rv.edges),
        });
        const rvNodeBoxes = rv.nodes.map((n) => ({
          x: n.x,
          y: n.y,
          width: NODE_WIDTH,
          height: NODE_HEIGHT,
        }));
        const rvLabels = Object.values(rvRouting.labelsByEdgeId);
        for (let i = 0; i < rvLabels.length; i++) {
          const boxA: BoxRect = {
            x: rvLabels[i].x - rvLabels[i].width / 2,
            y: rvLabels[i].y - rvLabels[i].height / 2,
            width: rvLabels[i].width,
            height: rvLabels[i].height,
          };
          for (let j = i + 1; j < rvLabels.length; j++) {
            const boxB: BoxRect = {
              x: rvLabels[j].x - rvLabels[j].width / 2,
              y: rvLabels[j].y - rvLabels[j].height / 2,
              width: rvLabels[j].width,
              height: rvLabels[j].height,
            };
            expect(boxesOverlap(boxA, boxB, 0)).toBe(false);
          }
          for (const nb of rvNodeBoxes) {
            expect(boxesOverlap(boxA, nb, 0)).toBe(false);
          }
        }
      }
    }
  });

  it('Scenario 7: SIM-MQ01 PONTE RF badges (RF1/RF2) are centered between radios with 0 overlap on PONTE RF header, and ANEL-01 lateral skip badge clears ANEL-02 border', () => {
    const mq01 = loadLabDataset('topology_sim-mq01.json');
    const laidOut = computeStructuredTopologyLayout(mq01.nodes, mq01.edges, {
      cardWidth: NODE_WIDTH,
      cardHeight: NODE_HEIGHT,
      autoLayout: true,
    });
    const simTel = buildSimulatedTelemetry('incident_demo', laidOut, mq01.edges, []);
    const badgeMap: Record<string, { text: string; hasIcon?: boolean }> = {};
    for (const e of mq01.edges) {
      const c = resolveEdgeBadgeContent({
        topologyEdge: e,
        telemetry: simTel?.byEdgeId[e.edge_id],
        visualLayer: 'operation',
        showPortLabels: true,
      });
      if (c.text) {
        badgeMap[e.edge_id] = { text: c.text, hasIcon: c.iconKind !== null };
      }
    }

    const routed = computeFullTopologyRouting({
      nodes: laidOut,
      edges: mq01.edges,
      lineStyle: 'smoothstep',
      cardWidth: NODE_WIDTH,
      cardHeight: NODE_HEIGHT,
      badgeTextByEdgeId: badgeMap,
    });

    const byId = new Map(laidOut.map((n) => [n.node_id, n]));
    const headerBoxes = computeGroupHeaderKeepOutBoxes(laidOut, mq01.edges, NODE_WIDTH);
    const rfEdges = mq01.edges.filter((e) => e.is_rf || e.media_type === 'RF');
    expect(rfEdges.length).toBe(2);

    for (const rfEdge of rfEdges) {
      const lbl = routed.labelsByEdgeId[rfEdge.edge_id];
      expect(lbl).toBeDefined();
      const a = byId.get(rfEdge.source_id)!;
      const b = byId.get(rfEdge.target_id)!;
      const leftRadio = a.x <= b.x ? a : b;
      const rightRadio = a.x <= b.x ? b : a;

      const badgeBox: BoxRect = {
        x: lbl.x - lbl.width / 2,
        y: lbl.y - lbl.height / 2,
        width: lbl.width,
        height: lbl.height,
      };

      // Estritamente centralizado sobre o segmento horizontal tracejado entre Rádio Base e Rádio Remoto
      expect(badgeBox.x).toBeGreaterThan(leftRadio.x + NODE_WIDTH);
      expect(badgeBox.x + badgeBox.width).toBeLessThan(rightRadio.x);
      expect(Math.abs(lbl.y - (leftRadio.y + NODE_HEIGHT / 2))).toBeLessThanOrEqual(2);

      // 0 colisões com o título `PONTE RF · 4` e demais cabeçalhos de contêiner
      for (const hb of headerBoxes) {
        expect(boxesOverlap(badgeBox, hb, 0)).toBe(false);
      }
    }

    // Badge lateral do salto vertical em ANEL-01 (LNK-009: A01-SW05 <-> A01-SW08) não invade a borda do ANEL-02
    const anel02Nodes = laidOut.filter((n) => n.ring_id === 'ANEL-02');
    const anel02LeftBorder = Math.min(...anel02Nodes.map((n) => n.x)) - RING_PAD_X;
    const lateralBadge = routed.labelsByEdgeId['LNK-009'];
    expect(lateralBadge).toBeDefined();
    expect(lateralBadge.x + lateralBadge.width / 2).toBeLessThan(anel02LeftBorder);

    // Badges de saída inferior da PONTE RF (LNK-022 / LNK-023: ETH <-> Fa1/1, Fa1/2) ficam abaixo da borda inferior do contêiner PONTE RF
    const rfNodes = laidOut.filter((n) => isRadioEquipment(n, mq01.edges));
    const ponteRfBottomBorder = Math.max(...rfNodes.map((n) => n.y + NODE_HEIGHT)) + RING_PAD_BOTTOM;
    for (const downEdgeId of ['LNK-022', 'LNK-023']) {
      const lbl = routed.labelsByEdgeId[downEdgeId];
      expect(lbl).toBeDefined();
      expect(lbl.y - lbl.height / 2).toBeGreaterThan(ponteRfBottomBorder);
    }
  });
});

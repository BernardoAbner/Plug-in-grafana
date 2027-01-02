import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { PanelProps } from '@grafana/data';
import { locationService } from '@grafana/runtime';
import {
  Background,
  BackgroundVariant,
  ControlButton,
  Controls,
  MiniMap,
  ReactFlow,
  ReactFlowInstance,
  ReactFlowProvider,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import { css } from '@emotion/css';
import { EdgeLineStyle, ThemeMode, TopologyNode, TopologyPanelOptions, VisualLayer } from '../types';
import { getThemeTokens, loadStoredTheme, MEDIA_PALETTE, saveStoredTheme, TOPOLOGY_LAYER_Z } from '../theme/tokens';
import { parseTopologyFromSeries } from '../utils/topologyParser';
import { matchZabbixTelemetry } from '../utils/zabbixMatcher';
import { buildSimulatedTelemetry } from '../utils/telemetrySimulator';
import {
  analyzeTopologyGraph,
  computeFocusSet,
  isAccessRingGroup,
  TopologyIncident,
} from '../utils/graphIntelligence';
import {
  computeOrthogonalEdgeSlots,
  computeStructuredTopologyLayout,
  RING_PAD_BOTTOM,
  RING_PAD_TOP,
  RING_PAD_X,
} from '../utils/layoutOrganizer';
import { buildCircularRingView } from '../utils/ringLayout';
import { ObstacleRect } from '../utils/obstacleRouter';
import { resolveEdgeBadgeContent } from '../utils/edgeLabelLayout';
import { computeFullTopologyRouting, isRadioEquipment } from '../utils/trackRouter';
import {
  BreadcrumbItem,
  buildBreadcrumbItems,
  markPendingDrillThrough,
  resolveActiveTopologyId,
  resolveSalaTrailOnTopologyLoad,
  saveStoredSalaTrail,
  updateSalaBreadcrumbTrail,
} from '../utils/breadcrumb';
import { searchTopologyDetailed } from '../utils/searchMatcher';
import { canIsolateNodePath, extractUpstreamPathSubgraph } from '../utils/pathExtractor';
import {
  buildSwitchEdgeDevicesView,
  EDGE_DEVICE_NODE_HEIGHT,
  EDGE_DEVICE_NODE_WIDTH,
} from '../utils/edgeDevicesLayout';
import { NODE_HEIGHT, NODE_WIDTH, SwitchFlowNode, SwitchNode } from './SwitchNode';
import {
  EdgeDeviceFlowEdge,
  EdgeDeviceFlowNode,
  EdgeDeviceLinkEdge,
  EdgeDeviceNode,
} from './EdgeDeviceNode';
import { SwitchSideDrawer } from './SwitchSideDrawer';
import { EdgeDeviceSideDrawer } from './EdgeDeviceSideDrawer';
import { RingGroupFlowNode, RingGroupNode } from './RingGroupNode';
import { TopologyEdgeLine, TopologyFlowEdge } from './TopologyEdge';
import { HeaderStats, HeaderStrip, RingSummary } from './HeaderStrip';
import { PopoverProvider, usePopoverActions, usePopoverState } from './PopoverContext';
import { TopologyPopoverHost } from './TopologyPopoverHost';
import {
  AccessSwitchIcon,
  AlertTriangleIcon,
  ArrowLeftIcon,
  BranchIcon,
  CheckCircleIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  CloseIcon,
  CoreSwitchIcon,
  DistSwitchIcon,
  LockIcon,
  MapIcon,
  PlugIcon,
  RadioTowerIcon,
  RingIcon,
  RouteIcon,
  SidebarPanelIcon,
  UnlockIcon,
} from './icons/TopologyIcons';

type AnyFlowNode = SwitchFlowNode | RingGroupFlowNode | EdgeDeviceFlowNode;
type AnyFlowEdge = TopologyFlowEdge | EdgeDeviceFlowEdge;

const nodeTypes = {
  switchNode: SwitchNode,
  ringGroup: RingGroupNode,
  edgeDeviceNode: EdgeDeviceNode,
};

const edgeTypes = {
  topologyEdge: TopologyEdgeLine,
  edgeDeviceEdge: EdgeDeviceLinkEdge,
};

function pickSmartHandles(
  src: TopologyNode | undefined,
  dst: TopologyNode | undefined
): { sourceHandle: string; targetHandle: string } {
  if (!src || !dst) {
    return { sourceHandle: 'bottom-s', targetHandle: 'top-t' };
  }
  const dx = dst.x - src.x;
  const dy = dst.y - src.y;

  if (Math.abs(dy) < 55 && Math.abs(dx) > 40) {
    return dx >= 0
      ? { sourceHandle: 'right-s', targetHandle: 'left-t' }
      : { sourceHandle: 'left-s', targetHandle: 'right-t' };
  }
  if (dy < -40) {
    return { sourceHandle: 'top-s', targetHandle: 'bottom-t' };
  }
  return { sourceHandle: 'bottom-s', targetHandle: 'top-t' };
}

const MEDIA_LEGEND_ITEMS: Array<{ key: string; label: string; dashed?: boolean }> = [
  { key: 'FO_Multimodo_1Gb', label: 'FO Multimodo 1Gb' },
  { key: 'FO_Multimodo_100Mb', label: 'FO Multimodo 100Mb' },
  { key: 'Cabo_UTP', label: 'Cabo UTP' },
  { key: 'FO_Monomodo_10Gb', label: 'FO Monomodo 10Gb' },
  { key: 'FO_Monomodo_1Gb', label: 'FO Monomodo 1Gb' },
  { key: 'RF', label: 'Ponte RF', dashed: true },
];

const TopologyCanvasInner: React.FC<PanelProps<TopologyPanelOptions>> = ({
  data,
  options,
  width,
  height,
  replaceVariables,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasWrapRef = useRef<HTMLDivElement | null>(null);
  const [rfInstance, setRfInstance] = useState<ReactFlowInstance<AnyFlowNode, AnyFlowEdge> | null>(null);
  const [themeMode, setThemeMode] = useState<ThemeMode>(() => loadStoredTheme(options.defaultTheme ?? 'dark'));
  const [visualLayer, setVisualLayer] = useState<VisualLayer>(
    options.defaultVisualLayer && options.defaultVisualLayer !== 'l1'
      ? options.defaultVisualLayer
      : 'operation'
  );
  const lineStyle: EdgeLineStyle = options.edgeLineStyle ?? 'smoothstep';
  const [showMiniMap, setShowMiniMap] = useState<boolean>(false);
  const [activeRing, setActiveRing] = useState<string | null>(null);
  const [focusedNodeId, setFocusedNodeId] = useState<string | null>(null);
  const [locatedNodeId, setLocatedNodeId] = useState<string | null>(null);
  const [selectedEdgeId, setSelectedEdgeId] = useState<string | null>(null);
  const [isolatedPathTargetId, setIsolatedPathTargetId] = useState<string | null>(null);
  const [edgeTopologyNodeId, setEdgeTopologyNodeId] = useState<string | null>(null);
  const [drawerNodeId, setDrawerNodeId] = useState<string | null>(null);
  const [drawerEdgeDeviceId, setDrawerEdgeDeviceId] = useState<string | null>(null);
  const [isProblemsFilterActive, setIsProblemsFilterActive] = useState<boolean>(false);
  const [problemCursorIndex, setProblemCursorIndex] = useState<number>(-1);
  const [searchQuery, setSearchQuery] = useState('');
  const [initialEdgeDeviceFilter, setInitialEdgeDeviceFilter] = useState('');
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [salaTrail, setSalaTrail] = useState<string[]>([]);

  const {
    togglePin,
    closePopover,
    closePreviewOnViewportMove,
  } = usePopoverActions();
  const activePopover = usePopoverState();

  const tokens = useMemo(() => getThemeTokens(themeMode), [themeMode]);

  const parsed = useMemo(
    () =>
      parseTopologyFromSeries({
        series: data.series,
        columns: options.columns,
        nodesQueryRefId: options.nodesQueryRefId,
        edgesQueryRefId: options.edgesQueryRefId,
        edgeDevicesQueryRefId: options.edgeDevicesQueryRefId,
      }),
    [data.series, options.columns, options.nodesQueryRefId, options.edgesQueryRefId, options.edgeDevicesQueryRefId]
  );

  // Resolve ao vivo a cada render (replaceVariables pode manter a mesma referência entre trocas de $sala)
  const salaVarName = options.salaVariableName?.trim() || 'sala';
  const liveResolvedVar = replaceVariables(`\${${salaVarName}}`);
  const searchObj = locationService.getSearchObject();
  const rawUrlSala = searchObj[`var-${salaVarName}`];
  const urlParamValue = Array.isArray(rawUrlSala)
    ? String(rawUrlSala[0] ?? '')
    : typeof rawUrlSala === 'string'
    ? rawUrlSala
    : '';
  // Usa parâmetro exclusivo `valeFrom` (JAMAIS `from`, que é reservado pelo Time Picker do Grafana: `from=now-15m`)
  const rawValeFromParam = searchObj.valeFrom;
  const urlFromParam = Array.isArray(rawValeFromParam)
    ? String(rawValeFromParam[0] ?? '')
    : typeof rawValeFromParam === 'string'
    ? rawValeFromParam
    : '';

  const effectiveSala = resolveActiveTopologyId({
    fixedTopologyId: options.fixedTopologyId,
    resolvedVariable: liveResolvedVar,
    salaVarName,
    urlParamValue,
    metaSalaId: parsed.meta.sala_id,
    nodes: parsed.nodes,
  });

  const [prevSalaKey, setPrevSalaKey] = useState<string>(`${effectiveSala}|${urlFromParam ?? ''}`);
  const currentSalaKey = `${effectiveSala}|${urlFromParam ?? ''}`;
  if (effectiveSala && prevSalaKey !== currentSalaKey) {
    setPrevSalaKey(currentSalaKey);
    setFocusedNodeId(null);
    setLocatedNodeId(null);
    setSelectedEdgeId(null);
    setActiveRing(null);
    setIsolatedPathTargetId(null);
    setEdgeTopologyNodeId(null);
    setDrawerNodeId(null);
    setDrawerEdgeDeviceId(null);
    setIsProblemsFilterActive(false);
    setProblemCursorIndex(-1);
    const nextTrail = resolveSalaTrailOnTopologyLoad({
      activeSala: effectiveSala,
      urlFromParam,
    });
    setSalaTrail(nextTrail);
  }

  useEffect(() => {
    if (!effectiveSala) {
      return;
    }
    closePopover();
    saveStoredSalaTrail(salaTrail);
  }, [effectiveSala, salaTrail, closePopover]);

  const [prevDefaultLayer, setPrevDefaultLayer] = useState(options.defaultVisualLayer);
  if (options.defaultVisualLayer !== prevDefaultLayer) {
    setPrevDefaultLayer(options.defaultVisualLayer);
    if (options.defaultVisualLayer && options.defaultVisualLayer !== 'l1') {
      setVisualLayer(options.defaultVisualLayer);
    }
  }

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setFocusedNodeId(null);
        setLocatedNodeId(null);
        setSelectedEdgeId(null);
        setIsolatedPathTargetId(null);
        setEdgeTopologyNodeId(null);
        setDrawerNodeId(null);
        setDrawerEdgeDeviceId(null);
        setIsProblemsFilterActive(false);
        setProblemCursorIndex(-1);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const telemetry = useMemo(() => {
    const simulated = buildSimulatedTelemetry(
      options.simulationPreset ?? 'off',
      parsed.nodes,
      parsed.edges,
      parsed.edgeDevices
    );
    if (simulated) {
      return simulated;
    }
    return matchZabbixTelemetry({
      series: data.series,
      nodes: parsed.nodes,
      edges: parsed.edges,
      edgeDevices: parsed.edgeDevices,
      patterns: options.zabbixPatterns,
      trafficWarnPct: options.trafficWarnPct,
      trafficCritPct: options.trafficCritPct,
    });
  }, [
    options.simulationPreset,
    data.series,
    parsed.nodes,
    parsed.edges,
    parsed.edgeDevices,
    options.zabbixPatterns,
    options.trafficWarnPct,
    options.trafficCritPct,
  ]);

  const graphAnalysis = useMemo(
    () =>
      analyzeTopologyGraph(
        parsed.nodes,
        parsed.edges,
        telemetry.byNodeId,
        telemetry.byEdgeId,
        parsed.edgeDevices,
        { byDeviceId: telemetry.byDeviceId }
      ),
    [
      parsed.nodes,
      parsed.edges,
      telemetry.byNodeId,
      telemetry.byEdgeId,
      parsed.edgeDevices,
      telemetry.byDeviceId,
    ]
  );

  const selectedEdge = useMemo(
    () => (selectedEdgeId ? parsed.edges.find((e) => e.edge_id === selectedEdgeId) ?? null : null),
    [selectedEdgeId, parsed.edges]
  );

  const focusSet = useMemo(() => {
    // Clique em uma linha (enlace): destaca exclusivamente o enlace clicado e os 2 switches conectados!
    if (selectedEdge) {
      return {
        nodeIds: new Set<string>([selectedEdge.source_id, selectedEdge.target_id]),
        edgeIds: new Set<string>([selectedEdge.edge_id]),
      };
    }
    // Foco exclusivo em um único switch (ex.: ao clicar em um item de "Borda" no Header — não destaca o caminho!)
    if (locatedNodeId) {
      return { nodeIds: new Set<string>([locatedNodeId]), edgeIds: new Set<string>() };
    }
    if (!focusedNodeId) {
      return null;
    }
    const extracted = extractUpstreamPathSubgraph({
      targetNodeId: focusedNodeId,
      nodes: parsed.nodes,
      edges: parsed.edges,
      byNodeId: telemetry.byNodeId,
      byEdgeId: telemetry.byEdgeId,
      graphAnalysis,
    });
    if (extracted) {
      return { nodeIds: extracted.nodeIds, edgeIds: extracted.edgeIds };
    }
    return computeFocusSet(focusedNodeId, parsed.nodes, parsed.edges);
  }, [
    selectedEdge,
    locatedNodeId,
    focusedNodeId,
    parsed.nodes,
    parsed.edges,
    telemetry.byNodeId,
    telemetry.byEdgeId,
    graphAnalysis,
  ]);

  // Busca 100% reativa e leve (Ctrl+K entrando na Borda): retorna null imediatamente ao apagar texto,
  // sem jamais recalcular layout, roteamento de arestas ou fitView durante a digitação.
  const searchDetailed = useMemo(
    () => searchTopologyDetailed(searchQuery, parsed.nodes, parsed.edgeDevices),
    [searchQuery, parsed.nodes, parsed.edgeDevices]
  );
  const searchMatchNodeIds = searchDetailed?.nodeIds ?? null;

  const activeSelectedNodeId = focusedNodeId ?? locatedNodeId;
  const focusedNode = useMemo(
    () => (activeSelectedNodeId ? parsed.nodes.find((n) => n.node_id === activeSelectedNodeId) ?? null : null),
    [activeSelectedNodeId, parsed.nodes]
  );

  const focusedNodeLabel = focusedNode ? focusedNode.label || focusedNode.hostname : null;

  const canIsolateNode = useCallback(
    (nodeId: string) => canIsolateNodePath(nodeId, parsed.nodes, parsed.edges),
    [parsed.nodes, parsed.edges]
  );

  const canIsolateSelected = useMemo(
    () => canIsolateNodePath(activeSelectedNodeId, parsed.nodes, parsed.edges),
    [activeSelectedNodeId, parsed.nodes, parsed.edges]
  );

  const edgeTopologyLayout = useMemo(() => {
    if (!edgeTopologyNodeId) {
      return null;
    }
    const parent = parsed.nodes.find((n) => n.node_id === edgeTopologyNodeId);
    if (!parent) {
      return null;
    }
    return buildSwitchEdgeDevicesView(parent, parsed.edgeDevices, telemetry.byDeviceId);
  }, [edgeTopologyNodeId, parsed.nodes, parsed.edgeDevices, telemetry.byDeviceId]);

  const drawerNode = useMemo(
    () => (drawerNodeId ? parsed.nodes.find((n) => n.node_id === drawerNodeId) ?? null : null),
    [drawerNodeId, parsed.nodes]
  );

  const drawerEdgeDevice = useMemo(
    () =>
      drawerEdgeDeviceId
        ? parsed.edgeDevices.find((d) => d.device_id === drawerEdgeDeviceId) ?? null
        : null,
    [drawerEdgeDeviceId, parsed.edgeDevices]
  );

  const drawerEdgeParentNode = useMemo(
    () =>
      drawerEdgeDevice
        ? parsed.nodes.find((n) => n.node_id === drawerEdgeDevice.parent_node_id)
        : undefined,
    [drawerEdgeDevice, parsed.nodes]
  );

  const isolatedPathResult = useMemo(() => {
    if (!isolatedPathTargetId) {
      return null;
    }
    return extractUpstreamPathSubgraph({
      targetNodeId: isolatedPathTargetId,
      nodes: parsed.nodes,
      edges: parsed.edges,
      byNodeId: telemetry.byNodeId,
      byEdgeId: telemetry.byEdgeId,
      graphAnalysis,
    });
  }, [isolatedPathTargetId, parsed.nodes, parsed.edges, telemetry.byNodeId, telemetry.byEdgeId, graphAnalysis]);

  const l1IssueNodeIds = useMemo(() => {
    const set = new Set<string>();
    for (const edge of parsed.edges) {
      if (telemetry.byEdgeId[edge.edge_id]?.hasL1Error) {
        set.add(edge.source_id);
        set.add(edge.target_id);
      }
    }
    return set;
  }, [parsed.edges, telemetry.byEdgeId]);

  // Conjunto unificado de problemas (Switches Fora / Alerta / Causa Provável / Impactado + Portas com Erro L1 / Half-Duplex)
  const problemsFilterSet = useMemo(() => {
    if (!isProblemsFilterActive) {
      return null;
    }
    const nodeIds = new Set<string>();
    const edgeIds = new Set<string>();
    for (const n of parsed.nodes) {
      const st = telemetry.byNodeId[n.node_id]?.status;
      if (
        st === 'down' ||
        st === 'warning' ||
        graphAnalysis.probableCauseMap[n.node_id] !== undefined ||
        graphAnalysis.impactedByMap[n.node_id] !== undefined ||
        l1IssueNodeIds.has(n.node_id)
      ) {
        nodeIds.add(n.node_id);
      }
    }
    for (const e of parsed.edges) {
      const et = telemetry.byEdgeId[e.edge_id];
      if (et?.status === 'down' || et?.status === 'warning' || et?.hasL1Error) {
        edgeIds.add(e.edge_id);
        nodeIds.add(e.source_id);
        nodeIds.add(e.target_id);
      }
    }
    return { nodeIds, edgeIds };
  }, [isProblemsFilterActive, parsed.nodes, parsed.edges, telemetry.byNodeId, telemetry.byEdgeId, graphAnalysis, l1IssueNodeIds]);

  const orderedProblemNodes = useMemo(() => {
    if (!problemsFilterSet || problemsFilterSet.nodeIds.size === 0) {
      return [];
    }
    return parsed.nodes
      .filter((n) => problemsFilterSet.nodeIds.has(n.node_id))
      .sort((a, b) => {
        const rank = (nid: string) => {
          if (graphAnalysis.probableCauseMap[nid] !== undefined) {
            return 0;
          }
          const st = telemetry.byNodeId[nid]?.status;
          if (st === 'down') {
            return 1;
          }
          if (st === 'warning') {
            return 2;
          }
          return 3;
        };
        return rank(a.node_id) - rank(b.node_id) || a.hostname.localeCompare(b.hostname);
      });
  }, [problemsFilterSet, parsed.nodes, graphAnalysis.probableCauseMap, telemetry.byNodeId]);

  const handleDrillToSala = useCallback(
    (targetSala: string) => {
      const cleanTarget = (targetSala || '').trim();
      if (!cleanTarget) {
        return;
      }
      const baseTrail = salaTrail.length > 0 ? salaTrail : effectiveSala ? [effectiveSala] : [];
      const nextTrail = updateSalaBreadcrumbTrail(baseTrail, cleanTarget);
      markPendingDrillThrough(nextTrail, cleanTarget);

      const template = (options.salaDrilldownUrl || '').trim();
      if (template) {
        const slug = cleanTarget.toLowerCase();
        const basePath = template
          .replace(/\$\{sala\}/gi, slug)
          .replace(/\$sala\b/gi, slug);
        const ancestors = nextTrail.slice(0, -1);
        if (ancestors.length > 0) {
          const sep = basePath.includes('?') ? '&' : '?';
          locationService.push(`${basePath}${sep}valeFrom=${encodeURIComponent(ancestors.join(','))}`);
        } else {
          locationService.push(basePath);
        }
        return;
      }

      locationService.partial({ [`var-${salaVarName}`]: cleanTarget }, false);
    },
    [salaTrail, effectiveSala, options.salaDrilldownUrl, salaVarName]
  );

  const edgeDeviceCountsByNode = useMemo(() => {
    const map: Record<string, { total: number; down: number; warn: number }> = {};
    for (const dev of parsed.edgeDevices) {
      if (!map[dev.parent_node_id]) {
        map[dev.parent_node_id] = { total: 0, down: 0, warn: 0 };
      }
      map[dev.parent_node_id].total += 1;
      const dTel = telemetry.byDeviceId[dev.device_id];
      const hasCritTrigger = (dTel?.activeProblems ?? []).some((p) => p.severity >= 4);
      const hasWarnTrigger = (dTel?.activeProblems ?? []).some((p) => p.severity >= 2);
      if (dTel?.status === 'down' || hasCritTrigger) {
        map[dev.parent_node_id].down += 1;
      } else if (dTel?.status === 'warning' || dTel?.cableMovedSuspected || hasWarnTrigger) {
        map[dev.parent_node_id].warn += 1;
      }
    }
    return map;
  }, [parsed.edgeDevices, telemetry.byDeviceId]);

  const isIsolatedRingMode = useMemo(
    () =>
      !edgeTopologyLayout &&
      !isolatedPathResult &&
      isAccessRingGroup(activeRing ?? undefined, parsed.nodes, parsed.edges),
    [edgeTopologyLayout, isolatedPathResult, activeRing, parsed.nodes, parsed.edges]
  );

  const ringView = useMemo(() => {
    if (!isIsolatedRingMode || !activeRing) {
      return null;
    }
    return buildCircularRingView(activeRing, parsed.nodes, parsed.edges);
  }, [isIsolatedRingMode, activeRing, parsed.nodes, parsed.edges]);

  const layoutNodes = useMemo(() => {
    if (isolatedPathResult) {
      const subNodes = parsed.nodes
        .filter((n) => isolatedPathResult.nodeIds.has(n.node_id))
        .map((n) => ({ ...n, coord_locked: false }));
      const subEdges = parsed.edges.filter((e) => isolatedPathResult.edgeIds.has(e.edge_id));
      return computeStructuredTopologyLayout(subNodes, subEdges, {
        cardWidth: NODE_WIDTH,
        cardHeight: NODE_HEIGHT,
        autoLayout: true,
      });
    }
    if (ringView) {
      return ringView.nodes;
    }
    return computeStructuredTopologyLayout(parsed.nodes, parsed.edges, {
      cardWidth: NODE_WIDTH,
      cardHeight: NODE_HEIGHT,
      autoLayout: options.autoCenterHierarchy !== false,
    });
  }, [isolatedPathResult, ringView, parsed.nodes, parsed.edges, options.autoCenterHierarchy]);

  const visibleEdges = useMemo(() => {
    if (isolatedPathResult) {
      return parsed.edges.filter((e) => isolatedPathResult.edgeIds.has(e.edge_id));
    }
    return ringView ? ringView.edges : parsed.edges;
  }, [isolatedPathResult, ringView, parsed.edges]);

  const orthogonalSlots = useMemo(
    () => computeOrthogonalEdgeSlots(layoutNodes, visibleEdges, NODE_WIDTH, NODE_HEIGHT),
    [layoutNodes, visibleEdges]
  );

  const fullRouting = useMemo(() => {
    const showPortLabels = options.showPortLabels !== false;
    const badgeTextByEdgeId: Record<string, { text: string; hasIcon?: boolean }> = {};
    for (const edge of visibleEdges) {
      const content = resolveEdgeBadgeContent({
        topologyEdge: edge,
        telemetry: telemetry.byEdgeId[edge.edge_id],
        visualLayer,
        showPortLabels,
      });
      if (content.text) {
        badgeTextByEdgeId[edge.edge_id] = {
          text: content.text,
          hasIcon: content.iconKind !== null,
        };
      }
    }

    return computeFullTopologyRouting({
      nodes: layoutNodes,
      edges: visibleEdges,
      lineStyle,
      cardWidth: NODE_WIDTH,
      cardHeight: NODE_HEIGHT,
      badgeTextByEdgeId,
    });
  }, [layoutNodes, visibleEdges, telemetry.byEdgeId, visualLayer, lineStyle, options.showPortLabels]);

  const allObstacleRects: ObstacleRect[] = useMemo(() => {
    return layoutNodes.map((n) => ({
      id: n.node_id,
      x: n.x,
      y: n.y,
      width: NODE_WIDTH,
      height: NODE_HEIGHT,
    }));
  }, [layoutNodes]);

  const diagramGroupNodes: RingGroupFlowNode[] = useMemo(() => {
    if (options.showRingGroups === false || ringView) {
      return [];
    }
    const byRing = new Map<string, TopologyNode[]>();
    for (const node of layoutNodes) {
      if (isRadioEquipment(node, visibleEdges)) {
        const rfList = byRing.get('RF-LINK') ?? [];
        rfList.push(node);
        byRing.set('RF-LINK', rfList);
        continue;
      }
      const rid = (node.ring_id || '').trim();
      const upper = rid.toUpperCase();
      if (!rid || upper === 'CORE') {
        continue;
      }
      const list = byRing.get(rid) ?? [];
      list.push(node);
      byRing.set(rid, list);
    }

    const groups: RingGroupFlowNode[] = [];
    for (const [ringId, ringNodes] of byRing.entries()) {
      const upper = ringId.toUpperCase();
      const minGroupMembers = upper === 'DIST' || upper === 'RF-LINK' ? 2 : 1;
      if (ringNodes.length < minGroupMembers) {
        continue;
      }

      let minX = Number.POSITIVE_INFINITY;
      let minY = Number.POSITIVE_INFINITY;
      let maxX = Number.NEGATIVE_INFINITY;
      let maxY = Number.NEGATIVE_INFINITY;
      let hasDownNode = false;
      let touchesFocus = false;

      for (const n of ringNodes) {
        if (n.x < minX) {
          minX = n.x;
        }
        if (n.y < minY) {
          minY = n.y;
        }
        if (n.x + NODE_WIDTH > maxX) {
          maxX = n.x + NODE_WIDTH;
        }
        if (n.y + NODE_HEIGHT > maxY) {
          maxY = n.y + NODE_HEIGHT;
        }
        if (telemetry.byNodeId[n.node_id]?.status === 'down') {
          hasDownNode = true;
        }
        if ((!isolatedPathResult && focusSet?.nodeIds.has(n.node_id)) || searchMatchNodeIds?.has(n.node_id)) {
          touchesFocus = true;
        }
      }

      const displayLabel =
        upper === 'DIST'
          ? 'CAMADA DE DISTRIBUIÇÃO'
          : upper === 'RF-LINK'
          ? 'PONTE RF'
          : ringId;

      groups.push({
        id: `__ring_group__${ringId}`,
        type: 'ringGroup',
        position: { x: minX - RING_PAD_X, y: minY - RING_PAD_TOP },
        width: maxX - minX + RING_PAD_X * 2,
        height: maxY - minY + RING_PAD_TOP + RING_PAD_BOTTOM,
        draggable: false,
        selectable: false,
        focusable: false,
        zIndex: TOPOLOGY_LAYER_Z.ringGroup,
        data: {
          ringId: displayLabel,
          nodeCount: ringNodes.length,
          width: maxX - minX + RING_PAD_X * 2,
          height: maxY - minY + RING_PAD_TOP + RING_PAD_BOTTOM,
          isOpenRing: graphAnalysis.openRingIds.has(ringId),
          hasDownNode,
          isDimmed: Boolean(((!isolatedPathResult && focusSet) || searchMatchNodeIds) && !touchesFocus),
          tokens,
        },
      });
    }
    return groups;
  }, [
    options.showRingGroups,
    ringView,
    isolatedPathResult,
    layoutNodes,
    visibleEdges,
    telemetry.byNodeId,
    graphAnalysis.openRingIds,
    focusSet,
    searchMatchNodeIds,
    tokens,
  ]);

  const incidentCountByNode = useMemo(() => {
    const map: Record<string, number> = {};
    for (const inc of graphAnalysis.incidents) {
      for (const nid of inc.focusNodeIds) {
        map[nid] = (map[nid] ?? 0) + 1;
      }
    }
    return map;
  }, [graphAnalysis.incidents]);

  const handleNodeIncidentClick = useCallback((nodeId: string) => {
    setSelectedEdgeId(null);
    setFocusedNodeId(nodeId);
  }, []);

  const handleNodeEdgeDevicesClick = useCallback((nodeId: string) => {
    setInitialEdgeDeviceFilter('');
    setSelectedEdgeId(null);
    setFocusedNodeId(nodeId);
  }, []);

  const handleSelectEdge = useCallback(
    (edgeId: string, keepSelected = false) => {
      setFocusedNodeId(null);
      setLocatedNodeId(null);
      setIsProblemsFilterActive(false);
      setProblemCursorIndex(-1);
      if (keepSelected) {
        setSelectedEdgeId(edgeId);
      } else {
        closePopover();
        setSelectedEdgeId((prev) => (prev === edgeId ? null : edgeId));
      }
    },
    [closePopover]
  );

  const handleOpenSideDrawer = useCallback(
    (nodeId: string) => {
      closePopover();
      setDrawerEdgeDeviceId(null);
      setDrawerNodeId(nodeId);
    },
    [closePopover]
  );

  const handleOpenEdgeDeviceDrawer = useCallback(
    (deviceId: string) => {
      closePopover();
      setDrawerNodeId(null);
      setDrawerEdgeDeviceId(deviceId);
    },
    [closePopover]
  );

  const flowNodes: AnyFlowNode[] = useMemo(() => {
    if (edgeTopologyLayout) {
      const parent = edgeTopologyLayout.parentNode;
      const counts = edgeDeviceCountsByNode[parent.node_id] ?? { total: 0, down: 0, warn: 0 };
      const parentFlowNode: SwitchFlowNode = {
        id: parent.node_id,
        type: 'switchNode',
        position: { x: parent.x, y: parent.y },
        width: NODE_WIDTH,
        height: NODE_HEIGHT,
        draggable: false,
        zIndex: TOPOLOGY_LAYER_Z.switchNodeFocused,
        data: {
          topologyNode: parent,
          telemetry: telemetry.byNodeId[parent.node_id],
          edgeDeviceCount: counts.total,
          edgeDeviceDownCount: counts.down,
          edgeDeviceWarnCount: counts.warn,
          incidentCount: incidentCountByNode[parent.node_id] ?? 0,
          repAltPorts: graphAnalysis.repAltPortsByNode[parent.node_id] ?? [],
          tokens,
          visualLayer,
          isProbableCause: graphAnalysis.probableCauseMap[parent.node_id] !== undefined,
          impactedCount: graphAnalysis.probableCauseMap[parent.node_id] ?? 0,
          isImpacted: graphAnalysis.impactedByMap[parent.node_id] !== undefined,
          hasL1Issue: l1IssueNodeIds.has(parent.node_id),
          isFocused: true,
          isIsolatedTarget: true,
          isDimmed: false,
          onDrillToSala: handleDrillToSala,
          onOpenSideDrawer: handleOpenSideDrawer,
          onClickIncidentBadge: handleNodeIncidentClick,
          onClickEdgeDevicesBadge: handleNodeEdgeDevicesClick,
        },
      };

      const deviceFlowNodes: EdgeDeviceFlowNode[] = edgeTopologyLayout.devices.map((item) => ({
        id: `edge-dev:${item.device.device_id}`,
        type: 'edgeDeviceNode',
        position: { x: item.x, y: item.y },
        width: EDGE_DEVICE_NODE_WIDTH,
        height: EDGE_DEVICE_NODE_HEIGHT,
        draggable: false,
        selectable: false,
        zIndex: TOPOLOGY_LAYER_Z.switchNode,
        data: {
          device: item.device,
          telemetry: telemetry.byDeviceId[item.device.device_id],
          tokens,
          isSelected: drawerEdgeDeviceId === item.device.device_id,
          onSelectDevice: handleOpenEdgeDeviceDrawer,
        },
      }));

      return [parentFlowNode, ...deviceFlowNodes];
    }

    const switchNodes: SwitchFlowNode[] = layoutNodes.map((node) => {
      const counts = edgeDeviceCountsByNode[node.node_id] ?? { total: 0, down: 0, warn: 0 };
      const isProbableCause = graphAnalysis.probableCauseMap[node.node_id] !== undefined;
      const impactedCount = graphAnalysis.probableCauseMap[node.node_id] ?? 0;
      const isImpacted = graphAnalysis.impactedByMap[node.node_id] !== undefined;
      const repAltPorts = graphAnalysis.repAltPortsByNode[node.node_id] ?? [];
      const isSearchHit = Boolean(searchMatchNodeIds?.has(node.node_id));
      const isProblemHit = Boolean(problemsFilterSet?.nodeIds.has(node.node_id));
      const isIsolatedTarget = Boolean(isolatedPathResult && isolatedPathResult.targetNodeId === node.node_id);
      const isolatedRole: 'target' | 'upstream' | 'downstream' | undefined = isolatedPathResult
        ? isIsolatedTarget
          ? 'target'
          : isolatedPathResult.downstreamNodeIds.has(node.node_id)
          ? 'downstream'
          : 'upstream'
        : undefined;
      const isEndpointOfSelectedEdge = Boolean(
        !isolatedPathResult &&
          selectedEdge &&
          (selectedEdge.source_id === node.node_id || selectedEdge.target_id === node.node_id)
      );
      const isFocused =
        (!isolatedPathResult &&
          (focusedNodeId === node.node_id ||
            locatedNodeId === node.node_id ||
            drawerNodeId === node.node_id ||
            isEndpointOfSelectedEdge)) ||
        isSearchHit ||
        isProblemHit ||
        isIsolatedTarget;
      const isDimmedByFocus = Boolean(!isolatedPathResult && focusSet && !focusSet.nodeIds.has(node.node_id));
      const isDimmedBySearch = Boolean(searchMatchNodeIds && !isSearchHit);
      const isDimmedByProblems = Boolean(
        !isolatedPathResult && problemsFilterSet && problemsFilterSet.nodeIds.size > 0 && !isProblemHit
      );
      const isDimmed = isDimmedByFocus || isDimmedBySearch || isDimmedByProblems;

      return {
        id: node.node_id,
        type: 'switchNode',
        position: { x: node.x, y: node.y },
        width: NODE_WIDTH,
        height: NODE_HEIGHT,
        draggable: !node.coord_locked,
        zIndex: isFocused ? TOPOLOGY_LAYER_Z.switchNodeFocused : TOPOLOGY_LAYER_Z.switchNode,
        data: {
          topologyNode: node,
          telemetry: telemetry.byNodeId[node.node_id],
          edgeDeviceCount: counts.total,
          edgeDeviceDownCount: counts.down,
          edgeDeviceWarnCount: counts.warn,
          incidentCount: incidentCountByNode[node.node_id] ?? 0,
          repAltPorts,
          tokens,
          visualLayer,
          isProbableCause,
          impactedCount,
          isImpacted,
          hasL1Issue: l1IssueNodeIds.has(node.node_id),
          isFocused,
          isSpurInRing: graphAnalysis.spurNodeIds.has(node.node_id),
          isIsolatedTarget,
          isolatedRole,
          isDimmed,
          onDrillToSala: handleDrillToSala,
          onOpenSideDrawer: handleOpenSideDrawer,
          onClickIncidentBadge: handleNodeIncidentClick,
          onClickEdgeDevicesBadge: handleNodeEdgeDevicesClick,
        },
      };
    });

    return [...diagramGroupNodes, ...switchNodes];
  }, [
    edgeTopologyLayout,
    diagramGroupNodes,
    layoutNodes,
    edgeDeviceCountsByNode,
    incidentCountByNode,
    graphAnalysis,
    focusedNodeId,
    locatedNodeId,
    selectedEdge,
    drawerNodeId,
    drawerEdgeDeviceId,
    focusSet,
    problemsFilterSet,
    isolatedPathResult,
    searchMatchNodeIds,
    telemetry.byNodeId,
    telemetry.byDeviceId,
    tokens,
    visualLayer,
    l1IssueNodeIds,
    handleDrillToSala,
    handleOpenSideDrawer,
    handleOpenEdgeDeviceDrawer,
    handleNodeIncidentClick,
    handleNodeEdgeDevicesClick,
  ]);

  const flowEdges: AnyFlowEdge[] = useMemo(() => {
    const warnPct = options.trafficWarnPct ?? 70;
    const critPct = options.trafficCritPct ?? 85;

    if (edgeTopologyLayout) {
      const parentId = edgeTopologyLayout.parentNode.node_id;
      return edgeTopologyLayout.devices.map((item) => {
        const dTel = telemetry.byDeviceId[item.device.device_id];
        return {
          id: `edge-dev-link:${item.device.device_id}`,
          source: parentId,
          target: `edge-dev:${item.device.device_id}`,
          sourceHandle: 'bottom-s',
          targetHandle: 'top-t',
          type: 'edgeDeviceEdge',
          zIndex: TOPOLOGY_LAYER_Z.edge,
          data: {
            deviceId: item.device.device_id,
            svgPath: item.svgPath,
            labelX: item.labelX,
            labelY: item.labelY,
            portLabel: item.portLabel,
            speedMbps: item.device.speed_mbps,
            status: dTel?.status ?? 'nodata',
            rxBps: dTel?.portRxBps,
            txBps: dTel?.portTxBps,
            visualLayer,
            trafficWarnPct: warnPct,
            trafficCritPct: critPct,
            isMismatch: Boolean((dTel?.activeProblems ?? []).some((p) => p.severity >= 4)),
            isCableMoved: Boolean(dTel?.cableMovedSuspected),
            tokens,
            onSelectDevice: handleOpenEdgeDeviceDrawer,
          },
        };
      });
    }

    const showPortLabels = options.showPortLabels !== false;
    const nodeById = new Map(layoutNodes.map((n) => [n.node_id, n]));

    return visibleEdges.map((edge) => {
      const touchesSearch = Boolean(
        searchMatchNodeIds &&
          (searchMatchNodeIds.has(edge.source_id) || searchMatchNodeIds.has(edge.target_id))
      );
      const isProblemEdge = Boolean(problemsFilterSet?.edgeIds.has(edge.edge_id));
      const isHighlighted =
        (!isolatedPathResult && Boolean(focusSet?.edgeIds.has(edge.edge_id))) ||
        touchesSearch ||
        isProblemEdge;
      const isDimmedByFocus = Boolean(
        !isolatedPathResult && focusSet && !focusSet.edgeIds.has(edge.edge_id)
      );
      const isDimmedBySearch = Boolean(searchMatchNodeIds && !touchesSearch);
      const isDimmedByProblems = Boolean(
        !isolatedPathResult && problemsFilterSet && problemsFilterSet.nodeIds.size > 0 && !isProblemEdge
      );
      const isDimmed = isDimmedByFocus || isDimmedBySearch || isDimmedByProblems;
      const isolatedRelation: 'upstream' | 'downstream' | undefined = isolatedPathResult
        ? isolatedPathResult.downstreamEdgeIds.has(edge.edge_id)
          ? 'downstream'
          : 'upstream'
        : undefined;
      const preRouted = fullRouting.byEdgeId[edge.edge_id];
      const fallbackHandles = pickSmartHandles(nodeById.get(edge.source_id), nodeById.get(edge.target_id));

      const edgeObstacles = allObstacleRects.filter(
        (r) => r.id !== edge.source_id && r.id !== edge.target_id
      );

      return {
        id: edge.edge_id,
        source: edge.source_id,
        target: edge.target_id,
        sourceHandle: preRouted?.sourceHandle ?? fallbackHandles.sourceHandle,
        targetHandle: preRouted?.targetHandle ?? fallbackHandles.targetHandle,
        type: 'topologyEdge',
        zIndex: isHighlighted ? TOPOLOGY_LAYER_Z.edgeHighlighted : TOPOLOGY_LAYER_Z.edge,
        data: {
          topologyEdge: edge,
          telemetry: telemetry.byEdgeId[edge.edge_id],
          tokens,
          visualLayer,
          lineStyle,
          showPortLabels,
          preRouted,
          routingSlot: orthogonalSlots[edge.edge_id],
          obstacles: edgeObstacles,
          trafficWarnPct: warnPct,
          trafficCritPct: critPct,
          isDimmed,
          isHighlighted,
          isSelectedEdge: !isolatedPathResult && selectedEdgeId === edge.edge_id,
          onSelectEdge: handleSelectEdge,
          isolatedRelation,
        },
      };
    });
  }, [
    edgeTopologyLayout,
    layoutNodes,
    visibleEdges,
    fullRouting,
    orthogonalSlots,
    allObstacleRects,
    telemetry.byEdgeId,
    telemetry.byDeviceId,
    tokens,
    visualLayer,
    lineStyle,
    options.showPortLabels,
    options.trafficWarnPct,
    options.trafficCritPct,
    focusSet,
    selectedEdgeId,
    handleSelectEdge,
    handleOpenEdgeDeviceDrawer,
    problemsFilterSet,
    isolatedPathResult,
    searchMatchNodeIds,
  ]);

  const { rings, stats } = useMemo(() => {
    const ringMap = new Map<string, RingSummary>();
    let switchesOk = 0;
    let switchesDown = 0;
    let switchesWarning = 0;
    let switchesMaintenance = 0;
    let switchesNoData = 0;
    let pendingReview = 0;

    for (const node of parsed.nodes) {
      const nTel = telemetry.byNodeId[node.node_id];
      const st = nTel?.status ?? 'nodata';
      const inMaint = Boolean(nTel?.inMaintenance || node.in_maintenance);
      if (inMaint) {
        switchesMaintenance += 1;
      } else if (st === 'up') {
        switchesOk += 1;
      } else if (st === 'down') {
        switchesDown += 1;
      } else if (st === 'warning') {
        switchesWarning += 1;
      } else {
        switchesNoData += 1;
      }

      if (node.review_status === 'pending') {
        pendingReview += 1;
      }

      const rid = (node.ring_id || '').trim();
      if (!isAccessRingGroup(rid, parsed.nodes, parsed.edges)) {
        continue;
      }

      const existing = ringMap.get(rid) ?? {
        ringId: rid,
        nodeCount: 0,
        hasDownNode: false,
        isOpenRing: graphAnalysis.openRingIds.has(rid),
      };
      existing.nodeCount += 1;
      if (st === 'down') {
        existing.hasDownNode = true;
      }
      ringMap.set(rid, existing);
    }

    let l1Errors = 0;
    for (const edge of parsed.edges) {
      if (telemetry.byEdgeId[edge.edge_id]?.hasL1Error) {
        l1Errors += 1;
      }
      if (edge.review_status === 'pending') {
        pendingReview += 1;
      }
    }

    let edgeDevicesOk = 0;
    for (const dev of parsed.edgeDevices) {
      if (telemetry.byDeviceId[dev.device_id]?.status === 'up') {
        edgeDevicesOk += 1;
      }
    }

    const ringList = Array.from(ringMap.values()).sort((a, b) => a.ringId.localeCompare(b.ringId));
    // Contabiliza estritamente ANÉIS REDUNDANTES REAIS confirmados por Tarjan (jamais soma Cascatas ou Ramais!)
    const ringsTotal = graphAnalysis.redundantRingIds.size;
    const ringsOpen = graphAnalysis.openRingIds.size;

    const headerStats: HeaderStats = {
      switchesOk,
      switchesDown,
      switchesWarning,
      switchesMaintenance,
      switchesNoData,
      switchesTotal: parsed.nodes.length,
      ringsOpen,
      ringsTotal,
      edgeDevicesOk,
      edgeDevicesTotal: parsed.edgeDevices.length,
      l1Errors,
      pendingReview,
      incidentCount: graphAnalysis.incidents.length,
    };

    return { rings: ringList, stats: headerStats };
  }, [parsed.nodes, parsed.edges, parsed.edgeDevices, telemetry, graphAnalysis]);

  const focusNodesByIds = useCallback(
    (ids: string[]) => {
      if (!rfInstance || ids.length === 0) {
        return;
      }
      const targetNodes = ids.map((id) => ({ id }));
      rfInstance.fitView({ nodes: targetNodes, padding: 0.28, maxZoom: 1.05, duration: 450 });
    },
    [rfInstance]
  );

  const handleSelectRing = useCallback(
    (ringId: string | null) => {
      setIsolatedPathTargetId(null);
      setEdgeTopologyNodeId(null);
      setLocatedNodeId(null);
      setSelectedEdgeId(null);
      setIsProblemsFilterActive(false);
      setActiveRing(ringId);
      setFocusedNodeId(null);
      closePopover();
      if (!ringId && rfInstance) {
        window.requestAnimationFrame(() => rfInstance.fitView({ padding: 0.024, duration: 400 }));
      }
    },
    [rfInstance, closePopover]
  );

  const handleIsolatePath = useCallback(
    (nodeId: string) => {
      if (!canIsolateNodePath(nodeId, parsed.nodes, parsed.edges)) {
        return;
      }
      closePopover();
      setActiveRing(null);
      setEdgeTopologyNodeId(null);
      setIsProblemsFilterActive(false);
      setFocusedNodeId(null);
      setLocatedNodeId(null);
      setSelectedEdgeId(null);
      setIsolatedPathTargetId(nodeId);
    },
    [parsed.nodes, parsed.edges, closePopover]
  );

  const handleOpenEdgeTopology = useCallback(
    (nodeId: string) => {
      closePopover();
      setActiveRing(null);
      setIsolatedPathTargetId(null);
      setIsProblemsFilterActive(false);
      setProblemCursorIndex(-1);
      setFocusedNodeId(null);
      setLocatedNodeId(null);
      setSelectedEdgeId(null);
      setEdgeTopologyNodeId(nodeId);
    },
    [closePopover]
  );

  const handleExitIsolatedPath = useCallback(() => {
    closePopover();
    setIsolatedPathTargetId(null);
    setEdgeTopologyNodeId(null);
    setFocusedNodeId(null);
    setLocatedNodeId(null);
    if (rfInstance) {
      window.requestAnimationFrame(() => rfInstance.fitView({ padding: 0.024, duration: 400 }));
    }
  }, [closePopover, rfInstance]);

  const hasOpenDrawer = Boolean(drawerNodeId || drawerEdgeDeviceId);

  useEffect(() => {
    if (!rfInstance) {
      return;
    }
    const timer = window.setTimeout(() => {
      const pad = edgeTopologyLayout || isolatedPathResult ? 0.14 : ringView ? 0.12 : 0.024;
      const maxZoom = edgeTopologyLayout || isolatedPathResult || ringView ? 1.05 : undefined;
      rfInstance.fitView({ padding: pad, maxZoom, duration: 420 });
    }, 55);
    return () => window.clearTimeout(timer);
  }, [rfInstance, ringView, isolatedPathResult, edgeTopologyLayout, hasOpenDrawer, effectiveSala]);

  const handleToggleIncidents = useCallback(
    (rect: DOMRect) => {
      togglePin('header-alerts', rect);
    },
    [togglePin]
  );

  const handleToggleEdgeDevicesSummary = useCallback(
    (rect: DOMRect) => {
      togglePin('header-edge-devices', rect);
    },
    [togglePin]
  );

  const handleToggleProblemsFilter = useCallback(() => {
    closePopover();
    setIsolatedPathTargetId(null);
    setEdgeTopologyNodeId(null);
    setActiveRing(null);
    setFocusedNodeId(null);
    setLocatedNodeId(null);
    setSelectedEdgeId(null);
    setProblemCursorIndex(-1);
    setIsProblemsFilterActive((prev) => {
      const next = !prev;
      if (next) {
        const problemIds = parsed.nodes
          .filter((n) => {
            const st = telemetry.byNodeId[n.node_id]?.status;
            return (
              st === 'down' ||
              st === 'warning' ||
              graphAnalysis.probableCauseMap[n.node_id] !== undefined ||
              graphAnalysis.impactedByMap[n.node_id] !== undefined ||
              l1IssueNodeIds.has(n.node_id)
            );
          })
          .map((n) => n.node_id);
        if (problemIds.length > 0) {
          window.setTimeout(() => focusNodesByIds(problemIds), 55);
        }
      } else {
        window.setTimeout(() => rfInstance?.fitView({ padding: 0.024, duration: 400 }), 45);
      }
      return next;
    });
  }, [closePopover, parsed.nodes, telemetry.byNodeId, graphAnalysis, l1IssueNodeIds, focusNodesByIds, rfInstance]);

  const handleStepProblem = useCallback(
    (delta: number) => {
      if (orderedProblemNodes.length === 0) {
        return;
      }
      setProblemCursorIndex((prev) => {
        const len = orderedProblemNodes.length;
        const next = prev < 0 ? (delta >= 0 ? 0 : len - 1) : (prev + delta + len) % len;
        const target = orderedProblemNodes[next];
        if (target) {
          window.setTimeout(() => focusNodesByIds([target.node_id]), 30);
        }
        return next;
      });
    },
    [orderedProblemNodes, focusNodesByIds]
  );

  const handleFitAllProblems = useCallback(() => {
    setProblemCursorIndex(-1);
    if (orderedProblemNodes.length > 0) {
      focusNodesByIds(orderedProblemNodes.map((n) => n.node_id));
    }
  }, [orderedProblemNodes, focusNodesByIds]);

  const handleClickOpenRingsCounter = useCallback(() => {
    const openRings = rings.filter((r) => r.isOpenRing);
    if (openRings.length === 0) {
      return;
    }
    const currIdx = activeRing ? openRings.findIndex((r) => r.ringId === activeRing) : -1;
    const nextRing = openRings[(currIdx + 1) % openRings.length];
    handleSelectRing(nextRing.ringId);
  }, [rings, activeRing, handleSelectRing]);

  const handleLocateNodeOnly = useCallback(
    (nodeId: string) => {
      closePopover();
      setIsolatedPathTargetId(null);
      setEdgeTopologyNodeId(null);
      setIsProblemsFilterActive(false);
      setActiveRing(null);
      setFocusedNodeId(null);
      setLocatedNodeId(nodeId);
      window.setTimeout(() => focusNodesByIds([nodeId]), 50);
    },
    [closePopover, focusNodesByIds]
  );

  const handleSelectSearchNode = useCallback(
    (nodeId: string) => {
      closePopover();
      setIsolatedPathTargetId(null);
      setEdgeTopologyNodeId(null);
      setIsProblemsFilterActive(false);
      setActiveRing(null);
      setSearchQuery('');
      setLocatedNodeId(null);
      setFocusedNodeId(nodeId);
      window.setTimeout(() => focusNodesByIds([nodeId]), 50);
    },
    [closePopover, focusNodesByIds]
  );

  const handleSelectSearchEdgeDevice = useCallback(
    (parentNodeId: string, deviceName: string) => {
      closePopover();
      setIsolatedPathTargetId(null);
      setEdgeTopologyNodeId(null);
      setIsProblemsFilterActive(false);
      setProblemCursorIndex(-1);
      setActiveRing(null);
      setSearchQuery('');
      setFocusedNodeId(null);
      setLocatedNodeId(parentNodeId);
      setInitialEdgeDeviceFilter(deviceName);

      const matchedDev = parsed.edgeDevices.find(
        (d) => d.parent_node_id === parentNodeId && d.name === deviceName
      );
      if (matchedDev) {
        setDrawerNodeId(null);
        setDrawerEdgeDeviceId(matchedDev.device_id);
      }
      window.setTimeout(() => focusNodesByIds([parentNodeId]), 50);
    },
    [closePopover, parsed.edgeDevices, focusNodesByIds]
  );

  const handleSelectIncident = useCallback(
    (inc: TopologyIncident) => {
      closePopover();
      setIsolatedPathTargetId(null);
      if (activeRing && inc.ringId && activeRing !== inc.ringId) {
        setActiveRing(null);
      } else if (activeRing && !inc.ringId) {
        setActiveRing(null);
      }
      if (inc.focusNodeIds.length > 0) {
        setFocusedNodeId(inc.focusNodeIds[0]);
        window.setTimeout(() => focusNodesByIds(inc.focusNodeIds), 60);
      }
    },
    [activeRing, closePopover, focusNodesByIds]
  );

  const handleSearchChange = useCallback((query: string) => {
    setSearchQuery(query);
  }, []);

  const handleSearchSubmit = useCallback(() => {
    if (!searchMatchNodeIds || searchMatchNodeIds.size === 0) {
      return;
    }
    focusNodesByIds(Array.from(searchMatchNodeIds));
  }, [searchMatchNodeIds, focusNodesByIds]);

  const handleToggleTheme = useCallback(() => {
    setThemeMode((prev) => {
      const next: ThemeMode = prev === 'dark' ? 'light' : 'dark';
      saveStoredTheme(next);
      return next;
    });
  }, []);

  const handleToggleFullscreen = useCallback(() => {
    const el = containerRef.current;
    if (!el) {
      return;
    }
    if (!document.fullscreenElement) {
      el.requestFullscreen?.().catch(() => {});
    } else {
      document.exitFullscreen?.().catch(() => {});
    }
  }, []);

  useEffect(() => {
    const onFsChange = () => setIsFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, []);

  const rootClass = css`
    width: ${isFullscreen ? '100vw' : `${width}px`};
    height: ${isFullscreen ? '100vh' : `${height}px`};
    display: flex;
    flex-direction: column;
    background: ${tokens.canvasGradient};
    color: ${tokens.textPrimary};
    border-radius: ${isFullscreen ? '0' : '10px'};
    border: 1px solid ${tokens.surfaceBorder};
    overflow: hidden;
    position: relative;
  `;

  const canvasWrapClass = css`
    flex: 1 1 0%;
    min-width: 0;
    height: 100%;
    min-height: 0;
    position: relative;
    background-color: ${tokens.canvasBg};
    background-image: ${tokens.mode === 'light'
      ? `radial-gradient(${tokens.gridDot} 1px, transparent 1px)`
      : 'none'};
    background-size: ${tokens.mode === 'light' ? '20px 20px' : 'auto'};

    /* React Flow v12: manter .react-flow__nodes sem stacking context (z-index: auto)
       para que ringGroup (-10) fique ABAIXO das arestas (1) e badges (5), enquanto
       switchNode (10) fica ACIMA de tudo no canvas. */
    .react-flow__nodes {
      z-index: auto !important;
    }

    .react-flow__node-ringGroup {
      pointer-events: none !important;
    }

    .react-flow__edges {
      z-index: ${TOPOLOGY_LAYER_Z.edge} !important;
    }

    .react-flow__edgelabel-renderer {
      z-index: ${TOPOLOGY_LAYER_Z.edgeLabel} !important;
    }

    .react-flow__controls {
      background: ${tokens.surfaceElevated};
      border: 1px solid ${tokens.surfaceBorderStrong};
      border-radius: 8px;
      overflow: hidden;
      box-shadow: ${tokens.shadow};
    }

    .react-flow__controls-button {
      background: ${tokens.surfaceElevated};
      border-bottom: 1px solid ${tokens.surfaceBorder};
      color: ${tokens.textPrimary};
      fill: ${tokens.textPrimary};
    }

    .react-flow__controls-button:hover {
      background: ${tokens.chipBg};
    }

    .react-flow__attribution {
      display: none;
    }
  `;

  const legendClass = css`
    position: absolute;
    left: 54px;
    bottom: 14px;
    z-index: 25;
    display: flex;
    align-items: center;
    gap: 12px;
    flex-wrap: wrap;
    padding: 6px 12px;
    border-radius: 8px;
    background: ${tokens.surfaceElevated};
    border: 1px solid ${tokens.surfaceBorder};
    box-shadow: ${tokens.shadow};
    font-size: 11.5px;
    color: ${tokens.textSecondary};
    backdrop-filter: blur(8px);
  `;

  const emptyClass = css`
    position: absolute;
    inset: 0;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 8px;
    color: ${tokens.textSecondary};
    text-align: center;
    padding: 24px;
  `;

  const breadcrumbItems = useMemo(
    () =>
      buildBreadcrumbItems({
        salaTrail,
        activeSala: effectiveSala,
        activeRing: isolatedPathResult || edgeTopologyLayout ? null : activeRing,
        focusedNodeLabel: isolatedPathResult || edgeTopologyLayout ? null : focusedNodeLabel,
        isolatedPathLabel: isolatedPathResult ? isolatedPathResult.targetLabel : null,
        edgeTopologyLabel: edgeTopologyLayout
          ? edgeTopologyLayout.parentNode.label || edgeTopologyLayout.parentNode.hostname
          : null,
      }),
    [salaTrail, effectiveSala, activeRing, focusedNodeLabel, isolatedPathResult, edgeTopologyLayout]
  );

  const handleBreadcrumbClick = useCallback(
    (item: BreadcrumbItem) => {
      closePopover();
      if (item.kind === 'sala') {
        if (item.value.toLowerCase() === effectiveSala.toLowerCase()) {
          setIsolatedPathTargetId(null);
          setEdgeTopologyNodeId(null);
          setIsProblemsFilterActive(false);
          setActiveRing(null);
          setFocusedNodeId(null);
          setLocatedNodeId(null);
          if (rfInstance) {
            window.requestAnimationFrame(() => rfInstance.fitView({ padding: 0.024, duration: 400 }));
          }
        } else {
          handleDrillToSala(item.value);
        }
        return;
      }
      if (item.kind === 'ring') {
        setIsolatedPathTargetId(null);
        setEdgeTopologyNodeId(null);
        setIsProblemsFilterActive(false);
        setFocusedNodeId(null);
        setLocatedNodeId(null);
        setActiveRing(item.value);
      }
    },
    [closePopover, effectiveSala, handleDrillToSala, rfInstance]
  );

  const activeOpenRingRisk = activeRing ? graphAnalysis.openRingRisks[activeRing] : undefined;

  return (
    <div ref={containerRef} className={rootClass} data-theme={themeMode}>
      <HeaderStrip
        tokens={tokens}
        themeMode={themeMode}
        visualLayer={visualLayer}
        breadcrumbItems={breadcrumbItems}
        stats={stats}
        lastUpdatedMs={telemetry.lastUpdatedMs}
        hasQueryError={data.state === 'Error' || Boolean(data.errors && data.errors.length > 0)}
        rings={rings}
        activeRing={activeRing}
        focusedNodeLabel={focusedNodeLabel}
        searchQuery={searchQuery}
        searchResults={searchDetailed}
        isFullscreen={isFullscreen}
        isIncidentsOpen={activePopover?.id === 'header-alerts'}
        isEdgeDevicesSummaryOpen={activePopover?.id === 'header-edge-devices'}
        isProblemsFilterActive={isProblemsFilterActive}
        onSelectLayer={setVisualLayer}
        onSelectRing={handleSelectRing}
        onClearFocus={() => {
          setFocusedNodeId(null);
          setLocatedNodeId(null);
        }}
        onToggleIncidents={handleToggleIncidents}
        onToggleEdgeDevicesSummary={handleToggleEdgeDevicesSummary}
        onToggleProblemsFilter={handleToggleProblemsFilter}
        onClickOpenRingsCounter={handleClickOpenRingsCounter}
        onSearchChange={handleSearchChange}
        onSearchSubmit={handleSearchSubmit}
        onSelectSearchNode={handleSelectSearchNode}
        onSelectSearchEdgeDevice={handleSelectSearchEdgeDevice}
        onToggleTheme={handleToggleTheme}
        onToggleFullscreen={handleToggleFullscreen}
        onBreadcrumbClick={handleBreadcrumbClick}
      />

      {/* Navegador de Problemas Espalhados pelo Mapa (permite visão panorâmica + salto 1-a-1 entre anéis distantes) */}
      {isProblemsFilterActive && orderedProblemNodes.length > 0 && (
        <div
          role="toolbar"
          aria-label="Navegação entre problemas espalhados pelo mapa"
          className={css`
            flex-shrink: 0;
            display: flex;
            align-items: center;
            justify-content: center;
            flex-wrap: wrap;
            gap: 8px;
            padding: 6px 12px;
            background: ${tokens.surfaceElevated};
            border-bottom: 1.5px solid ${tokens.warning};
            color: ${tokens.textPrimary};
            font-size: 11.5px;
            z-index: 25;
          `}
        >
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontWeight: 700 }}>
            <AlertTriangleIcon size={13} color={tokens.warning} />
            <span>
              Problemas / L1: <strong>{orderedProblemNodes.length} equipamento(s)</strong>
            </span>
          </span>

          <div style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
            <button
              type="button"
              onClick={() => handleStepProblem(-1)}
              title="Problema anterior"
              aria-label="Problema anterior"
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                width: 24,
                height: 24,
                borderRadius: 5,
                border: `1px solid ${tokens.surfaceBorderStrong}`,
                background: tokens.surfaceBg,
                color: tokens.textPrimary,
                cursor: 'pointer',
              }}
            >
              <ChevronLeftIcon size={13} />
            </button>

            <span
              style={{
                padding: '2px 8px',
                borderRadius: 5,
                background: tokens.surfaceBg,
                border: `1px solid ${tokens.surfaceBorder}`,
                fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
                fontWeight: 700,
              }}
            >
              {problemCursorIndex >= 0 && orderedProblemNodes[problemCursorIndex]
                ? `${problemCursorIndex + 1}/${orderedProblemNodes.length}: ${
                    orderedProblemNodes[problemCursorIndex].label ||
                    orderedProblemNodes[problemCursorIndex].hostname
                  } (${orderedProblemNodes[problemCursorIndex].ring_id})`
                : 'Visão panorâmica (todos)'}
            </span>

            <button
              type="button"
              onClick={() => handleStepProblem(1)}
              title="Próximo problema"
              aria-label="Próximo problema"
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                width: 24,
                height: 24,
                borderRadius: 5,
                border: `1px solid ${tokens.surfaceBorderStrong}`,
                background: tokens.surfaceBg,
                color: tokens.textPrimary,
                cursor: 'pointer',
              }}
            >
              <ChevronRightIcon size={13} />
            </button>
          </div>

          {problemCursorIndex >= 0 && (
            <>
              <button
                type="button"
                onClick={handleFitAllProblems}
                style={{
                  height: 24,
                  padding: '0 8px',
                  borderRadius: 5,
                  fontSize: 11,
                  fontWeight: 700,
                  border: `1px solid ${tokens.surfaceBorderStrong}`,
                  background: tokens.surfaceBg,
                  color: tokens.textPrimary,
                  cursor: 'pointer',
                }}
              >
                Enquadrar todos
              </button>

              {orderedProblemNodes[problemCursorIndex] && (
                <button
                  type="button"
                  onClick={() =>
                    handleOpenSideDrawer(orderedProblemNodes[problemCursorIndex].node_id)
                  }
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 4,
                    height: 24,
                    padding: '0 8px',
                    borderRadius: 5,
                    fontSize: 11,
                    fontWeight: 700,
                    border: `1px solid ${tokens.valeAccent}`,
                    background: tokens.valeAccent,
                    color: '#ffffff',
                    cursor: 'pointer',
                  }}
                >
                  <SidebarPanelIcon size={12} color="#ffffff" />
                  <span>Abrir Painel</span>
                </button>
              )}
            </>
          )}

          <button
            type="button"
            onClick={handleToggleProblemsFilter}
            title="Sair do filtro de problemas"
            aria-label="Sair do filtro de problemas"
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              width: 24,
              height: 24,
              borderRadius: 5,
              border: '1px solid transparent',
              background: 'transparent',
              color: tokens.textMuted,
              cursor: 'pointer',
            }}
          >
            <CloseIcon size={13} />
          </button>
        </div>
      )}

      {/* Faixa Contextual quando uma Linha / Enlace está clicado (mostra claramente as 2 pontas conectadas) */}
      {selectedEdge && !focusedNode && !isolatedPathResult && !edgeTopologyLayout && !ringView && (() => {
        const srcNode = parsed.nodes.find((n) => n.node_id === selectedEdge.source_id);
        const dstNode = parsed.nodes.find((n) => n.node_id === selectedEdge.target_id);
        const srcLabel = srcNode?.label || srcNode?.hostname || selectedEdge.source_id;
        const dstLabel = dstNode?.label || dstNode?.hostname || selectedEdge.target_id;
        return (
          <div
            role="toolbar"
            aria-label="Enlace selecionado"
            className={css`
              flex-shrink: 0;
              display: flex;
              align-items: center;
              justify-content: center;
              flex-wrap: wrap;
              gap: 10px;
              padding: 6px 12px;
              background: ${tokens.surfaceElevated};
              border-bottom: 1px solid ${tokens.surfaceBorderStrong};
              color: ${tokens.textPrimary};
              font-size: 12px;
              white-space: nowrap;
              z-index: 25;
            `}
          >
            <RouteIcon size={14} color={tokens.valeAccent} />
            <span style={{ fontWeight: 700 }}>Enlace conectado:</span>
            <button
              type="button"
              onClick={() => handleOpenSideDrawer(selectedEdge.source_id)}
              title={`Abrir painel lateral de ${srcLabel}`}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 5,
                height: 24,
                padding: '0 8px',
                borderRadius: 5,
                fontSize: 11.5,
                fontWeight: 700,
                background: tokens.surfaceBg,
                border: `1px solid ${tokens.valeAccent}`,
                color: tokens.textPrimary,
                cursor: 'pointer',
              }}
            >
              <span>{srcLabel}</span>
              {selectedEdge.source_port && (
                <span
                  style={{
                    fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
                    color: tokens.valeAccent,
                  }}
                >
                  ({selectedEdge.source_port})
                </span>
              )}
            </button>

            <span style={{ color: tokens.textMuted, fontWeight: 700 }}>↔</span>

            <button
              type="button"
              onClick={() => handleOpenSideDrawer(selectedEdge.target_id)}
              title={`Abrir painel lateral de ${dstLabel}`}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 5,
                height: 24,
                padding: '0 8px',
                borderRadius: 5,
                fontSize: 11.5,
                fontWeight: 700,
                background: tokens.surfaceBg,
                border: `1px solid ${tokens.valeAccent}`,
                color: tokens.textPrimary,
                cursor: 'pointer',
              }}
            >
              <span>{dstLabel}</span>
              {selectedEdge.target_port && (
                <span
                  style={{
                    fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
                    color: tokens.valeAccent,
                  }}
                >
                  ({selectedEdge.target_port})
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={() => {
                setSelectedEdgeId(null);
                closePopover();
              }}
              title="Limpar seleção do enlace (Esc)"
              aria-label="Limpar seleção do enlace"
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                width: 24,
                height: 24,
                borderRadius: 5,
                border: '1px solid transparent',
                background: 'transparent',
                color: tokens.textMuted,
                cursor: 'pointer',
              }}
            >
              <CloseIcon size={13} />
            </button>
          </div>
        );
      })()}

      {/* Faixa Contextual dedicada acima do canvas (nunca sobrepõe o CORE-01 nem nós do topo) */}
      {focusedNode && !isolatedPathResult && !edgeTopologyLayout && !ringView && (
        <div
          role="toolbar"
          aria-label="Ações do equipamento selecionado"
          className={css`
            flex-shrink: 0;
            display: flex;
            align-items: center;
            justify-content: center;
            flex-wrap: wrap;
            gap: 10px;
            padding: 6px 12px;
            background: ${tokens.surfaceElevated};
            border-bottom: 1px solid ${tokens.surfaceBorderStrong};
            color: ${tokens.textPrimary};
            font-size: 12px;
            white-space: nowrap;
            z-index: 25;
          `}
        >
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontWeight: 700 }}>
            {focusedNode.role === 'core' ? (
              <CoreSwitchIcon size={15} color={tokens.nodeIconCore} />
            ) : focusedNode.role === 'distribution' ? (
              <DistSwitchIcon size={15} color={tokens.nodeIconCore} />
            ) : focusedNode.role === 'radio' ? (
              <RadioTowerIcon size={15} color={tokens.nodeIcon} />
            ) : (
              <AccessSwitchIcon size={15} color={tokens.nodeIcon} />
            )}
            <span>{focusedNode.label || focusedNode.hostname}</span>
            {focusedNode.ip && (
              <span
                style={{
                  fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
                  fontSize: 11.5,
                  fontWeight: 600,
                  color: tokens.textSecondary,
                }}
              >
                · {focusedNode.ip}
              </span>
            )}
          </span>

          <span style={{ width: 1, height: 16, background: tokens.surfaceBorder }} />

          <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            <button
              type="button"
              onClick={() => handleOpenSideDrawer(focusedNode.node_id)}
              className={css`
                display: inline-flex;
                align-items: center;
                gap: 5px;
                height: 26px;
                padding: 0 10px;
                border-radius: 6px;
                font-size: 11.5px;
                font-weight: 700;
                cursor: pointer;
                border: 1px solid ${tokens.valeAccent};
                background: ${tokens.valeAccent};
                color: #ffffff;
                transition: background 120ms ease, border-color 120ms ease;

                &:hover {
                  background: ${tokens.valeAccentHover};
                  border-color: ${tokens.valeAccentHover};
                }
              `}
            >
              <SidebarPanelIcon size={13} color="#ffffff" />
              <span>Painel & Gráficos</span>
            </button>

            {canIsolateSelected && (
              <button
                type="button"
                onClick={() => handleIsolatePath(focusedNode.node_id)}
                className={css`
                  display: inline-flex;
                  align-items: center;
                  gap: 5px;
                  height: 26px;
                  padding: 0 10px;
                  border-radius: 6px;
                  font-size: 11.5px;
                  font-weight: 700;
                  cursor: pointer;
                  border: 1px solid ${tokens.surfaceBorderStrong};
                  background: ${tokens.surfaceBg};
                  color: ${tokens.textPrimary};
                  transition: border-color 120ms ease, color 120ms ease;

                  &:hover {
                    border-color: ${tokens.valeAccent};
                    color: ${tokens.valeAccent};
                  }
                `}
              >
                <RouteIcon size={13} />
                <span>Isolar caminho</span>
              </button>
            )}

            {(edgeDeviceCountsByNode[focusedNode.node_id]?.total ?? 0) > 0 && (
              <button
                type="button"
                onClick={() => handleOpenEdgeTopology(focusedNode.node_id)}
                className={css`
                  display: inline-flex;
                  align-items: center;
                  gap: 5px;
                  height: 26px;
                  padding: 0 10px;
                  border-radius: 6px;
                  font-size: 11.5px;
                  font-weight: 700;
                  cursor: pointer;
                  border: 1px solid ${tokens.surfaceBorderStrong};
                  background: ${tokens.surfaceBg};
                  color: ${tokens.textPrimary};
                  transition: border-color 120ms ease, color 120ms ease;

                  &:hover {
                    border-color: ${tokens.valeAccent};
                    color: ${tokens.valeAccent};
                  }
                `}
              >
                <PlugIcon size={13} />
                <span>Mini-topologia ({edgeDeviceCountsByNode[focusedNode.node_id]?.total})</span>
              </button>
            )}
          </div>

          <button
            type="button"
            onClick={() => {
              setFocusedNodeId(null);
              setLocatedNodeId(null);
            }}
            title="Limpar seleção (Esc)"
            aria-label="Limpar seleção"
            className={css`
              display: inline-flex;
              align-items: center;
              justify-content: center;
              width: 24px;
              height: 24px;
              border-radius: 5px;
              border: 1px solid transparent;
              background: transparent;
              color: ${tokens.textMuted};
              cursor: pointer;
              padding: 0;

              &:hover {
                background: ${tokens.chipBg};
                border-color: ${tokens.surfaceBorder};
                color: ${tokens.textPrimary};
              }
            `}
          >
            <CloseIcon size={13} />
          </button>
        </div>
      )}

      {edgeTopologyLayout && (
        <div
          role="status"
          aria-label="Mini-topologia de dispositivos de borda ativa"
          className={css`
            flex-shrink: 0;
            display: flex;
            align-items: center;
            justify-content: center;
            flex-wrap: wrap;
            gap: 10px;
            padding: 6px 12px;
            background: ${tokens.surfaceElevated};
            border-bottom: 1.5px solid ${tokens.valeAccent};
            color: ${tokens.textPrimary};
            font-size: 12px;
            z-index: 25;
          `}
        >
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontWeight: 700 }}>
            <PlugIcon size={14} color={tokens.valeAccent} />
            <span>
              Mini-topologia em Estrela:{' '}
              <strong>{edgeTopologyLayout.parentNode.label || edgeTopologyLayout.parentNode.hostname}</strong>
            </span>
          </span>

          <span style={{ color: tokens.textSecondary, fontSize: 11.5, fontWeight: 600 }}>
            · {edgeTopologyLayout.totalCount} ativo(s) · {edgeTopologyLayout.okCount} OK
            {edgeTopologyLayout.downCount > 0 ? (
              <span style={{ color: tokens.critical, fontWeight: 700 }}>
                {' '}
                · {edgeTopologyLayout.downCount} Fora
              </span>
            ) : null}
            {edgeTopologyLayout.mismatchCount > 0 ? (
              <span style={{ color: tokens.critical, fontWeight: 700 }}>
                {' '}
                · {edgeTopologyLayout.mismatchCount} 100M Half
              </span>
            ) : null}
            {edgeTopologyLayout.cableMovedCount > 0 ? (
              <span style={{ color: tokens.warning, fontWeight: 700 }}>
                {' '}
                · {edgeTopologyLayout.cableMovedCount} Cabo movido?
              </span>
            ) : null}
          </span>

          <button
            type="button"
            onClick={() => handleOpenSideDrawer(edgeTopologyLayout.parentNode.node_id)}
            className={css`
              display: inline-flex;
              align-items: center;
              gap: 5px;
              height: 26px;
              padding: 0 10px;
              border-radius: 6px;
              font-size: 11.5px;
              font-weight: 700;
              cursor: pointer;
              border: 1px solid ${tokens.surfaceBorderStrong};
              background: ${tokens.surfaceBg};
              color: ${tokens.textPrimary};
              transition: border-color 120ms ease, color 120ms ease;

              &:hover {
                border-color: ${tokens.valeAccent};
                color: ${tokens.valeAccent};
              }
            `}
          >
            <SidebarPanelIcon size={13} />
            <span>Painel & Gráficos</span>
          </button>

          <button
            type="button"
            onClick={handleExitIsolatedPath}
            className={css`
              display: inline-flex;
              align-items: center;
              gap: 5px;
              height: 26px;
              padding: 0 10px;
              border-radius: 6px;
              font-size: 11.5px;
              font-weight: 700;
              cursor: pointer;
              border: 1px solid ${tokens.surfaceBorderStrong};
              background: ${tokens.surfaceBg};
              color: ${tokens.textPrimary};
              transition: border-color 120ms ease, color 120ms ease;

              &:hover {
                border-color: ${tokens.valeAccent};
                color: ${tokens.valeAccent};
              }
            `}
          >
            <ArrowLeftIcon size={13} />
            <span>Voltar ao mapa</span>
          </button>
        </div>
      )}

      {isolatedPathResult && (
        <div
          role="status"
          aria-label="Modo caminho isolado ativo"
          className={css`
            flex-shrink: 0;
            display: flex;
            align-items: center;
            justify-content: center;
            flex-wrap: wrap;
            gap: 10px;
            padding: 6px 12px;
            background: ${tokens.surfaceElevated};
            border-bottom: 1.5px solid ${tokens.valeAccent};
            color: ${tokens.textPrimary};
            font-size: 12px;
            z-index: 25;
          `}
        >
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontWeight: 700 }}>
            <RouteIcon size={14} color={tokens.valeAccent} />
            <span>
              Caminho isolado: <strong>{isolatedPathResult.targetLabel}</strong> →{' '}
              <strong>{isolatedPathResult.rootLabel}</strong>
            </span>
          </span>

          <span style={{ color: tokens.textSecondary, fontSize: 11.5, fontWeight: 600 }}>
            · {isolatedPathResult.upstreamCount} upstream
            {isolatedPathResult.downstreamCount > 0
              ? ` · ${isolatedPathResult.downstreamCount} dependente${
                  isolatedPathResult.downstreamCount > 1 ? 's' : ''
                }`
              : ''}
          </span>

          <span
            style={{
              padding: '2px 7px',
              borderRadius: 5,
              fontSize: 11,
              fontWeight: 700,
              color:
                isolatedPathResult.healthStatus === 'broken'
                  ? tokens.critical
                  : isolatedPathResult.healthStatus === 'degraded' ||
                    isolatedPathResult.healthStatus === 'no_redundancy'
                  ? tokens.warning
                  : tokens.ok,
              background: `color-mix(in srgb, ${
                isolatedPathResult.healthStatus === 'broken'
                  ? tokens.critical
                  : isolatedPathResult.healthStatus === 'degraded' ||
                    isolatedPathResult.healthStatus === 'no_redundancy'
                  ? tokens.warning
                  : tokens.ok
              } 12%, transparent)`,
              border: `1px solid color-mix(in srgb, ${
                isolatedPathResult.healthStatus === 'broken'
                  ? tokens.critical
                  : isolatedPathResult.healthStatus === 'degraded' ||
                    isolatedPathResult.healthStatus === 'no_redundancy'
                  ? tokens.warning
                  : tokens.ok
              } 42%, transparent)`,
            }}
          >
            {isolatedPathResult.healthSummary}
          </span>

          <button
            type="button"
            onClick={handleExitIsolatedPath}
            className={css`
              display: inline-flex;
              align-items: center;
              gap: 5px;
              height: 26px;
              padding: 0 10px;
              border-radius: 6px;
              font-size: 11.5px;
              font-weight: 700;
              cursor: pointer;
              border: 1px solid ${tokens.surfaceBorderStrong};
              background: ${tokens.surfaceBg};
              color: ${tokens.textPrimary};
              transition: border-color 120ms ease, color 120ms ease;

              &:hover {
                border-color: ${tokens.valeAccent};
                color: ${tokens.valeAccent};
              }
            `}
          >
            <ArrowLeftIcon size={13} />
            <span>Voltar ao mapa</span>
          </button>
        </div>
      )}

      {ringView && activeRing && (
        <div
          className={css`
            flex-shrink: 0;
            display: flex;
            flex-direction: column;
            align-items: center;
            gap: 4px;
            padding: 6px 14px;
            background: ${tokens.surfaceElevated};
            border-bottom: 1.5px solid
              ${graphAnalysis.openRingIds.has(activeRing) || !ringView.isRedundantRing
                ? tokens.warning
                : tokens.ok};
            font-size: 12px;
            color: ${tokens.textPrimary};
            z-index: 25;
          `}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', fontWeight: 700 }}>
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
              {ringView.isRedundantRing ? <RingIcon size={13} /> : <BranchIcon size={13} />}
              <span>{ringView.isRedundantRing ? `Anel: ${activeRing}` : `Grupo: ${activeRing}`}</span>
            </span>
            <span style={{ color: tokens.textSecondary, fontWeight: 600 }}>
              {ringView.isRedundantRing && ringView.spurMemberCount > 0
                ? `${ringView.cycleMemberCount} no ciclo + ${ringView.spurMemberCount} em ramal + ${ringView.aggregatorCount} agregador(es)`
                : `${ringView.ringNodeCount} switch(es) + ${ringView.aggregatorCount} agregador(es)`}
              {ringView.cycleCount >= 2 ? ` · ${ringView.cycleCount} sub-anéis acoplados` : ''}
            </span>
            {!ringView.isRedundantRing ? (
              <span style={{ color: tokens.warning, display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                <AlertTriangleIcon size={13} />
                <span>Sem redundância (topologia radial/linear — não forma anel fechado)</span>
              </span>
            ) : graphAnalysis.openRingIds.has(activeRing) ? (
              <span style={{ color: tokens.critical, display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                <UnlockIcon size={13} />
                <span>ANEL ABERTO (Enlace interrompido)</span>
              </span>
            ) : (
              <>
                <span style={{ color: tokens.ok, display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                  <CheckCircleIcon size={13} />
                  <span>Anel redundante fechado</span>
                </span>
                {(() => {
                  const downSpurs = ringView.nodes.filter(
                    (n) =>
                      graphAnalysis.spurNodeIds.has(n.node_id) &&
                      telemetry.byNodeId[n.node_id]?.status === 'down'
                  );
                  if (downSpurs.length === 0) {
                    return null;
                  }
                  return (
                    <span
                      style={{
                        color: tokens.critical,
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 4,
                      }}
                    >
                      <AlertTriangleIcon size={13} />
                      <span>
                        Ramal externo fora ({downSpurs.map((s) => s.label || s.hostname).join(', ')})
                      </span>
                    </span>
                  );
                })()}
              </>
            )}
            <button
              type="button"
              onClick={() => handleSelectRing(null)}
              style={{
                background: 'transparent',
                border: `1px solid ${tokens.surfaceBorderStrong}`,
                borderRadius: 6,
                padding: '2px 8px',
                fontSize: 11,
                fontWeight: 600,
                color: tokens.textPrimary,
                cursor: 'pointer',
              }}
            >
              Voltar ao Geral
            </button>
          </div>

          {activeOpenRingRisk && (
            <div
              style={{
                fontSize: 11,
                color: tokens.warning,
                fontWeight: 600,
                textAlign: 'center',
                display: 'inline-flex',
                alignItems: 'center',
                gap: 5,
              }}
            >
              <AlertTriangleIcon size={12} />
              <span>
                Risco em 2ª falha: queda em {activeOpenRingRisk.criticalNextEdgeLabel} isolará até{' '}
                {activeOpenRingRisk.maxIsolatedSwitches} switch(es) (
                {activeOpenRingRisk.isolatedSwitchLabels.join(', ')}) e{' '}
                {activeOpenRingRisk.maxIsolatedEdgeDevices} ativo(s) de borda.
              </span>
            </div>
          )}
        </div>
      )}

      <TopologyPopoverHost
        canvasContainerRef={canvasWrapRef}
        nodes={parsed.nodes}
        edges={parsed.edges}
        edgeDevices={parsed.edgeDevices}
        byNodeId={telemetry.byNodeId}
        byEdgeId={telemetry.byEdgeId}
        byDeviceId={telemetry.byDeviceId}
        graphAnalysis={graphAnalysis}
        tokens={tokens}
        onSelectIncident={handleSelectIncident}
        onFocusNode={(nodeId) => {
          setLocatedNodeId(null);
          setFocusedNodeId(nodeId);
          focusNodesByIds([nodeId]);
        }}
        onLocateNodeOnly={handleLocateNodeOnly}
        onIsolatePath={handleIsolatePath}
        onOpenEdgeTopology={handleOpenEdgeTopology}
        onOpenSideDrawer={handleOpenSideDrawer}
        onOpenEdgeDeviceDrawer={(dev) => handleOpenEdgeDeviceDrawer(dev.device_id)}
        canIsolateNode={canIsolateNode}
        onDrillToSala={handleDrillToSala}
        initialEdgeDeviceFilter={initialEdgeDeviceFilter}
      />

      <div
        style={{
          flex: 1,
          minHeight: 0,
          width: '100%',
          display: 'flex',
          flexDirection: 'row',
          overflow: 'hidden',
          position: 'relative',
        }}
      >
        <div ref={canvasWrapRef} className={canvasWrapClass}>
        {parsed.nodes.length === 0 ? (
          <div className={emptyClass}>
            <div style={{ fontSize: 15, fontWeight: 700, color: tokens.textPrimary }}>
              Nenhuma topologia carregada
            </div>
            <div style={{ fontSize: 12, maxWidth: 460 }}>
              Conecte uma query Infinity apontando para{' '}
              <code>/topology/$&#123;sala&#125;/nodes</code> (e <code>/edges</code>,{' '}
              <code>/edge_devices</code>) ou um JSON consolidado <code>/topology/$&#123;sala&#125;.json</code>.
            </div>
          </div>
        ) : (
          <ReactFlow
            nodes={flowNodes}
            edges={flowEdges}
            nodeTypes={nodeTypes}
            edgeTypes={edgeTypes}
            onInit={(inst) => {
              setRfInstance(inst);
              inst.fitView({ padding: 0.024 });
            }}
            onNodeClick={(_, node) => {
              if (node.type === 'switchNode' && !edgeTopologyLayout) {
                setSelectedEdgeId(null);
                setLocatedNodeId(null);
                setFocusedNodeId((prev) => (prev === node.id ? null : node.id));
              }
            }}
            onEdgeClick={(_, edge) => {
              if (edge.type === 'topologyEdge' && !edgeTopologyLayout) {
                handleSelectEdge(edge.id, false);
              }
            }}
            onNodeDoubleClick={(_, node) => {
              if (node.type === 'switchNode') {
                handleOpenSideDrawer(node.id);
              }
            }}
            onMoveStart={closePreviewOnViewportMove}
            onPaneClick={() => {
              setFocusedNodeId(null);
              setLocatedNodeId(null);
              setSelectedEdgeId(null);
              closePopover();
            }}
            minZoom={0.18}
            maxZoom={2.4}
            fitView
            fitViewOptions={{ padding: 0.024 }}
            proOptions={{ hideAttribution: true }}
          >
            {options.showGrid && tokens.mode === 'dark' && (
              <Background variant={BackgroundVariant.Dots} gap={22} size={1.2} color={tokens.gridDot} />
            )}
            <Controls showInteractive={false}>
              <ControlButton
                onClick={() => setShowMiniMap((prev) => !prev)}
                title={showMiniMap ? 'Ocultar Minimapa' : 'Exibir Minimapa'}
                aria-label={showMiniMap ? 'Ocultar Minimapa' : 'Exibir Minimapa'}
                style={{
                  color: showMiniMap ? tokens.valeAccent : tokens.textPrimary,
                }}
              >
                <MapIcon size={14} color={showMiniMap ? tokens.valeAccent : tokens.textPrimary} />
              </ControlButton>
            </Controls>
            {showMiniMap && (
              <MiniMap
                pannable
                zoomable
                style={{
                  backgroundColor: tokens.minimapBg,
                  border: `1px solid ${tokens.surfaceBorder}`,
                  borderRadius: 8,
                  boxShadow: tokens.shadow,
                }}
                maskColor={tokens.minimapMask}
                nodeStrokeWidth={3}
                nodeStrokeColor={(n) => {
                  if (n.type === 'ringGroup') {
                    return 'transparent';
                  }
                  const st = (n.data as SwitchFlowNode['data'])?.telemetry?.status;
                  if (st === 'down') {
                    return tokens.criticalBorder;
                  }
                  if (st === 'warning') {
                    return tokens.warningBorder;
                  }
                  return tokens.minimapNodeStroke;
                }}
                nodeColor={(n) => {
                  if (n.type === 'ringGroup') {
                    return 'transparent';
                  }
                  const st = (n.data as SwitchFlowNode['data'])?.telemetry?.status;
                  if (st === 'down') {
                    return tokens.criticalBorder;
                  }
                  if (st === 'warning') {
                    return tokens.warningBorder;
                  }
                  if (st === 'up') {
                    return visualLayer === 'operation' ? tokens.minimapNodeOk : tokens.ok;
                  }
                  return tokens.nodata;
                }}
              />
            )}
          </ReactFlow>
        )}

        {visualLayer === 'operation' && (
          <div className={legendClass}>
            <strong style={{ color: tokens.textPrimary }}>Operação:</strong>
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
              <span style={{ width: 8, height: 8, borderRadius: 2, border: `1.5px solid ${tokens.surfaceBorderStrong}` }} />
              Normal (OK)
            </span>
            <span style={{ color: tokens.blocked, display: 'inline-flex', alignItems: 'center', gap: 4 }}>
              <LockIcon size={11} />
              REP ALT
            </span>
            <span style={{ color: tokens.warning, display: 'inline-flex', alignItems: 'center', gap: 5 }}>
              <span style={{ width: 8, height: 8, borderRadius: 2, border: `2px solid ${tokens.warning}` }} />
              Alerta / Degradação
            </span>
            <span style={{ color: tokens.critical, display: 'inline-flex', alignItems: 'center', gap: 5 }}>
              <span style={{ width: 8, height: 8, borderRadius: 2, border: `2px solid ${tokens.critical}` }} />
              Fora / Anel Aberto
            </span>
            <span style={{ color: tokens.nodata, display: 'inline-flex', alignItems: 'center', gap: 5 }}>
              <span style={{ width: 8, height: 8, borderRadius: 2, border: `1.5px dashed ${tokens.nodata}` }} />
              Sem dados
            </span>
          </div>
        )}

        {visualLayer === 'media' && (
          <div className={legendClass}>
            <strong style={{ color: tokens.textPrimary }}>Mídia Física:</strong>
            {MEDIA_LEGEND_ITEMS.map((item) => (
              <span key={item.key} style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                <span
                  style={{
                    width: 18,
                    height: 0,
                    borderTop: `2.5px ${item.dashed ? 'dashed' : 'solid'} ${MEDIA_PALETTE[item.key]}`,
                  }}
                />
                {item.label}
              </span>
            ))}
            <span style={{ color: tokens.blocked, display: 'inline-flex', alignItems: 'center', gap: 4 }}>
              <LockIcon size={11} />
              REP ALT
            </span>
          </div>
        )}
        {/* Aba rápida na borda direita quando um switch está selecionado e o Drawer direito está recolhido */}
        {focusedNode && !drawerNode && !drawerEdgeDevice && (
          <button
            type="button"
            onClick={() => handleOpenSideDrawer(focusedNode.node_id)}
            title={`Abrir painel lateral direito de ${focusedNode.label || focusedNode.hostname}`}
            aria-label={`Abrir painel lateral direito de ${focusedNode.label || focusedNode.hostname}`}
            style={{
              position: 'absolute',
              right: 0,
              top: '50%',
              transform: 'translateY(-50%)',
              zIndex: 26,
              display: 'inline-flex',
              alignItems: 'center',
              gap: 5,
              padding: '8px 10px',
              borderRadius: '8px 0 0 8px',
              border: `1.5px solid ${tokens.valeAccent}`,
              borderRight: 'none',
              background: tokens.surfaceElevated,
              color: tokens.valeAccent,
              fontSize: 11.5,
              fontWeight: 800,
              boxShadow: tokens.shadow,
              cursor: 'pointer',
            }}
          >
            <ChevronLeftIcon size={13} color={tokens.valeAccent} />
            <SidebarPanelIcon size={13} color={tokens.valeAccent} />
            <span>Painel</span>
          </button>
        )}
        </div>

        {drawerNode && (
          <SwitchSideDrawer
            salaId={effectiveSala}
            node={drawerNode}
            allNodes={parsed.nodes}
            edges={parsed.edges}
            edgeDevices={parsed.edgeDevices}
            byNodeId={telemetry.byNodeId}
            byEdgeId={telemetry.byEdgeId}
            byDeviceId={telemetry.byDeviceId}
            graphAnalysis={graphAnalysis}
            panelData={data}
            zabbixPatterns={options.zabbixPatterns}
            simulationPreset={options.simulationPreset}
            switchDrilldownUrl={options.switchDrilldownUrl}
            replaceVariables={replaceVariables}
            tokens={tokens}
            canIsolatePath={canIsolateNode(drawerNode.node_id)}
            lastUpdatedMs={telemetry.lastUpdatedMs}
            onIsolatePath={handleIsolatePath}
            onOpenEdgeTopology={handleOpenEdgeTopology}
            onSelectSwitch={(nextNodeId) => {
              setDrawerEdgeDeviceId(null);
              setDrawerNodeId(nextNodeId);
              if (!edgeTopologyLayout && !isolatedPathResult) {
                setLocatedNodeId(nextNodeId);
                focusNodesByIds([nextNodeId]);
              }
            }}
            onSelectEdgeDevice={(deviceId) => handleOpenEdgeDeviceDrawer(deviceId)}
            onClose={() => setDrawerNodeId(null)}
          />
        )}

        {drawerEdgeDevice && (
          <EdgeDeviceSideDrawer
            salaId={effectiveSala}
            device={drawerEdgeDevice}
            parentNode={drawerEdgeParentNode}
            deviceTelemetry={telemetry.byDeviceId[drawerEdgeDevice.device_id]}
            parentTelemetry={telemetry.byNodeId[drawerEdgeDevice.parent_node_id]}
            panelData={data}
            zabbixPatterns={options.zabbixPatterns}
            simulationPreset={options.simulationPreset}
            edgeDeviceGroupFilter={options.edgeDeviceGroupFilter}
            edgeDeviceProfilesJson={options.edgeDeviceProfilesJson}
            tokens={tokens}
            isEdgeTopologyActive={Boolean(edgeTopologyLayout)}
            onInspectParentSwitch={(parentNodeId) => handleOpenSideDrawer(parentNodeId)}
            onOpenEdgeTopology={handleOpenEdgeTopology}
            onClose={() => setDrawerEdgeDeviceId(null)}
          />
        )}
      </div>
    </div>
  );
};

export const TopologyPanel: React.FC<PanelProps<TopologyPanelOptions>> = (props) => {
  return (
    <ReactFlowProvider>
      <PopoverProvider>
        <TopologyCanvasInner {...props} />
      </PopoverProvider>
    </ReactFlowProvider>
  );
};

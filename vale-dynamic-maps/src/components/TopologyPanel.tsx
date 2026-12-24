import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { PanelProps } from '@grafana/data';
import { locationService } from '@grafana/runtime';
import {
  Background,
  BackgroundVariant,
  Controls,
  MiniMap,
  ReactFlow,
  ReactFlowInstance,
  ReactFlowProvider,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import { css } from '@emotion/css';
import { EdgeLineStyle, ThemeMode, TopologyNode, TopologyPanelOptions, VisualLayer } from '../types';
import { getThemeTokens, loadStoredTheme, MEDIA_PALETTE, saveStoredTheme } from '../theme/tokens';
import { parseTopologyFromSeries } from '../utils/topologyParser';
import { matchZabbixTelemetry } from '../utils/zabbixMatcher';
import { analyzeTopologyGraph, computeFocusSet } from '../utils/graphIntelligence';
import { computeOrthogonalEdgeSlots, organizeHierarchyPositions } from '../utils/layoutOrganizer';
import { SwitchFlowNode, SwitchNode } from './SwitchNode';
import { RingGroupFlowNode, RingGroupNode } from './RingGroupNode';
import { TopologyEdgeLine, TopologyFlowEdge } from './TopologyEdge';
import { HeaderStats, HeaderStrip, RingSummary } from './HeaderStrip';

type AnyFlowNode = SwitchFlowNode | RingGroupFlowNode;

const nodeTypes = {
  switchNode: SwitchNode,
  ringGroup: RingGroupNode,
};

const edgeTypes = {
  topologyEdge: TopologyEdgeLine,
};

const NODE_ESTIMATED_WIDTH = 248;
const NODE_ESTIMATED_HEIGHT = 88;
const GROUP_PAD_X = 24;
const GROUP_PAD_TOP = 34;
const GROUP_PAD_BOTTOM = 28;

/**
 * Calcula automaticamente o espaço livre máximo para os cards (largura/altura)
 * analisando a menor distância entre switches vizinhos do dataset (zero hardcode).
 */
function computeAvailableCardBounds(nodes: TopologyNode[]): { maxCardWidth: number; maxCardHeight: number } {
  let minDx = Number.POSITIVE_INFINITY;
  let minDy = Number.POSITIVE_INFINITY;

  for (let i = 0; i < nodes.length; i++) {
    for (let j = i + 1; j < nodes.length; j++) {
      const dx = Math.abs(nodes[i].x - nodes[j].x);
      const dy = Math.abs(nodes[i].y - nodes[j].y);
      if (dy < 45 && dx > 40 && dx < minDx) {
        minDx = dx;
      }
      if (dx < 45 && dy > 40 && dy < minDy) {
        minDy = dy;
      }
    }
  }

  const maxCardWidth = Number.isFinite(minDx) ? Math.max(195, Math.min(280, Math.round(minDx - 34))) : 250;
  const maxCardHeight = Number.isFinite(minDy) ? Math.max(72, Math.min(110, Math.round(minDy - 64))) : 92;
  return { maxCardWidth, maxCardHeight };
}

/**
 * Escolhe automaticamente os handles (top/bottom/left/right) com base na geometria (dx, dy)
 * entre dois switches, eliminando laços/ganchos por trás dos cards.
 */
function pickSmartHandles(
  src: TopologyNode | undefined,
  dst: TopologyNode | undefined
): { sourceHandle: string; targetHandle: string } {
  if (!src || !dst) {
    return { sourceHandle: 'bottom-s', targetHandle: 'top-t' };
  }
  const dx = dst.x - src.x;
  const dy = dst.y - src.y;

  // Conexão predominantemente horizontal (mesma linha ou vizinhos laterais)
  if (Math.abs(dy) < 55 && Math.abs(dx) > 40) {
    return dx >= 0
      ? { sourceHandle: 'right-s', targetHandle: 'left-t' }
      : { sourceHandle: 'left-s', targetHandle: 'right-t' };
  }
  // Conexão vertical subindo (de baixo para cima)
  if (dy < -40) {
    return { sourceHandle: 'top-s', targetHandle: 'bottom-t' };
  }
  // Padrão hierárquico descendo (top-down)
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
  const [rfInstance, setRfInstance] = useState<ReactFlowInstance<AnyFlowNode, TopologyFlowEdge> | null>(null);
  const [themeMode, setThemeMode] = useState<ThemeMode>(() => loadStoredTheme(options.defaultTheme ?? 'dark'));
  const [visualLayer, setVisualLayer] = useState<VisualLayer>(options.defaultVisualLayer ?? 'media');
  const [lineStyle, setLineStyle] = useState<EdgeLineStyle>(options.edgeLineStyle ?? 'smoothstep');
  const [activeRing, setActiveRing] = useState<string | null>(null);
  const [focusedNodeId, setFocusedNodeId] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [breadcrumb, setBreadcrumb] = useState<string[]>([]);

  const tokens = useMemo(() => getThemeTokens(themeMode), [themeMode]);

  const salaVarName = options.salaVariableName?.trim() || 'sala';
  const currentSala = useMemo(() => {
    const resolved = replaceVariables(`\${${salaVarName}}`);
    if (resolved && resolved !== `\${${salaVarName}}`) {
      return resolved;
    }
    return '';
  }, [replaceVariables, salaVarName]);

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

  const effectiveSala = currentSala || parsed.meta.sala_id || 'topologia';

  useEffect(() => {
    if (!effectiveSala) {
      return;
    }
    setFocusedNodeId(null);
    setActiveRing(null);
    setBreadcrumb((prev) => {
      if (prev.length === 0) {
        return [effectiveSala];
      }
      if (prev[prev.length - 1].toLowerCase() === effectiveSala.toLowerCase()) {
        return prev;
      }
      const existingIdx = prev.findIndex((s) => s.toLowerCase() === effectiveSala.toLowerCase());
      if (existingIdx >= 0) {
        return prev.slice(0, existingIdx + 1);
      }
      return [...prev, effectiveSala];
    });
  }, [effectiveSala]);

  // Sincroniza opções padrão quando alteradas no editor do painel
  useEffect(() => {
    if (options.defaultVisualLayer) {
      setVisualLayer(options.defaultVisualLayer);
    }
  }, [options.defaultVisualLayer]);

  useEffect(() => {
    if (options.edgeLineStyle) {
      setLineStyle(options.edgeLineStyle);
    }
  }, [options.edgeLineStyle]);

  // Tecla Esc limpa Modo Foco instantaneamente
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setFocusedNodeId(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const telemetry = useMemo(
    () =>
      matchZabbixTelemetry({
        series: data.series,
        nodes: parsed.nodes,
        edges: parsed.edges,
        edgeDevices: parsed.edgeDevices,
        patterns: options.zabbixPatterns,
        trafficWarnPct: options.trafficWarnPct,
        trafficCritPct: options.trafficCritPct,
      }),
    [
      data.series,
      parsed.nodes,
      parsed.edges,
      parsed.edgeDevices,
      options.zabbixPatterns,
      options.trafficWarnPct,
      options.trafficCritPct,
    ]
  );

  // Inteligência de Grafo (BFS/DFS: Causa Raiz, Impactados e Anel Aberto)
  const graphAnalysis = useMemo(
    () => analyzeTopologyGraph(parsed.nodes, parsed.edges, telemetry.byNodeId, telemetry.byEdgeId),
    [parsed.nodes, parsed.edges, telemetry.byNodeId, telemetry.byEdgeId]
  );

  // Modo Foco (caminho primário + redundante até o Core e dependentes)
  const focusSet = useMemo(() => {
    if (!focusedNodeId) {
      return null;
    }
    return computeFocusSet(focusedNodeId, parsed.nodes, parsed.edges);
  }, [focusedNodeId, parsed.nodes, parsed.edges]);

  const focusedNodeLabel = useMemo(() => {
    if (!focusedNodeId) {
      return null;
    }
    const found = parsed.nodes.find((n) => n.node_id === focusedNodeId);
    return found ? found.label || found.hostname : null;
  }, [focusedNodeId, parsed.nodes]);

  // Mapeia quais switches possuem alguma porta/enlace com erro físico L1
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

  const handleDrillToSala = useCallback(
    (targetSala: string) => {
      if (!targetSala) {
        return;
      }
      locationService.partial({ [`var-${salaVarName}`]: targetSala }, false);
    },
    [salaVarName]
  );

  const edgeDeviceCountsByNode = useMemo(() => {
    const map: Record<string, { total: number; down: number }> = {};
    for (const dev of parsed.edgeDevices) {
      if (!map[dev.parent_node_id]) {
        map[dev.parent_node_id] = { total: 0, down: 0 };
      }
      map[dev.parent_node_id].total += 1;
      if (telemetry.byDeviceId[dev.device_id]?.status === 'down') {
        map[dev.parent_node_id].down += 1;
      }
    }
    return map;
  }, [parsed.edgeDevices, telemetry.byDeviceId]);

  // Centraliza automaticamente CORE e DIST sobre os anéis (respeitando coord_locked: true)
  const layoutNodes = useMemo(
    () => organizeHierarchyPositions(parsed.nodes, options.autoCenterHierarchy !== false),
    [parsed.nodes, options.autoCenterHierarchy]
  );

  // Calcula trilhos paralelos e offsets de pinos para o roteador ortogonal sem sobreposição
  const orthogonalSlots = useMemo(
    () => computeOrthogonalEdgeSlots(layoutNodes, parsed.edges),
    [layoutNodes, parsed.edges]
  );

  // Calcula colunas alinhadas por anel (swimlanes verticais) + faixa da Camada de Distribuição
  const ringGroupNodes: RingGroupFlowNode[] = useMemo(() => {
    if (options.showRingGroups === false) {
      return [];
    }
    const byRing = new Map<string, TopologyNode[]>();
    for (const node of layoutNodes) {
      const rid = (node.ring_id || '').trim();
      const upper = rid.toUpperCase();
      if (!rid || upper === 'CORE') {
        continue;
      }
      const list = byRing.get(rid) ?? [];
      list.push(node);
      byRing.set(rid, list);
    }

    // Alinha o topo (minY) e a base (maxY) de todos os anéis de acesso (ANEL-*) na mesma coluna visual
    let sharedRingMinY = Number.POSITIVE_INFINITY;
    let sharedRingMaxY = Number.NEGATIVE_INFINITY;
    for (const [ringId, ringNodes] of byRing.entries()) {
      const upper = ringId.toUpperCase();
      if (upper === 'DIST' || upper === 'RF-LINK' || ringNodes.length < 2) {
        continue;
      }
      for (const n of ringNodes) {
        if (n.y < sharedRingMinY) {
          sharedRingMinY = n.y;
        }
        if (n.y + NODE_ESTIMATED_HEIGHT > sharedRingMaxY) {
          sharedRingMaxY = n.y + NODE_ESTIMATED_HEIGHT;
        }
      }
    }

    const groups: RingGroupFlowNode[] = [];
    for (const [ringId, ringNodes] of byRing.entries()) {
      if (ringNodes.length < 2) {
        continue;
      }
      const upper = ringId.toUpperCase();
      const isAccessRing = upper !== 'DIST' && upper !== 'RF-LINK';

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
        if (n.x + NODE_ESTIMATED_WIDTH > maxX) {
          maxX = n.x + NODE_ESTIMATED_WIDTH;
        }
        if (n.y + NODE_ESTIMATED_HEIGHT > maxY) {
          maxY = n.y + NODE_ESTIMATED_HEIGHT;
        }
        if (telemetry.byNodeId[n.node_id]?.status === 'down') {
          hasDownNode = true;
        }
        if (focusSet?.nodeIds.has(n.node_id)) {
          touchesFocus = true;
        }
      }

      const finalMinY = isAccessRing && Number.isFinite(sharedRingMinY) ? sharedRingMinY : minY;
      const finalMaxY = isAccessRing && Number.isFinite(sharedRingMaxY) ? sharedRingMaxY : maxY;
      const displayLabel = upper === 'DIST' ? 'CAMADA DE DISTRIBUIÇÃO' : ringId;

      groups.push({
        id: `__ring_group__${ringId}`,
        type: 'ringGroup',
        position: { x: minX - GROUP_PAD_X, y: finalMinY - GROUP_PAD_TOP },
        draggable: false,
        selectable: false,
        focusable: false,
        zIndex: -10,
        data: {
          ringId: displayLabel,
          nodeCount: ringNodes.length,
          width: maxX - minX + GROUP_PAD_X * 2,
          height: finalMaxY - finalMinY + GROUP_PAD_TOP + GROUP_PAD_BOTTOM,
          isOpenRing: graphAnalysis.openRingIds.has(ringId),
          hasDownNode,
          isDimmed: Boolean(focusSet && !touchesFocus),
          tokens,
        },
      });
    }
    return groups;
  }, [options.showRingGroups, layoutNodes, telemetry.byNodeId, graphAnalysis.openRingIds, focusSet, tokens]);

  const availableBounds = useMemo(() => computeAvailableCardBounds(layoutNodes), [layoutNodes]);

  const flowNodes: AnyFlowNode[] = useMemo(() => {
    const switchNodes: SwitchFlowNode[] = layoutNodes.map((node) => {
      const counts = edgeDeviceCountsByNode[node.node_id] ?? { total: 0, down: 0 };
      const isRootCause = graphAnalysis.rootCauseMap[node.node_id] !== undefined;
      const impactedCount = graphAnalysis.rootCauseMap[node.node_id] ?? 0;
      const isImpacted = graphAnalysis.impactedByMap[node.node_id] !== undefined;
      const isFocused = focusedNodeId === node.node_id;
      const isDimmed = Boolean(focusSet && !focusSet.nodeIds.has(node.node_id));

      return {
        id: node.node_id,
        type: 'switchNode',
        position: { x: node.x, y: node.y },
        draggable: !node.coord_locked,
        zIndex: isFocused ? 30 : 20,
        data: {
          topologyNode: node,
          telemetry: telemetry.byNodeId[node.node_id],
          edgeDeviceCount: counts.total,
          edgeDeviceDownCount: counts.down,
          tokens,
          visualLayer,
          maxCardWidth: availableBounds.maxCardWidth,
          maxCardHeight: availableBounds.maxCardHeight,
          isRootCause,
          impactedCount,
          isImpacted,
          hasL1Issue: l1IssueNodeIds.has(node.node_id),
          isFocused,
          isDimmed,
          onDrillToSala: handleDrillToSala,
        },
      };
    });

    return [...ringGroupNodes, ...switchNodes];
  }, [
    ringGroupNodes,
    layoutNodes,
    edgeDeviceCountsByNode,
    graphAnalysis,
    focusedNodeId,
    focusSet,
    telemetry.byNodeId,
    tokens,
    visualLayer,
    availableBounds,
    l1IssueNodeIds,
    handleDrillToSala,
  ]);

  const flowEdges: TopologyFlowEdge[] = useMemo(() => {
    const warnPct = options.trafficWarnPct ?? 70;
    const critPct = options.trafficCritPct ?? 85;
    const showPortLabels = options.showPortLabels !== false;
    const nodeById = new Map(layoutNodes.map((n) => [n.node_id, n]));

    return parsed.edges.map((edge) => {
      const isHighlighted = Boolean(focusSet?.edgeIds.has(edge.edge_id));
      const isDimmed = Boolean(focusSet && !isHighlighted);
      const { sourceHandle, targetHandle } = pickSmartHandles(
        nodeById.get(edge.source_id),
        nodeById.get(edge.target_id)
      );

      return {
        id: edge.edge_id,
        source: edge.source_id,
        target: edge.target_id,
        sourceHandle,
        targetHandle,
        type: 'topologyEdge',
        zIndex: isHighlighted ? 4 : 1,
        data: {
          topologyEdge: edge,
          telemetry: telemetry.byEdgeId[edge.edge_id],
          tokens,
          visualLayer,
          lineStyle,
          showPortLabels,
          routingSlot: orthogonalSlots[edge.edge_id],
          trafficWarnPct: warnPct,
          trafficCritPct: critPct,
          isDimmed,
          isHighlighted,
        },
      };
    });
  }, [
    layoutNodes,
    parsed.edges,
    orthogonalSlots,
    telemetry.byEdgeId,
    tokens,
    visualLayer,
    lineStyle,
    options.showPortLabels,
    options.trafficWarnPct,
    options.trafficCritPct,
    focusSet,
  ]);

  // Resumo dinâmico de anéis e estatísticas do Header Strip
  const { rings, stats } = useMemo(() => {
    const ringMap = new Map<string, RingSummary>();
    let switchesOk = 0;
    let pendingReview = 0;

    for (const node of parsed.nodes) {
      const swTel = telemetry.byNodeId[node.node_id];
      if (swTel?.status === 'up') {
        switchesOk += 1;
      }
      if (node.review_status === 'pending') {
        pendingReview += 1;
      }
      const rid = node.ring_id || 'GERAL';
      const existing = ringMap.get(rid) ?? {
        ringId: rid,
        nodeCount: 0,
        hasDownNode: false,
        isOpenRing: graphAnalysis.openRingIds.has(rid),
      };
      existing.nodeCount += 1;
      if (swTel?.status === 'down') {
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
    const ringsOpen = ringList.filter((r) => r.isOpenRing).length;

    const headerStats: HeaderStats = {
      switchesOk,
      switchesTotal: parsed.nodes.length,
      ringsOpen,
      ringsTotal: ringList.length,
      edgeDevicesOk,
      edgeDevicesTotal: parsed.edgeDevices.length,
      l1Errors,
      pendingReview,
    };

    return { rings: ringList, stats: headerStats };
  }, [parsed.nodes, parsed.edges, parsed.edgeDevices, telemetry, graphAnalysis.openRingIds]);

  const focusNodesByIds = useCallback(
    (ids: string[]) => {
      if (!rfInstance || ids.length === 0) {
        return;
      }
      const targetNodes = ids.map((id) => ({ id }));
      rfInstance.fitView({ nodes: targetNodes, padding: 0.22, duration: 450 });
    },
    [rfInstance]
  );

  const handleSelectRing = useCallback(
    (ringId: string | null) => {
      setActiveRing(ringId);
      setFocusedNodeId(null);
      if (!rfInstance) {
        return;
      }
      if (!ringId) {
        rfInstance.fitView({ padding: 0.05, duration: 450 });
        return;
      }
      const ids = parsed.nodes.filter((n) => n.ring_id === ringId).map((n) => n.node_id);
      focusNodesByIds(ids);
    },
    [rfInstance, parsed.nodes, focusNodesByIds]
  );

  const handleFocusAlerts = useCallback(() => {
    const alertIds = parsed.nodes
      .filter((n) => {
        const st = telemetry.byNodeId[n.node_id]?.status;
        return st === 'down' || st === 'warning' || l1IssueNodeIds.has(n.node_id);
      })
      .map((n) => n.node_id);

    if (alertIds.length > 0) {
      focusNodesByIds(alertIds);
    } else if (rfInstance) {
      rfInstance.fitView({ padding: 0.12, duration: 450 });
    }
  }, [parsed.nodes, telemetry.byNodeId, l1IssueNodeIds, focusNodesByIds, rfInstance]);

  const handleSearchChange = useCallback(
    (query: string) => {
      setSearchQuery(query);
      const q = query.trim().toLowerCase();
      if (!q || q.length < 2) {
        return;
      }
      const matchedNode = parsed.nodes.find(
        (n) =>
          n.hostname.toLowerCase().includes(q) ||
          n.label.toLowerCase().includes(q) ||
          n.ip.toLowerCase().includes(q)
      );
      if (matchedNode) {
        setFocusedNodeId(matchedNode.node_id);
        focusNodesByIds([matchedNode.node_id]);
        return;
      }
      const matchedDev = parsed.edgeDevices.find(
        (d) => d.name.toLowerCase().includes(q) || d.ip.toLowerCase().includes(q)
      );
      if (matchedDev) {
        setFocusedNodeId(matchedDev.parent_node_id);
        focusNodesByIds([matchedDev.parent_node_id]);
      }
    },
    [parsed.nodes, parsed.edgeDevices, focusNodesByIds]
  );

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
    flex: 1;
    min-height: 0;
    position: relative;

    /* Hierarquia rígida: linhas SVG sempre atrás de switches e badges */
    .react-flow__edges {
      z-index: 1 !important;
    }

    .react-flow__edgelabel-renderer {
      z-index: 15 !important;
    }

    .react-flow__nodes {
      z-index: 20 !important;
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
    z-index: 12;
    display: flex;
    align-items: center;
    gap: 12px;
    flex-wrap: wrap;
    padding: 6px 12px;
    border-radius: 8px;
    background: ${tokens.surfaceBg};
    border: 1px solid ${tokens.surfaceBorderStrong};
    box-shadow: ${tokens.shadow};
    font-size: 11px;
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

  return (
    <div ref={containerRef} className={rootClass}>
      <HeaderStrip
        tokens={tokens}
        themeMode={themeMode}
        visualLayer={visualLayer}
        lineStyle={lineStyle}
        salaName={effectiveSala}
        breadcrumb={breadcrumb}
        stats={stats}
        rings={rings}
        activeRing={activeRing}
        focusedNodeLabel={focusedNodeLabel}
        searchQuery={searchQuery}
        isFullscreen={isFullscreen}
        onSelectLayer={setVisualLayer}
        onSelectLineStyle={setLineStyle}
        onSelectRing={handleSelectRing}
        onClearFocus={() => setFocusedNodeId(null)}
        onFocusAlerts={handleFocusAlerts}
        onSearchChange={handleSearchChange}
        onToggleTheme={handleToggleTheme}
        onToggleFullscreen={handleToggleFullscreen}
        onBreadcrumbClick={handleDrillToSala}
      />

      <div className={canvasWrapClass}>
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
              inst.fitView({ padding: 0.05 });
            }}
            onNodeClick={(_, node) => {
              if (node.type === 'switchNode') {
                setFocusedNodeId((prev) => (prev === node.id ? null : node.id));
              }
            }}
            onPaneClick={() => setFocusedNodeId(null)}
            minZoom={0.2}
            maxZoom={2.2}
            fitView
            proOptions={{ hideAttribution: true }}
          >
            {options.showGrid && (
              <Background variant={BackgroundVariant.Dots} gap={22} size={1.2} color={tokens.gridDot} />
            )}
            <Controls showInteractive={false} />
            {options.showMinimap && (
              <MiniMap
                pannable
                zoomable
                style={{
                  backgroundColor: tokens.minimapBg,
                  border: `1px solid ${tokens.surfaceBorderStrong}`,
                  borderRadius: 8,
                }}
                maskColor={tokens.minimapMask}
                nodeColor={(n) => {
                  if (n.type === 'ringGroup') {
                    return 'transparent';
                  }
                  const st = (n.data as SwitchFlowNode['data'])?.telemetry?.status;
                  if (st === 'down') {
                    return tokens.critical;
                  }
                  if (st === 'warning') {
                    return tokens.warning;
                  }
                  if (st === 'up') {
                    return tokens.ok;
                  }
                  return tokens.nodata;
                }}
              />
            )}
          </ReactFlow>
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
          </div>
        )}

        {visualLayer === 'l1' && (
          <div className={legendClass}>
            <strong style={{ color: tokens.textPrimary }}>Saúde Física (L1):</strong>
            <span style={{ color: tokens.warning }}>● Erros CRC / Descartes &gt; 0</span>
            <span style={{ color: tokens.critical }}>● Half-Duplex / 10 Mbps</span>
            <span style={{ opacity: 0.6 }}>● Portas saudáveis atenuadas</span>
          </div>
        )}
      </div>
    </div>
  );
};

export const TopologyPanel: React.FC<PanelProps<TopologyPanelOptions>> = (props) => {
  return (
    <ReactFlowProvider>
      <TopologyCanvasInner {...props} />
    </ReactFlowProvider>
  );
};

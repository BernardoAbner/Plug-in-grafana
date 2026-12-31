import {
  EdgeDevice,
  EdgeDeviceTelemetry,
  EdgeTelemetry,
  SwitchTelemetry,
  TopologyEdge,
  TopologyNode,
} from '../types';
import { TelemetryIndex } from './zabbixMatcher';

export type SimulationPreset = 'off' | 'normal' | 'incident_demo';

/**
 * Gera telemetria simulada determinística e realista sobre QUALQUER topologia carregada
 * (zero hardcode de hostnames — escolhe dinamicamente a partir dos nós/anéis presentes):
 *  - 'normal'        : todos os switches UP com CPU/Temp/RTT/RX/TX saudáveis.
 *  - 'incident_demo' : 1 switch DOWN (Causa Raiz), 2 incidentes (1 switch Warning CPU/perda +
 *                      1 enlace rompido abrindo um anel + erros L1/Half-Duplex), demais UP.
 */
export function buildSimulatedTelemetry(
  preset: SimulationPreset,
  nodes: TopologyNode[],
  edges: TopologyEdge[],
  edgeDevices: EdgeDevice[]
): TelemetryIndex | null {
  if (preset === 'off' || nodes.length === 0) {
    return null;
  }

  const byNodeId: Record<string, SwitchTelemetry> = {};
  const byEdgeId: Record<string, EdgeTelemetry> = {};
  const byDeviceId: Record<string, EdgeDeviceTelemetry> = {};

  // Escolhe dinamicamente (sem hardcode) os alvos do cenário de 1 DOWN + 2 Incidentes
  const accessNodes = nodes.filter((n) => n.role === 'access');
  const distNodes = nodes.filter((n) => n.role === 'distribution');

  // 1) Switch DOWN: escolhe um switch de acesso do segundo anel (ou 3º nó de acesso disponível)
  const downNodeId =
    preset === 'incident_demo'
      ? (accessNodes[Math.min(4, accessNodes.length - 1)] ?? distNodes[0] ?? nodes[0])?.node_id
      : undefined;

  // 2) Incidente #1 (Warning no switch: CPU 91% + Perda ICMP 25% + erros CRC)
  const warnNode1Id =
    preset === 'incident_demo'
      ? (accessNodes.find((n) => n.node_id !== downNodeId && n.ring_id !== nodes.find((x) => x.node_id === downNodeId)?.ring_id) ??
          accessNodes[0] ??
          nodes[0])?.node_id
      : undefined;

  // 3) Incidente #2 (Warning / L1 / Anel Aberto em outro anel distinto)
  const usedRings = new Set(
    [downNodeId, warnNode1Id]
      .map((id) => nodes.find((n) => n.node_id === id)?.ring_id)
      .filter(Boolean)
  );
  const warnNode2Id =
    preset === 'incident_demo'
      ? (accessNodes.find((n) => n.node_id !== downNodeId && n.node_id !== warnNode1Id && !usedRings.has(n.ring_id)) ??
          accessNodes[accessNodes.length - 1])?.node_id
      : undefined;

  const warnNode2Ring = warnNode2Id ? nodes.find((n) => n.node_id === warnNode2Id)?.ring_id : undefined;

  nodes.forEach((node, idx) => {
    const isDown = node.node_id === downNodeId;
    const isWarn1 = node.node_id === warnNode1Id;
    const isWarn2 = node.node_id === warnNode2Id;

    if (isDown) {
      byNodeId[node.node_id] = {
        matchedBy: 'hostname',
        status: 'down',
        icmpPing: 0,
        icmpLoss: 100,
        icmpSec: 0,
        snmpAvailable: 0,
        uptimeSec: 0,
        cpuUtil: 0,
        memUtil: 0,
        temperature: 0,
        ports: {},
      };
      return;
    }

    if (isWarn1) {
      byNodeId[node.node_id] = {
        matchedBy: 'hostname',
        status: 'warning',
        icmpPing: 1,
        icmpLoss: 28,
        icmpSec: 0.042,
        snmpAvailable: 1,
        uptimeSec: 86400 * 14 + 3600,
        cpuUtil: 91.4,
        memUtil: 78.2,
        temperature: 64.5,
        ports: {},
      };
      return;
    }

    if (isWarn2) {
      byNodeId[node.node_id] = {
        matchedBy: 'hostname',
        status: 'warning',
        acknowledged: true,
        icmpPing: 1,
        icmpLoss: 12,
        icmpSec: 0.019,
        snmpAvailable: 1,
        uptimeSec: 86400 * 9 + 1200,
        cpuUtil: 68.0,
        memUtil: 62.5,
        temperature: 54.0,
        ports: {},
      };
      return;
    }

    // Operação saudável determinística
    const seed = (idx * 17 + 13) % 100;
    byNodeId[node.node_id] = {
      matchedBy: 'hostname',
      status: 'up',
      icmpPing: 1,
      icmpLoss: 0,
      icmpSec: +(0.0014 + (seed % 9) * 0.0004).toFixed(4),
      snmpAvailable: 1,
      uptimeSec: 86400 * (30 + (seed % 45)),
      cpuUtil: +(16 + (seed % 24)).toFixed(1),
      memUtil: +(34 + (seed % 20)).toFixed(1),
      temperature: +(34 + (seed % 11)).toFixed(1),
      rfRssi: node.role === 'radio' ? -57 - (idx % 5) : undefined,
      rfSnr: node.role === 'radio' ? 25 + (idx % 4) : undefined,
      ports: {},
    };
  });

  // Escolhe 1 enlace ativo do anel do warnNode2 para abrir o anel (SPOF silencioso)
  const openRingEdgeId =
    preset === 'incident_demo' && warnNode2Ring
      ? edges.find((e) => e.ring_id === warnNode2Ring && !e.is_blocked && e.source_id !== downNodeId && e.target_id !== downNodeId)
          ?.edge_id
      : undefined;

  edges.forEach((edge, idx) => {
    const srcTel = byNodeId[edge.source_id];
    const dstTel = byNodeId[edge.target_id];
    const nominalBps = (edge.speed_mbps > 0 ? edge.speed_mbps : 1000) * 1_000_000;

    if (edge.is_blocked) {
      byEdgeId[edge.edge_id] = {
        status: 'blocked',
        rxBps: 0,
        txBps: 0,
        utilizationPct: 0,
        hasL1Error: false,
        isHalfDuplex: false,
        totalErrors: 0,
      };
      return;
    }

    const touchesDown = srcTel?.status === 'down' || dstTel?.status === 'down';
    const isBrokenRingLink = edge.edge_id === openRingEdgeId;

    if (touchesDown || isBrokenRingLink) {
      byEdgeId[edge.edge_id] = {
        status: 'down',
        rxBps: 0,
        txBps: 0,
        utilizationPct: 0,
        hasL1Error: isBrokenRingLink,
        isHalfDuplex: false,
        totalErrors: isBrokenRingLink ? 64 : 0,
      };
      return;
    }

    const touchesWarn1 = edge.source_id === warnNode1Id || edge.target_id === warnNode1Id;
    const touchesWarn2 = edge.source_id === warnNode2Id || edge.target_id === warnNode2Id;

    if (touchesWarn1) {
      const rxBps = Math.round(nominalBps * 0.78);
      const txBps = Math.round(nominalBps * 0.64);
      byEdgeId[edge.edge_id] = {
        status: 'warning',
        rxBps,
        txBps,
        utilizationPct: 78,
        hasL1Error: true,
        isHalfDuplex: false,
        totalErrors: 42,
      };
      return;
    }

    if (touchesWarn2) {
      const rxBps = Math.round(nominalBps * 0.48);
      const txBps = Math.round(nominalBps * 0.35);
      byEdgeId[edge.edge_id] = {
        status: 'warning',
        rxBps,
        txBps,
        utilizationPct: 48,
        hasL1Error: true,
        isHalfDuplex: true,
        totalErrors: 19,
      };
      return;
    }

    const ratio = 0.14 + ((idx * 11) % 28) / 100;
    const rxBps = Math.round(nominalBps * ratio);
    const txBps = Math.round(nominalBps * ratio * 0.74);
    byEdgeId[edge.edge_id] = {
      status: 'up',
      rxBps,
      txBps,
      utilizationPct: Math.round(ratio * 100),
      hasL1Error: false,
      isHalfDuplex: false,
      totalErrors: 0,
      rfRssi: edge.is_rf ? srcTel?.rfRssi ?? dstTel?.rfRssi ?? -58 : undefined,
      rfSnr: edge.is_rf ? srcTel?.rfSnr ?? dstTel?.rfSnr ?? 26 : undefined,
    };
  });

  // Dispositivos de borda
  edgeDevices.forEach((dev, idx) => {
    const parentTel = byNodeId[dev.parent_node_id];
    const seed = (idx * 23 + 7) % 100;
    const is10m = dev.speed_mbps > 0 && dev.speed_mbps <= 10;
    const basePortRx = is10m ? 48_000 + (seed % 25) * 1_200 : 1_450_000 + (seed % 40) * 85_000;
    const basePortTx = is10m ? 32_000 + (seed % 20) * 950 : 620_000 + (seed % 30) * 45_000;

    if (parentTel?.status === 'down') {
      byDeviceId[dev.device_id] = {
        status: 'down',
        cableMovedSuspected: false,
        icmpPing: is10m ? undefined : 0,
        icmpLoss: is10m ? undefined : 100,
        icmpSec: 0,
        portOperStatus: 2,
        portRxBps: 0,
        portTxBps: 0,
        portErrors: 0,
      };
    } else if (preset === 'incident_demo' && dev.parent_node_id === warnNode1Id && idx % 3 === 0) {
      byDeviceId[dev.device_id] = {
        status: 'down',
        cableMovedSuspected: false,
        icmpPing: 0,
        icmpLoss: 100,
        icmpSec: 0,
        portOperStatus: 2,
        portRxBps: 0,
        portTxBps: 0,
        portErrors: 3,
      };
    } else {
      const moved = preset === 'incident_demo' && dev.parent_node_id === warnNode2Id && idx % 5 === 0;
      byDeviceId[dev.device_id] = {
        status: 'up',
        cableMovedSuspected: moved,
        inMaintenance: Boolean(dev.in_maintenance),
        acknowledged: Boolean(dev.acknowledged),
        icmpPing: is10m ? undefined : 1,
        icmpLoss: is10m ? undefined : 0,
        icmpSec: is10m ? undefined : +(0.0018 + (seed % 8) * 0.0005).toFixed(4),
        uptimeSec: 86400 * (12 + (seed % 40)),
        portOperStatus: moved ? 2 : 1,
        portRxBps: moved ? 0 : basePortRx,
        portTxBps: moved ? 0 : basePortTx,
        portErrors: 0,
      };
    }
  });

  return { byNodeId, byEdgeId, byDeviceId, lastUpdatedMs: Date.now() };
}

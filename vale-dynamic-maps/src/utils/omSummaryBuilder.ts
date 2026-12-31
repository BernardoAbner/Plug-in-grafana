import {
  EdgeDevice,
  EdgeDeviceTelemetry,
  EdgeTelemetry,
  SwitchTelemetry,
  TopologyEdge,
  TopologyNode,
} from '../types';
import { formatEdgeBps } from './edgeLabelLayout';
import { GraphAnalysisResult } from './graphIntelligence';
import { classifyEdgeDeviceDuplex } from './searchMatcher';

function formatUptimeShort(sec: number | undefined): string {
  if (sec === undefined || !Number.isFinite(sec) || sec <= 0) {
    return 'N/D';
  }
  const days = Math.floor(sec / 86400);
  const hours = Math.floor((sec % 86400) / 3600);
  const mins = Math.floor((sec % 3600) / 60);
  return days > 0 ? `${days}d ${hours}h ${mins}m` : `${hours}h ${mins}m`;
}

function formatStatusPt(status: string | undefined): string {
  switch (status) {
    case 'up':
      return 'OPERACIONAL (UP)';
    case 'down':
      return 'FORA (DOWN)';
    case 'warning':
      return 'ALERTA / DEGRADAÇÃO';
    case 'blocked':
      return 'STANDBY (REP ALT)';
    default:
      return 'SEM DADOS (N/D)';
  }
}

/**
 * Gera o texto técnico padronizado para o botão `Copiar Resumo OM` (Ordem de Manutenção / Passagem de Turno),
 * 100% plug-and-play e livre de emojis.
 */
export function buildOmDiagnosticSummary(params: {
  salaId: string;
  node: TopologyNode;
  allNodes: TopologyNode[];
  edges: TopologyEdge[];
  edgeDevices: EdgeDevice[];
  byNodeId: Record<string, SwitchTelemetry>;
  byEdgeId: Record<string, EdgeTelemetry>;
  byDeviceId: Record<string, EdgeDeviceTelemetry>;
  graphAnalysis: GraphAnalysisResult;
  nowMs?: number;
}): string {
  const {
    salaId,
    node,
    allNodes,
    edges,
    edgeDevices,
    byNodeId,
    byEdgeId,
    byDeviceId,
    graphAnalysis,
    nowMs = Date.now(),
  } = params;

  const nodeMap = new Map(allNodes.map((n) => [n.node_id, n]));
  const tel = byNodeId[node.node_id];
  const status = tel?.status ?? 'nodata';
  const inMaint = Boolean(tel?.inMaintenance || node.in_maintenance);
  const isAck = Boolean(tel?.acknowledged || node.acknowledged);
  const isProbableCause = graphAnalysis.probableCauseMap[node.node_id] !== undefined;
  const impactedCount = graphAnalysis.probableCauseMap[node.node_id] ?? 0;
  const impactedById = graphAnalysis.impactedByMap[node.node_id];
  const impactedByNode = impactedById ? nodeMap.get(impactedById) : undefined;
  const openRingRisk = node.ring_id ? graphAnalysis.openRingRisks[node.ring_id] : undefined;
  const repAltPorts = graphAnalysis.repAltPortsByNode[node.node_id] ?? [];

  const dt = new Date(nowMs);
  const pad = (n: number) => String(n).padStart(2, '0');
  const stamp = `${pad(dt.getDate())}/${pad(dt.getMonth() + 1)}/${dt.getFullYear()} ${pad(
    dt.getHours()
  )}:${pad(dt.getMinutes())}:${pad(dt.getSeconds())}`;

  const lines: string[] = [
    `[RESUMO DIAGNOSTICO OT - ${salaId.toUpperCase()}]`,
    `Data/Hora: ${stamp}`,
    `Equipamento: ${node.label || node.hostname} (${node.hostname})`,
    `IP: ${node.ip || 'N/D'} | Papel: ${node.role.toUpperCase()} | Grupo/Anel: ${node.ring_id || 'N/D'}`,
    `Modelo: ${node.vendor_model || 'Switch Industrial'}`,
    `Estado Atual: ${inMaint ? 'EM MANUTENCAO PROGRAMADA (OM) - ' : ''}${formatStatusPt(status)}${
      isProbableCause ? ' [CAUSA PROVAVEL / RAIZ]' : ''
    }${isAck ? ' [RECONHECIDO / ACK]' : ''}`,
  ];

  // Diagnóstico topológico
  if (isProbableCause) {
    lines.push(
      `Diagnostico de Grafo: Causa provavel afetando ${impactedCount + 1} switch(es) na topologia.`
    );
  } else if (impactedByNode) {
    lines.push(
      `Diagnostico de Grafo: Equipamento impactado a jusante (verificar ${
        impactedByNode.label || impactedByNode.hostname
      } - ${impactedByNode.ip}).`
    );
  }
  if (openRingRisk) {
    lines.push(
      `Alerta de Redundancia: ${openRingRisk.ringId} ABERTO (2a falha em ${openRingRisk.criticalNextEdgeLabel} isolara ate ${openRingRisk.maxIsolatedSwitches} switch(es) e ${openRingRisk.maxIsolatedEdgeDevices} ativo(s) de borda).`
    );
  }
  if (repAltPorts.length > 0) {
    lines.push(`Portas REP ALT (Standby): ${repAltPorts.join(', ')}`);
  }

  // Telemetria do host
  const cpuStr = tel?.cpuUtil !== undefined ? `${tel.cpuUtil.toFixed(0)}%` : 'N/D';
  const memStr = tel?.memUtil !== undefined ? `${tel.memUtil.toFixed(0)}%` : 'N/D';
  const tempStr = tel?.temperature !== undefined ? `${tel.temperature.toFixed(0)} C` : 'N/D';
  const rttStr = tel?.icmpSec !== undefined ? `${(tel.icmpSec * 1000).toFixed(1)} ms` : 'N/D';
  const lossStr = tel?.icmpLoss !== undefined ? `${tel.icmpLoss.toFixed(0)}%` : 'N/D';
  const upStr = formatUptimeShort(tel?.uptimeSec);

  lines.push(
    `Saude Host: CPU ${cpuStr} | Mem ${memStr} | Temp ${tempStr} | RTT ${rttStr} | Perda ${lossStr} | Uptime ${upStr}`
  );
  if (tel?.rfRssi !== undefined || tel?.rfSnr !== undefined) {
    lines.push(
      `Sinal RF: RSSI ${tel?.rfRssi !== undefined ? `${tel.rfRssi} dBm` : 'N/D'} | SNR ${
        tel?.rfSnr !== undefined ? `${tel.rfSnr} dB` : 'N/D'
      }`
    );
  }

  // Enlaces conectados
  const myEdges = edges.filter((e) => e.source_id === node.node_id || e.target_id === node.node_id);
  if (myEdges.length > 0) {
    lines.push(`Enlaces (${myEdges.length}):`);
    for (const e of myEdges) {
      const isSrc = e.source_id === node.node_id;
      const localPort = (isSrc ? e.source_port : e.target_port) || '?';
      const peerId = isSrc ? e.target_id : e.source_id;
      const peerPort = (isSrc ? e.target_port : e.source_port) || '?';
      const peerLabel = nodeMap.get(peerId)?.label || peerId;
      const eTel = byEdgeId[e.edge_id];
      const eStatus = eTel?.status ?? (e.is_blocked ? 'blocked' : 'nodata');
      const trafficInfo =
        eTel?.rxBps !== undefined || eTel?.txBps !== undefined
          ? ` | RX ${formatEdgeBps(eTel?.rxBps)} / TX ${formatEdgeBps(eTel?.txBps)}${
              eTel?.trafficFromPeerFallback ? ' (via ponta remota)' : ''
            }`
          : '';
      const l1Info =
        eTel && (eTel.totalErrors > 0 || eTel.isHalfDuplex)
          ? ` | L1: ${eTel.totalErrors} erros${eTel.isHalfDuplex ? ', Half-Duplex' : ''}`
          : '';
      lines.push(
        `  - ${localPort} <-> ${peerLabel} (${peerPort}): ${formatStatusPt(eStatus)}${trafficInfo}${l1Info}`
      );
    }
  }

  // Dispositivos de borda
  const myDevices = edgeDevices.filter((d) => d.parent_node_id === node.node_id);
  if (myDevices.length > 0) {
    const downDevs = myDevices.filter((d) => byDeviceId[d.device_id]?.status === 'down');
    const mismatchDevs = myDevices.filter(
      (d) => classifyEdgeDeviceDuplex(d.speed_mbps, d.duplex) === 'duplex_mismatch'
    );
    const movedDevs = myDevices.filter((d) => byDeviceId[d.device_id]?.cableMovedSuspected);

    lines.push(
      `Dispositivos de Borda: ${myDevices.length} total | ${downDevs.length} fora | ${mismatchDevs.length} em 100M Half (Mismatch) | ${movedDevs.length} cabo movido suspeito`
    );

    const problemDevs = myDevices.filter(
      (d) =>
        byDeviceId[d.device_id]?.status === 'down' ||
        byDeviceId[d.device_id]?.cableMovedSuspected ||
        classifyEdgeDeviceDuplex(d.speed_mbps, d.duplex) === 'duplex_mismatch'
    );
    for (const d of problemDevs.slice(0, 10)) {
      const dTel = byDeviceId[d.device_id];
      const flags: string[] = [];
      if (dTel?.status === 'down') {
        flags.push('FORA');
      }
      if (classifyEdgeDeviceDuplex(d.speed_mbps, d.duplex) === 'duplex_mismatch') {
        flags.push('100M Half Mismatch');
      }
      if (dTel?.cableMovedSuspected) {
        flags.push('Cabo movido?');
      }
      lines.push(
        `  - [${d.switch_port || '?'}] ${d.name} (${d.ip || 'sem IP'}, ${d.device_type || 'Borda'}): ${flags.join(', ')}`
      );
    }
  }

  return lines.join('\n');
}

/**
 * Gera o texto técnico padronizado de `Copiar Resumo OM` para um Dispositivo de Borda individual.
 */
export function buildEdgeDeviceOmSummary(params: {
  salaId: string;
  device: EdgeDevice;
  parentNode?: TopologyNode;
  deviceTelemetry?: EdgeDeviceTelemetry;
  parentTelemetry?: SwitchTelemetry;
  nowMs?: number;
}): string {
  const {
    salaId,
    device,
    parentNode,
    deviceTelemetry: dTel,
    parentTelemetry: pTel,
    nowMs = Date.now(),
  } = params;

  const dt = new Date(nowMs);
  const pad = (n: number) => String(n).padStart(2, '0');
  const stamp = `${pad(dt.getDate())}/${pad(dt.getMonth() + 1)}/${dt.getFullYear()} ${pad(
    dt.getHours()
  )}:${pad(dt.getMinutes())}:${pad(dt.getSeconds())}`;

  const status = dTel?.status ?? 'nodata';
  const inMaint = Boolean(dTel?.inMaintenance || device.in_maintenance);
  const isAck = Boolean(dTel?.acknowledged || device.acknowledged);
  const dupClass = classifyEdgeDeviceDuplex(device.speed_mbps, device.duplex);

  const lines: string[] = [
    `[RESUMO DIAGNOSTICO BORDA OT - ${salaId.toUpperCase()}]`,
    `Data/Hora: ${stamp}`,
    `Ativo de Borda: ${device.name}${device.zabbix_host ? ` (Host Zabbix: ${device.zabbix_host})` : ''}`,
    `IP: ${device.ip || 'N/D'} | Tipo: ${device.device_type || 'ot_borda'} | Dependencia: ${device.dep_nivel || 'porta'}`,
    `Switch Pai: ${parentNode ? `${parentNode.label || parentNode.hostname} (${parentNode.ip || 'N/D'})` : device.parent_node_id} | Porta Fisica: ${device.switch_port || 'N/D'} | Estado Switch Pai: ${formatStatusPt(pTel?.status)}`,
    `Estado do Ativo: ${inMaint ? 'EM MANUTENCAO (OM) - ' : ''}${formatStatusPt(status)}${isAck ? ' [RECONHECIDO / ACK]' : ''}`,
    `Negociacao Fisica: ${device.speed_mbps || '?'} Mbps / ${device.duplex || 'N/D'}${
      dupClass === 'duplex_mismatch'
        ? ' [ALERTA: 100M HALF-DUPLEX MISMATCH IEEE 802.3u]'
        : dupClass === 'legacy_10m_half' || dupClass === 'legacy_10m_full'
        ? ' [Hardware legado 10Base-T normal]'
        : ''
    }`,
  ];

  if (dTel?.cableMovedSuspected) {
    lines.push(
      `Diagnostico L2/L3: SUSPEITA DE CABO MOVIDO OU VLAN INCORRETA (Ativo responde ICMP, mas porta ${device.switch_port} consta DOWN no switch).`
    );
  }

  const rttStr = dTel?.icmpSec !== undefined ? `${(dTel.icmpSec * 1000).toFixed(1)} ms` : 'N/D';
  const lossStr = dTel?.icmpLoss !== undefined ? `${dTel.icmpLoss.toFixed(0)}%` : 'N/D';
  const upStr = formatUptimeShort(dTel?.uptimeSec);
  lines.push(`Telemetria IP: RTT ${rttStr} | Perda ICMP ${lossStr} | Uptime ${upStr}`);

  if (dTel?.portRxBps !== undefined || dTel?.portTxBps !== undefined || dTel?.portErrors !== undefined) {
    lines.push(
      `Porta no Switch (${device.switch_port || '?'}): RX ${formatEdgeBps(dTel?.portRxBps)} | TX ${formatEdgeBps(
        dTel?.portTxBps
      )} | Erros CRC/Desc: ${dTel?.portErrors ?? 0}`
    );
  }

  if (dTel?.customMetrics && dTel.customMetrics.length > 0) {
    lines.push(
      `Metricas Especiais: ${dTel.customMetrics
        .map((m) => `${m.name}=${m.value}${m.unit ? ` ${m.unit}` : ''}`)
        .join(' | ')}`
    );
  }

  return lines.join('\n');
}

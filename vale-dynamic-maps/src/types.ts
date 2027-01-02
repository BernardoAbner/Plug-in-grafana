export type ThemeMode = 'dark' | 'light';

export type NodeRole = 'core' | 'distribution' | 'access' | 'radio' | string;
export type ReviewStatus = 'confirmed' | 'pending' | string;
export type VisualLayer = 'operation' | 'media' | 'traffic' | 'l1';
export type EdgeLineStyle = 'straight' | 'bezier' | 'smoothstep';
export type SimulationPreset = 'off' | 'normal' | 'incident_demo';

export type OperationalStatus = 'up' | 'down' | 'warning' | 'nodata';

export interface TopologyNode {
  node_id: string;
  hostname: string;
  label: string;
  ip: string;
  ring_id: string;
  role: NodeRole;
  x: number;
  y: number;
  coord_locked: boolean;
  review_status: ReviewStatus;
  vendor_model: string;
  is_ring_aggregator: boolean;
  drill_target_sala: string;
  in_maintenance?: boolean;
  acknowledged?: boolean;
}

export interface TopologyEdge {
  edge_id: string;
  source_id: string;
  target_id: string;
  source_port: string;
  target_port: string;
  ring_id: string;
  speed_mbps: number;
  media_type: string;
  is_rf: boolean;
  is_blocked: boolean;
  review_status: ReviewStatus;
}

export interface EdgeDevice {
  device_id: string;
  parent_node_id: string;
  switch_port: string;
  name: string;
  ip: string;
  device_type: string;
  zabbix_host: string;
  speed_mbps: number;
  duplex: string;
  dep_nivel: string;
  in_maintenance?: boolean;
  acknowledged?: boolean;
}

export interface TopologyMeta {
  sala_id?: string;
  generated_at?: string;
  anonymized?: boolean;
}

export interface ParsedTopology {
  meta: TopologyMeta;
  nodes: TopologyNode[];
  edges: TopologyEdge[];
  edgeDevices: EdgeDevice[];
}

export interface PortTelemetry {
  portNormalized: string;
  rxBps?: number;
  txBps?: number;
  operStatus?: number; // 1 = up, 2 = down
  speedBps?: number;
  duplex?: number; // 2 = halfDuplex, 3 = fullDuplex
  inErrors?: number;
  outErrors?: number;
  inDiscards?: number;
  isRepAlt?: boolean; // Detectado via [REP ALT] na description ({#IFALIAS}) ou contrato
}

export interface ZabbixProblemItem {
  eventId?: string;
  host: string;
  problem: string;
  /** Severidade Zabbix 0..5 (2=Warning, 3=Average, 4=High, 5=Disaster) */
  severity: number;
  acknowledged?: boolean;
  opdata?: string;
  timeMs?: number;
}

export interface SwitchTelemetry {
  matchedBy?: 'hostname' | 'ip';
  status: OperationalStatus;
  inMaintenance?: boolean;
  acknowledged?: boolean;
  icmpPing?: number;
  icmpLoss?: number;
  icmpSec?: number;
  snmpAvailable?: number;
  uptimeSec?: number;
  cpuUtil?: number;
  memUtil?: number;
  temperature?: number;
  rfRssi?: number;
  rfSnr?: number;
  ports: Record<string, PortTelemetry>;
  /** Triggers/Problems ativos retornados pelo datasource Zabbix (queryType=2) */
  activeProblems?: ZabbixProblemItem[];
}

export interface EdgeTelemetry {
  status: OperationalStatus | 'blocked';
  rxBps?: number;
  txBps?: number;
  /** True quando RX/TX foi recuperado via fallback bidirecional (invertendo TX/RX da ponta remota) */
  trafficFromPeerFallback?: boolean;
  utilizationPct?: number;
  hasL1Error: boolean;
  isHalfDuplex: boolean;
  totalErrors: number;
  rfRssi?: number;
  rfSnr?: number;
}

export interface EdgeDeviceCustomMetric {
  name: string;
  value: number;
  unit?: string;
}

export interface EdgeDeviceTelemetry {
  status: OperationalStatus;
  cableMovedSuspected: boolean;
  inMaintenance?: boolean;
  acknowledged?: boolean;
  icmpPing?: number;
  icmpLoss?: number;
  icmpSec?: number;
  uptimeSec?: number;
  portOperStatus?: number;
  portRxBps?: number;
  portTxBps?: number;
  portErrors?: number;
  customMetrics?: EdgeDeviceCustomMetric[];
  /** Triggers/Problems ativos retornados pelo datasource Zabbix (queryType=2) */
  activeProblems?: ZabbixProblemItem[];
}

export interface ColumnMappingOptions {
  // Nodes
  nodeIdCol: string;
  hostnameCol: string;
  labelCol: string;
  ipCol: string;
  ringIdCol: string;
  roleCol: string;
  xCol: string;
  yCol: string;
  coordLockedCol: string;
  reviewStatusCol: string;
  vendorModelCol: string;
  isRingAggregatorCol: string;
  drillTargetSalaCol: string;
  // Edges
  edgeIdCol: string;
  sourceIdCol: string;
  targetIdCol: string;
  sourcePortCol: string;
  targetPortCol: string;
  edgeRingIdCol: string;
  speedMbpsCol: string;
  mediaTypeCol: string;
  isRfCol: string;
  isBlockedCol: string;
  edgeReviewStatusCol: string;
  // Edge devices
  deviceIdCol: string;
  parentNodeIdCol: string;
  switchPortCol: string;
  deviceNameCol: string;
  deviceIpCol: string;
  deviceTypeCol: string;
  zabbixHostCol: string;
  deviceSpeedCol: string;
  duplexCol: string;
  depNivelCol: string;
}

export interface ZabbixPatternOptions {
  pingPattern: string;
  lossPattern: string;
  rttPattern: string;
  snmpPattern: string;
  uptimePattern: string;
  cpuPattern: string;
  memPattern: string;
  tempPattern: string;
  rxPattern: string;
  txPattern: string;
  ifStatusPattern: string;
  ifSpeedPattern: string;
  ifDuplexPattern: string;
  ifErrorsPattern: string;
  ifDiscardsPattern: string;
  rfRssiPattern: string;
  rfSnrPattern: string;
}

export interface TopologyPanelOptions {
  defaultTheme: ThemeMode;
  defaultVisualLayer: VisualLayer;
  salaVariableName: string;
  // Identificador fixo opcional quando cada topologia possui seu próprio dashboard (sem variável $sala)
  fixedTopologyId?: string;
  // Template opcional de URL para drill-through entre dashboards dedicados (ex.: "/d/vale-ot-${sala}")
  salaDrilldownUrl?: string;
  nodesQueryRefId: string;
  edgesQueryRefId: string;
  edgeDevicesQueryRefId: string;
  switchDrilldownUrl: string;
  trafficWarnPct: number;
  trafficCritPct: number;
  showMinimap: boolean;
  showGrid: boolean;
  showRingGroups: boolean;
  autoCenterHierarchy: boolean;
  edgeLineStyle: EdgeLineStyle;
  showPortLabels: boolean;
  simulationPreset: SimulationPreset;
  // Filtro opcional de Host Group no Zabbix para queries sob demanda de Borda (default "/.*/" para achar PLCs/GPS/Câmeras em outros grupos)
  edgeDeviceGroupFilter?: string;
  // JSON opcional definindo gráficos uPlot específicos por device_type (PLC, GPS, Camera, IED, etc.)
  edgeDeviceProfilesJson?: string;
  columns: ColumnMappingOptions;
  zabbixPatterns: ZabbixPatternOptions;
}

export const DEFAULT_COLUMN_MAPPING: ColumnMappingOptions = {
  nodeIdCol: 'node_id',
  hostnameCol: 'hostname',
  labelCol: 'label',
  ipCol: 'ip',
  ringIdCol: 'ring_id',
  roleCol: 'role',
  xCol: 'x',
  yCol: 'y',
  coordLockedCol: 'coord_locked',
  reviewStatusCol: 'review_status',
  vendorModelCol: 'vendor_model',
  isRingAggregatorCol: 'is_ring_aggregator',
  drillTargetSalaCol: 'drill_target_sala',
  edgeIdCol: 'edge_id',
  sourceIdCol: 'source_id',
  targetIdCol: 'target_id',
  sourcePortCol: 'source_port',
  targetPortCol: 'target_port',
  edgeRingIdCol: 'ring_id',
  speedMbpsCol: 'speed_mbps',
  mediaTypeCol: 'media_type',
  isRfCol: 'is_rf',
  isBlockedCol: 'is_blocked',
  edgeReviewStatusCol: 'review_status',
  deviceIdCol: 'device_id',
  parentNodeIdCol: 'parent_node_id',
  switchPortCol: 'switch_port',
  deviceNameCol: 'name',
  deviceIpCol: 'ip',
  deviceTypeCol: 'device_type',
  zabbixHostCol: 'zabbix_host',
  deviceSpeedCol: 'speed_mbps',
  duplexCol: 'duplex',
  depNivelCol: 'dep_nivel',
};

export const DEFAULT_ZABBIX_PATTERNS: ZabbixPatternOptions = {
  pingPattern: '(icmp\\s*ping|icmpping(?!loss|sec))',
  lossPattern: '(icmp\\s*loss|icmppingloss)',
  rttPattern: '(icmp\\s*response\\s*time|icmppingsec)',
  snmpPattern: '(snmp\\s*agent\\s*availability|zabbix\\[host,snmp,available\\])',
  uptimePattern: '(uptime\\s*\\(network\\)|sysUpTime|system\\.net\\.uptime)',
  cpuPattern: '(cpu\\s*utilization|cpmCPUTotal5minRev)',
  memPattern: '(memory\\s*utilization|ciscoMemoryPoolUsed)',
  tempPattern: '(temperature|sensor\\.temp\\.value)',
  rxPattern: '(bits\\s*received|net\\.if\\.in|ifHCInOctets)',
  txPattern: '(bits\\s*sent|net\\.if\\.out|ifHCOutOctets)',
  ifStatusPattern: '(operational\\s*status|net\\.if\\.status|ifOperStatus)',
  ifSpeedPattern: '(:\\s*speed$|net\\.if\\.speed|ifHighSpeed)',
  ifDuplexPattern: '(duplex\\s*status|net\\.if\\.duplex|dot3StatsDuplexStatus)',
  ifErrorsPattern: '(packets\\s*with\\s*errors|net\\.if\\.(in|out)\\.errors|if(In|Out)Errors)',
  ifDiscardsPattern: '(packets\\s*discarded|net\\.if\\.(in|out)\\.discards|if(In|Out)Discards)',
  rfRssiPattern: '(rf\\s*rssi|rf\\.signal\\.rssi|rssi)',
  rfSnrPattern: '(rf\\s*snr|rf\\.signal\\.snr|snr)',
};

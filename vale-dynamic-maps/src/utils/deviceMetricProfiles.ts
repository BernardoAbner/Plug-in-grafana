export interface DeviceChartMetricSpec {
  label: string;
  unit?: string;
  pattern: string;
  color?: string;
  scaleMsIfSmall?: boolean;
  stepped?: boolean;
}

export interface DeviceChartProfile {
  id: string;
  title: string;
  unit: string;
  minY?: number;
  maxY?: number;
  metrics: DeviceChartMetricSpec[];
}

export interface DeviceTypeMetricProfile {
  id: string;
  label: string;
  deviceTypes: string[];
  includeIcmpChart: boolean;
  includeParentPortTrafficChart: boolean;
  charts: DeviceChartProfile[];
}

export const DEFAULT_DEVICE_TYPE_PROFILES: DeviceTypeMetricProfile[] = [
  {
    id: 'plc',
    label: 'PLC / CLP',
    deviceTypes: ['plc', 'clp', 'controller', 'controlador', 'rtu'],
    includeIcmpChart: true,
    includeParentPortTrafficChart: true,
    charts: [
      {
        id: 'plc-cpu-scan',
        title: 'CPU & Ciclo de Scan (PLC)',
        unit: '% / ms',
        minY: 0,
        metrics: [
          {
            label: 'CPU %',
            unit: '%',
            pattern: '(cpu\\s*util|processor\\s*load|plc\\.cpu)',
            color: '#38BDF8',
          },
          {
            label: 'Scan (ms)',
            unit: 'ms',
            pattern: '(scan\\s*(time|cycle)|cycle\\s*time|plc\\.scan)',
            color: '#EAB839',
          },
        ],
      },
    ],
  },
  {
    id: 'gps',
    label: 'GPS / GNSS',
    deviceTypes: ['gps', 'gnss', 'antena_gps', 'gps_maquina'],
    includeIcmpChart: true,
    includeParentPortTrafficChart: true,
    charts: [
      {
        id: 'gps-gnss',
        title: 'Satélites & Precisão GNSS',
        unit: 'sat / HDOP',
        minY: 0,
        metrics: [
          {
            label: 'Satélites',
            unit: 'sat',
            pattern: '(satellit|sat\\s*count|gnss\\.sats|gps\\.sat)',
            color: '#00B59B',
          },
          {
            label: 'HDOP / Erro',
            unit: 'hdop',
            pattern: '(hdop|pdop|gnss\\.accuracy|gps\\.hdop)',
            color: '#F59E0B',
          },
        ],
      },
    ],
  },
  {
    id: 'camera',
    label: 'Câmera / CFTV',
    deviceTypes: ['camera', 'cam', 'cftv', 'cctv', 'ptz'],
    includeIcmpChart: true,
    includeParentPortTrafficChart: true,
    charts: [
      {
        id: 'camera-stream',
        title: 'Stream de Vídeo (FPS / Bitrate)',
        unit: 'fps',
        minY: 0,
        metrics: [
          {
            label: 'FPS',
            unit: 'fps',
            pattern: '(fps|frame\\s*rate|video\\.fps)',
            color: '#A855F7',
          },
        ],
      },
    ],
  },
  {
    id: 'ied',
    label: 'IED / Relé (Zona C)',
    deviceTypes: ['ied', 'rele', 'relé', 'relay', 'protecao', 'proteção', 'medidor'],
    includeIcmpChart: false,
    includeParentPortTrafficChart: true,
    charts: [],
  },
];

export const GENERIC_EDGE_DEVICE_PROFILE: DeviceTypeMetricProfile = {
  id: 'generic',
  label: 'Borda OT (Padrão)',
  deviceTypes: ['*'],
  includeIcmpChart: true,
  includeParentPortTrafficChart: true,
  charts: [],
};

/**
 * Faz parse tolerante do JSON de perfis configurados nas Opções do Painel.
 * Nunca lança exceção em runtime — se o JSON estiver inválido ou vazio, mantém os presets padrão.
 */
export function parseCustomDeviceProfiles(rawJson?: string): DeviceTypeMetricProfile[] {
  if (!rawJson || !rawJson.trim()) {
    return DEFAULT_DEVICE_TYPE_PROFILES;
  }
  try {
    const parsed = JSON.parse(rawJson);
    if (!Array.isArray(parsed)) {
      return DEFAULT_DEVICE_TYPE_PROFILES;
    }
    const valid: DeviceTypeMetricProfile[] = [];
    for (const entry of parsed) {
      if (!entry || typeof entry !== 'object') {
        continue;
      }
      const types = Array.isArray(entry.deviceTypes)
        ? entry.deviceTypes.map((t: unknown) => String(t).trim().toLowerCase()).filter(Boolean)
        : [];
      if (types.length === 0) {
        continue;
      }
      const charts: DeviceChartProfile[] = Array.isArray(entry.charts)
        ? entry.charts
            .filter((c: unknown) => c && typeof c === 'object')
            .map((c: any, idx: number) => ({
              id: String(c.id || `custom-chart-${idx}`),
              title: String(c.title || 'Métrica Customizada'),
              unit: String(c.unit || ''),
              minY: typeof c.minY === 'number' ? c.minY : undefined,
              maxY: typeof c.maxY === 'number' ? c.maxY : undefined,
              metrics: Array.isArray(c.metrics)
                ? c.metrics
                    .filter((m: unknown) => m && typeof m === 'object' && (m as any).pattern)
                    .map((m: any) => ({
                      label: String(m.label || 'Valor'),
                      unit: m.unit ? String(m.unit) : undefined,
                      pattern: String(m.pattern),
                      color: m.color ? String(m.color) : undefined,
                      scaleMsIfSmall: Boolean(m.scaleMsIfSmall),
                      stepped: Boolean(m.stepped),
                    }))
                : [],
            }))
            .filter((c: DeviceChartProfile) => c.metrics.length > 0)
        : [];

      valid.push({
        id: String(entry.id || `profile-${valid.length + 1}`),
        label: String(entry.label || types[0].toUpperCase()),
        deviceTypes: types,
        includeIcmpChart: entry.includeIcmpChart !== false,
        includeParentPortTrafficChart: entry.includeParentPortTrafficChart !== false,
        charts,
      });
    }
    return valid.length > 0 ? [...valid, ...DEFAULT_DEVICE_TYPE_PROFILES] : DEFAULT_DEVICE_TYPE_PROFILES;
  } catch {
    return DEFAULT_DEVICE_TYPE_PROFILES;
  }
}

/**
 * Resolve o perfil de gráficos `uPlot` correspondente ao `device_type` do ativo de borda
 * (match exato ou por substring case-insensitive; perfis customizados têm precedência).
 */
export function resolveDeviceTypeProfile(
  deviceType: string | undefined,
  customProfilesJson?: string
): DeviceTypeMetricProfile {
  const norm = (deviceType || '').trim().toLowerCase();
  if (!norm) {
    return GENERIC_EDGE_DEVICE_PROFILE;
  }
  const profiles = parseCustomDeviceProfiles(customProfilesJson);

  for (const p of profiles) {
    if (p.deviceTypes.some((t) => t === norm)) {
      return p;
    }
  }
  for (const p of profiles) {
    if (p.deviceTypes.some((t) => t !== '*' && (norm.includes(t) || t.includes(norm)))) {
      return p;
    }
  }
  return GENERIC_EDGE_DEVICE_PROFILE;
}

/**
 * Monta o `item.filter` regex seguro para a query sob demanda do Zabbix de um Dispositivo de Borda,
 * combinando ICMP + Porta do Switch Pai (RX/TX) + padrões de métricas do perfil daquele `device_type`.
 */
export function buildEdgeProfileZabbixItemFilter(profile: DeviceTypeMetricProfile): string {
  const parts: string[] = [
    'ICMP ping',
    'ICMP loss',
    'ICMP response time',
    'Bits received',
    'Bits sent',
    'Operational status',
  ];
  for (const chart of profile.charts) {
    for (const m of chart.metrics) {
      if (m.pattern) {
        parts.push(m.pattern);
      }
    }
  }
  return `/(${parts.join('|')})/i`;
}

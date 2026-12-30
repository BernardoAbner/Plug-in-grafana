import { ThemeMode } from '../types';

export interface TopologyThemeTokens {
  mode: ThemeMode;
  // Canvas e layout estrutural
  canvasBg: string;
  canvasGradient: string;
  gridDot: string;
  headerBg: string;
  headerShadow: string;
  subHeaderBg: string;
  surfaceBg: string;
  surfaceElevated: string;
  surfaceBorder: string;
  surfaceBorderStrong: string;
  // Tipografia
  textPrimary: string;
  textSecondary: string;
  textMuted: string;
  // Nós e anéis (saudáveis — alertas são exclusivos de borda/halo/ícone/texto)
  ringBg: string;
  ringBorder: string;
  ringTitle: string;
  ringTitleBg: string;
  nodeBorder: string;
  nodeShadow: string;
  nodeHostname: string;
  nodeIp: string;
  nodeIcon: string;
  nodeIconCore: string;
  nodeActionPillBg: string;
  nodeActionPillBorder: string;
  // Enlaces e badges (saudáveis)
  cableNeutral: string;
  edgeBadgeBg: string;
  edgeBadgeBorder: string;
  edgeBadgeText: string;
  edgeBadgeShadow: string;
  // Acento corporativo Vale e semântica de alarme
  valeAccent: string;
  valeAccentHover: string;
  ok: string;
  okAlt: string;
  warning: string;
  warningBorder: string;
  warningHalo: string;
  critical: string;
  criticalBorder: string;
  criticalHalo: string;
  nodata: string;
  blocked: string;
  blockedBorder: string;
  accent: string;
  // Controles, chips, minimapa e sombras
  chipBg: string;
  chipBorder: string;
  chipActiveBg: string;
  chipActiveBorder: string;
  pillBg: string;
  minimapBg: string;
  minimapMask: string;
  minimapNodeOk: string;
  minimapNodeStroke: string;
  shadow: string;
  popoverShadow: string;
}

export const TOPOLOGY_LAYER_Z = {
  ringGroup: -10,
  edge: 1,
  edgeHighlighted: 2,
  edgeLabel: 5,
  switchNode: 10,
  switchNodeFocused: 12,
  popover: 9999,
} as const;

export const DARK_TOKENS: TopologyThemeTokens = {
  mode: 'dark',
  canvasBg: '#0C141D',
  canvasGradient: 'linear-gradient(180deg, #0D1722 0%, #0C141D 60%, #0A1119 100%)',
  gridDot: 'rgba(255, 255, 255, 0.08)',
  headerBg: '#111B27',
  headerShadow: 'none',
  subHeaderBg: '#0E1722',
  surfaceBg: '#111B27',
  surfaceElevated: '#152232',
  surfaceBorder: '#243447',
  surfaceBorderStrong: '#2D3F52',
  textPrimary: '#F1F5F9',
  textSecondary: '#B8C7D9',
  textMuted: '#7E93AB',
  ringBg: 'transparent',
  ringBorder: '#334659',
  ringTitle: '#CBD5E1',
  ringTitleBg: '#0C141D',
  nodeBorder: '#2D3F52',
  nodeShadow: '0 6px 18px rgba(0, 0, 0, 0.42)',
  nodeHostname: '#F8FAFC',
  nodeIp: '#CBD5E1',
  nodeIcon: '#A3B8CC',
  nodeIconCore: '#DCE8F5',
  nodeActionPillBg: 'transparent',
  nodeActionPillBorder: '#2D3F52',
  cableNeutral: '#5E748A',
  edgeBadgeBg: '#0B131E',
  edgeBadgeBorder: '#476078',
  edgeBadgeText: '#F1F5F9',
  edgeBadgeShadow: '0 3px 8px rgba(0, 0, 0, 0.48)',
  valeAccent: '#00B59B',
  valeAccentHover: '#00CCAE',
  ok: '#00B59B',
  okAlt: '#10B981',
  warning: '#EAB839',
  warningBorder: '#EAB839',
  warningHalo: 'none',
  critical: '#F2495C',
  criticalBorder: '#F2495C',
  criticalHalo: 'none',
  nodata: '#8E96A5',
  blocked: '#60A5FA',
  blockedBorder: '#60A5FA',
  accent: '#00B59B',
  chipBg: 'rgba(255, 255, 255, 0.04)',
  chipBorder: '#26384B',
  chipActiveBg: 'color-mix(in srgb, #00B59B 16%, transparent)',
  chipActiveBorder: 'color-mix(in srgb, #00B59B 52%, transparent)',
  pillBg: '#0E1722',
  minimapBg: '#0E1722',
  minimapMask: 'rgba(12, 20, 29, 0.62)',
  minimapNodeOk: '#4B637D',
  minimapNodeStroke: '#7A96B4',
  shadow: '0 8px 24px rgba(0, 0, 0, 0.44)',
  popoverShadow: '0 18px 46px rgba(0, 0, 0, 0.62)',
};

/**
 * Modo Claro Moderno de Alto Contraste (Linear / Datadog / Figma):
 *  - Camada 1 (Canvas): #E5EBF2 com micro-grid #C2CDD9
 *  - Camada 2 (Anéis):  #DCE4EE com borda #94A3B8
 *  - Camada 3 (Nós):    #FFFFFF elevado com borda #94A3B8 e sombra em camadas
 */
export const LIGHT_TOKENS: TopologyThemeTokens = {
  mode: 'light',
  canvasBg: '#E5EBF2',
  canvasGradient: '#E5EBF2',
  gridDot: '#C2CDD9',
  headerBg: '#F8FAFC',
  headerShadow: '0 1px 3px rgba(15, 23, 42, 0.05)',
  subHeaderBg: '#F1F5F9',
  surfaceBg: '#F1F5F9',
  surfaceElevated: '#FFFFFF',
  surfaceBorder: '#CBD5E1',
  surfaceBorderStrong: '#94A3B8',
  textPrimary: '#0F172A',
  textSecondary: '#334155',
  textMuted: '#64748B',
  ringBg: 'rgba(203, 213, 225, 0.34)',
  ringBorder: '#94A3B8',
  ringTitle: '#0F172A',
  ringTitleBg: '#FFFFFF',
  nodeBorder: '#94A3B8',
  nodeShadow: '0 2px 6px rgba(15, 23, 42, 0.08), 0 1px 2px rgba(15, 23, 42, 0.05)',
  nodeHostname: '#0F172A',
  nodeIp: '#334155',
  nodeIcon: '#1E293B',
  nodeIconCore: '#0F172A',
  nodeActionPillBg: '#F1F5F9',
  nodeActionPillBorder: '#94A3B8',
  cableNeutral: '#475569',
  edgeBadgeBg: '#FFFFFF',
  edgeBadgeBorder: '#64748B',
  edgeBadgeText: '#0F172A',
  edgeBadgeShadow: '0 1px 3px rgba(15, 23, 42, 0.10)',
  valeAccent: '#007E7A',
  valeAccentHover: '#0D9488',
  ok: '#007E7A',
  okAlt: '#0D9488',
  warning: '#B45309',
  warningBorder: '#D97706',
  warningHalo: '0 0 0 3px rgba(217, 119, 6, 0.12)',
  critical: '#BE123C',
  criticalBorder: '#E11D48',
  criticalHalo: '0 0 0 3px rgba(225, 29, 72, 0.12)',
  nodata: '#64748B',
  blocked: '#1D4ED8',
  blockedBorder: '#2563EB',
  accent: '#007E7A',
  chipBg: '#E2E8F0',
  chipBorder: '#CBD5E1',
  chipActiveBg: 'color-mix(in srgb, #007E7A 12%, #FFFFFF)',
  chipActiveBorder: '#007E7A',
  pillBg: '#FFFFFF',
  minimapBg: '#FFFFFF',
  minimapMask: 'rgba(226, 232, 240, 0.62)',
  minimapNodeOk: '#475569',
  minimapNodeStroke: '#1E293B',
  shadow: '0 8px 24px rgba(15, 23, 42, 0.12)',
  popoverShadow: '0 8px 24px rgba(15, 23, 42, 0.12)',
};

export const MEDIA_PALETTE: Record<string, string> = {
  FO_Multimodo_1Gb: '#EA580C',
  FO_Multimodo_100Mb: '#FACC15',
  Cabo_UTP: '#00966C',
  FO_Monomodo_10Gb: '#0284C7',
  FO_Monomodo_1Gb: '#7C3AED',
  RF: '#0284C7',
};

const THEME_STORAGE_KEY = 'vale-topology-map-panel:theme';

export function loadStoredTheme(fallback: ThemeMode): ThemeMode {
  try {
    const saved = window.localStorage.getItem(THEME_STORAGE_KEY);
    if (saved === 'dark' || saved === 'light') {
      return saved;
    }
  } catch {
    // localStorage indisponível (sandbox/iframe)
  }
  return fallback;
}

export function saveStoredTheme(mode: ThemeMode): void {
  try {
    window.localStorage.setItem(THEME_STORAGE_KEY, mode);
  } catch {
    // ignora
  }
}

export function getThemeTokens(mode: ThemeMode): TopologyThemeTokens {
  return mode === 'light' ? LIGHT_TOKENS : DARK_TOKENS;
}

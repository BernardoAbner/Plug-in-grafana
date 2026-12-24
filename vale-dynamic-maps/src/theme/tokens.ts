import { ThemeMode } from '../types';

export interface TopologyThemeTokens {
  mode: ThemeMode;
  canvasBg: string;
  canvasGradient: string;
  gridDot: string;
  surfaceBg: string;
  surfaceElevated: string;
  surfaceBorder: string;
  surfaceBorderStrong: string;
  textPrimary: string;
  textSecondary: string;
  textMuted: string;
  // Paleta semântica padrão Vale
  ok: string;
  okAlt: string;
  warning: string;
  critical: string;
  nodata: string;
  blocked: string;
  accent: string;
  // Controles e chips
  chipBg: string;
  chipBorder: string;
  chipActiveBg: string;
  chipActiveBorder: string;
  pillBg: string;
  minimapBg: string;
  minimapMask: string;
  shadow: string;
}

export const DARK_TOKENS: TopologyThemeTokens = {
  mode: 'dark',
  canvasBg: '#0c141d',
  canvasGradient: 'linear-gradient(180deg, #0d1720 0%, #0c141d 55%, #0b121a 100%)',
  gridDot: 'rgba(255, 255, 255, 0.08)',
  surfaceBg: 'rgba(15, 25, 36, 0.92)',
  surfaceElevated: '#121e2b',
  surfaceBorder: 'rgba(255, 255, 255, 0.08)',
  surfaceBorderStrong: 'rgba(255, 255, 255, 0.16)',
  textPrimary: '#f4f6fb',
  textSecondary: 'rgba(244, 246, 251, 0.72)',
  textMuted: 'rgba(244, 246, 251, 0.48)',
  ok: '#00B59B',
  okAlt: '#10b981',
  warning: '#EAB839',
  critical: '#F2495C',
  nodata: '#8e96a5',
  blocked: '#60a5fa',
  accent: '#38B6E8',
  chipBg: 'rgba(255, 255, 255, 0.04)',
  chipBorder: 'rgba(255, 255, 255, 0.08)',
  chipActiveBg: 'color-mix(in srgb, #00B59B 16%, transparent)',
  chipActiveBorder: 'color-mix(in srgb, #00B59B 45%, transparent)',
  pillBg: 'rgba(12, 20, 29, 0.94)',
  minimapBg: '#0b121a',
  minimapMask: 'rgba(11, 18, 26, 0.72)',
  shadow: '0 6px 20px rgba(0, 0, 0, 0.42)',
};

export const LIGHT_TOKENS: TopologyThemeTokens = {
  mode: 'light',
  canvasBg: '#f3f6fa',
  canvasGradient: 'linear-gradient(180deg, #f8fafc 0%, #f1f5f9 100%)',
  gridDot: 'rgba(15, 23, 42, 0.12)',
  surfaceBg: 'rgba(255, 255, 255, 0.96)',
  surfaceElevated: '#ffffff',
  surfaceBorder: 'rgba(15, 23, 42, 0.10)',
  surfaceBorderStrong: 'rgba(15, 23, 42, 0.22)',
  textPrimary: '#0f172a',
  textSecondary: '#475569',
  textMuted: '#64748b',
  ok: '#009680',
  okAlt: '#059669',
  warning: '#d97706',
  critical: '#dc2626',
  nodata: '#6e7687',
  blocked: '#2563eb',
  accent: '#0284c7',
  chipBg: 'rgba(15, 23, 42, 0.04)',
  chipBorder: 'rgba(15, 23, 42, 0.10)',
  chipActiveBg: 'color-mix(in srgb, #009680 12%, transparent)',
  chipActiveBorder: 'color-mix(in srgb, #009680 42%, transparent)',
  pillBg: 'rgba(255, 255, 255, 0.96)',
  minimapBg: '#ffffff',
  minimapMask: 'rgba(241, 245, 249, 0.75)',
  shadow: '0 4px 14px rgba(15, 23, 42, 0.10)',
};

export const MEDIA_PALETTE: Record<string, string> = {
  FO_Multimodo_1Gb: '#D96B27',
  FO_Multimodo_100Mb: '#E6A71B',
  Cabo_UTP: '#00B884',
  FO_Monomodo_10Gb: '#38B6E8',
  FO_Monomodo_1Gb: '#8B6CE8',
  RF: '#38B6E8',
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

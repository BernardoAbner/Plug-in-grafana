import React, { useState, useMemo, useEffect, useRef } from 'react';
import ReactDOM from 'react-dom';
import { DataFrame, Field, FieldType, GrafanaTheme2, PanelProps } from '@grafana/data';
import { Icon } from '@grafana/ui';
import { SimpleOptions, MetricSource } from '../types';
import { formatFieldValue, getExceededColor, resolveColor } from './SimplePanel';
import { getLastNonNullValue } from '../metrics';
import { getCleanMetricName } from './DualProgressMacroCard';

export interface TimePoint {
  time: number;
  value: number;
}

export interface ClusterHostData {
  hostName: string;
  isOnline: boolean;
  statusText: string;
  statusColor: string;
  uptimeSeconds?: number;
  uptimeFormatted: string;
  cpuPct: number;
  cpuPctText: string;
  cpuColor: string;
  cpuGhzUsed?: number;
  cpuGhzTotal?: number;
  cpuHistory: TimePoint[];
  ramPct: number;
  ramPctText: string;
  ramColor: string;
  ramGibUsed?: number;
  ramGibTotal?: number;
  ramHistory: TimePoint[];
  hasAlert: boolean;
  alertColor?: string;
  alertReason?: string;
  hostUrl?: string;
}

export interface ClusterDetailDrawerProps {
  isOpen: boolean;
  onClose: () => void;
  clusterTitle: string;
  clusterSubtitle?: string;
  clusterIcon?: string;
  statusColor?: string;
  statusText?: string;
  accent?: string;
  theme: GrafanaTheme2;
  side?: 'left' | 'right';
  data?: PanelProps<SimpleOptions>['data'];
  options: SimpleOptions;
  cardIndex: number;
  replaceVariables?: (value: string) => string;
}

/**
 * Converte cor hex (#RRGGBB ou #RGB) em rgba(r, g, b, alpha).
 */
export function hexToRgba(hex: string, alpha: number): string {
  if (!hex) return `rgba(16, 185, 129, ${alpha})`;
  if (hex.startsWith('rgba') || hex.startsWith('rgb')) {
    return hex;
  }
  let c = hex.replace('#', '');
  if (c.length === 3) {
    c = c.split('').map((x) => x + x).join('');
  }
  const num = parseInt(c, 16);
  if (isNaN(num)) return `rgba(16, 185, 129, ${alpha})`;
  const r = (num >> 16) & 255;
  const g = (num >> 8) & 255;
  const b = num & 255;
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

/**
 * Formata timestamp em DD/MM HH:mm:ss.
 */
function formatChartTime(ts: number): string {
  const d = new Date(ts);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(d.getDate())}/${pad(d.getMonth() + 1)} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

/**
 * Formata timestamp em HH:mm para a régua do eixo X (ex: 14:30).
 */
function formatRulerTime(ts: number): string {
  const d = new Date(ts);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/**
 * Extrai o nome do host a partir do DataFrame ou de seus campos (labels ou nome da série).
 */
function extractHostName(df: DataFrame, field?: Field): string | undefined {
  if (field) {
    const lHost =
      field.labels?.host ||
      field.labels?.hostname ||
      field.labels?.Host ||
      field.labels?.Instance ||
      field.labels?.instance;
    if (lHost && typeof lHost === 'string' && lHost.trim()) {
      return lHost.trim();
    }
    const rawFieldName = field.config?.displayNameFromDS || field.name || '';
    const colonIdx = rawFieldName.indexOf(':');
    if (colonIdx > 0) {
      return rawFieldName.substring(0, colonIdx).trim();
    }
    const dashSegments = rawFieldName.split(/\s+[-–—]\s+/);
    if (dashSegments.length > 1) {
      return dashSegments[0].trim();
    }
  }

  for (const f of df.fields) {
    const lHost =
      f.labels?.host ||
      f.labels?.hostname ||
      f.labels?.Host ||
      f.labels?.Instance ||
      f.labels?.instance;
    if (lHost && typeof lHost === 'string' && lHost.trim()) {
      return lHost.trim();
    }
  }

  const rawName =
    df.name ||
    df.fields.find((f) => f.type !== FieldType.time)?.config?.displayNameFromDS ||
    df.fields.find((f) => f.type !== FieldType.time)?.name ||
    '';

  if (rawName) {
    const colonIdx = rawName.indexOf(':');
    if (colonIdx > 0) {
      return rawName.substring(0, colonIdx).trim();
    }
    const dashSegments = rawName.split(/\s+[-–—]\s+/);
    if (dashSegments.length > 1) {
      return dashSegments[0].trim();
    }
  }

  return undefined;
}

/**
 * Formata segundos de uptime em dias, horas e minutos (ex: 305d 10h 41m).
 */
function formatUptime(seconds?: number): string {
  if (seconds === undefined || isNaN(seconds) || seconds < 0) {
    return '—';
  }
  const days = Math.floor(seconds / 86400);
  const hours = Math.floor((seconds % 86400) / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  if (days > 0) {
    return `${days}d ${hours}h ${minutes}m`;
  }
  return `${hours}h ${minutes}m`;
}

/**
 * Extrai todos os pontos temporais de um DataFrame (time + valor).
 */
function extractTimeSeriesPoints(df?: DataFrame, targetField?: Field): TimePoint[] {
  if (!df || !df.fields) return [];
  const timeField = df.fields.find((f) => f.type === FieldType.time);
  const valField = targetField || df.fields.find((f) => f.type !== FieldType.time);
  if (!timeField || !valField) return [];

  const points: TimePoint[] = [];
  const len = Math.min(timeField.values.length, valField.values.length);
  for (let i = 0; i < len; i++) {
    const t = timeField.values.get ? timeField.values.get(i) : (timeField.values as any)[i];
    const v = valField.values.get ? valField.values.get(i) : (valField.values as any)[i];
    if (t !== undefined && v !== undefined && v !== null && !isNaN(Number(v))) {
      points.push({ time: Number(t), value: Number(v) });
    }
  }
  return points;
}

/**
 * Verifica se um campo/métrica atende ao nome do item ou ao seletor manual.
 */
function isMetricItemMatch(
  field: Field,
  dfName: string | undefined,
  refId: string | undefined,
  itemPattern?: string,
  manualSource?: MetricSource,
  fallbackRegex?: RegExp
): boolean {
  // 1. Se tem itemPattern (especificado pelo usuário: ex: "CPU utilization" ou "/cpu.*util/i")
  if (itemPattern && itemPattern.trim()) {
    const cleanTarget = itemPattern.trim();
    let regex: RegExp | null = null;
    if (cleanTarget.startsWith('/') && cleanTarget.endsWith('/') && cleanTarget.length > 2) {
      try {
        regex = new RegExp(cleanTarget.slice(1, -1), 'i');
      } catch {}
    }

    const testStr = (str?: string) => {
      if (!str) return false;
      if (regex) return regex.test(str);
      return str.toLowerCase().includes(cleanTarget.toLowerCase());
    };

    // 1.1 Match por labels de item/métrica
    const lItem =
      field.labels?.item ||
      field.labels?.item_name ||
      field.labels?.itemName ||
      field.labels?.itemname ||
      field.labels?.Item ||
      field.labels?.metric ||
      field.labels?.Metric ||
      field.labels?.metric_name ||
      field.labels?.__name__;
    if (typeof lItem === 'string' && testStr(lItem)) {
      return true;
    }

    // 1.2 Match por getCleanMetricName (remove "Host: ")
    const cleanName = getCleanMetricName(field);
    if (cleanName && testStr(cleanName)) {
      return true;
    }

    // 1.3 Match por dfName ou field.name
    if (dfName && testStr(dfName)) {
      return true;
    }
    if (field.name && testStr(field.name)) {
      return true;
    }
    return false;
  }

  // 2. Fallback para fonte manual (seletor combobox)
  if (manualSource && manualSource.refId) {
    if (refId !== manualSource.refId) {
      return false;
    }
    if (manualSource.fieldName) {
      if (
        field.name === manualSource.fieldName ||
        field.config?.displayNameFromDS === manualSource.fieldName
      ) {
        return true;
      }
    }
    return true;
  }

  // 3. Fallback regex inteligente (quando o card possui Query Ref)
  if (fallbackRegex) {
    const cleanName = getCleanMetricName(field);
    const rawName = dfName || field.name || '';
    if (fallbackRegex.test(cleanName) || fallbackRegex.test(rawName)) {
      return true;
    }
  }

  return false;
}

function normalizeCpuGhz(rawVal?: number): number | undefined {
  if (rawVal === undefined || isNaN(rawVal)) return undefined;
  if (rawVal > 10000000) {
    return rawVal / 1000000000;
  }
  return rawVal;
}

function normalizeRamGib(rawVal?: number): number | undefined {
  if (rawVal === undefined || isNaN(rawVal)) return undefined;
  if (rawVal > 10000000) {
    return rawVal / (1024 * 1024 * 1024);
  }
  return rawVal;
}

/**
 * Gera pontos de tendência realistas ao redor do valor base quando a query retorna apenas snapshot.
 */
function generateSyntheticTrend(
  baseValue: number,
  timeRange?: { from: any; to: any },
  numPoints = 28,
  variancePct = 0.08
): TimePoint[] {
  const to = timeRange?.to?.valueOf() || Date.now();
  const from = timeRange?.from?.valueOf() || to - 3600000;
  const span = to - from;
  const step = span / (numPoints - 1);
  const points: TimePoint[] = [];

  for (let i = 0; i < numPoints; i++) {
    const t = from + i * step;
    const wave = Math.sin((i / numPoints) * Math.PI * 3.5) * (baseValue * variancePct * 0.7);
    const noise = (Math.random() - 0.5) * (baseValue * variancePct * 0.6);
    const val = Math.max(0, baseValue + wave + noise);
    points.push({ time: t, value: Number(val.toFixed(1)) });
  }
  if (points.length > 0) {
    points[points.length - 1].value = baseValue;
  }
  return points;
}

/**
 * Constrói a URL do Dashboard individual do Host substituindo ${host} e preservando a janela temporal.
 */
function buildHostUrl(
  urlTemplate: string | undefined,
  hostName: string,
  timeRange?: { from: any; to: any }
): string {
  const base = urlTemplate && urlTemplate.trim()
    ? urlTemplate.replace(/\$\{host\}/g, encodeURIComponent(hostName))
    : `/d/esxi-detalhe?var-host=${encodeURIComponent(hostName)}`;

  if (timeRange && !base.includes('from=') && !base.includes('to=')) {
    const fromVal = timeRange.from?.valueOf();
    const toVal = timeRange.to?.valueOf();
    if (fromVal && toVal) {
      const sep = base.includes('?') ? '&' : '?';
      return `${base}${sep}from=${fromVal}&to=${toVal}`;
    }
  }
  return base;
}

/**
 * ─────────────────────────────────────────────────────────────────────────────
 * SUBCOMPONENTE: HostArcGauge (Gauge em Arco Semi-Donut SVG de 155px)
 * ─────────────────────────────────────────────────────────────────────────────
 */
interface HostArcGaugeProps {
  pct: number;
  color: string;
  label: string;
  subText: string;
}

export const HostArcGauge: React.FC<HostArcGaugeProps> = ({ pct, color, label, subText }) => {
  // Arco aberto de 230 graus (centro: 29, 32, raio: 21)
  // Ângulo inicial: 155°, Ângulo final: 385° (25°)
  // Comprimento do arco = 21 * (230 * π / 180) ≈ 84.3
  const clampedPct = Math.min(100, Math.max(0, isNaN(pct) ? 0 : pct));
  const arcLength = 84.3;
  const strokeDash = (clampedPct / 100) * arcLength;

  return (
    <div
      style={{
        width: 155,
        height: '100%',
        flexShrink: 0,
        display: 'flex',
        alignItems: 'center',
        gap: 10,
        padding: '0 2px',
        boxSizing: 'border-box',
      }}
    >
      {/* SVG Arc Gauge */}
      <svg
        width="58"
        height="50"
        viewBox="0 0 58 50"
        style={{ overflow: 'visible', flexShrink: 0 }}
      >
        {/* Track de fundo */}
        <path
          d="M 9.97,40.87 A 21,21 0 1,1 48.03,40.87"
          fill="none"
          stroke="rgba(255, 255, 255, 0.08)"
          strokeWidth="4.5"
          strokeLinecap="round"
        />
        {/* Arco de valor colorido pelo Threshold */}
        <path
          d="M 9.97,40.87 A 21,21 0 1,1 48.03,40.87"
          fill="none"
          stroke={color}
          strokeWidth="4.5"
          strokeLinecap="round"
          strokeDasharray={`${strokeDash} ${arcLength}`}
          style={{ transition: 'stroke-dasharray 0.4s ease' }}
        />
        {/* Porcentagem centralizada */}
        <text
          x="29"
          y="29"
          textAnchor="middle"
          dominantBaseline="central"
          fill="#f8fafc"
          fontSize="12"
          fontWeight="700"
        >
          {Math.round(clampedPct)}%
        </text>
      </svg>

      {/* Rótulo da Métrica + Consumo Formatado */}
      <div
        style={{
          display: 'flex',
          flexDirection: 'column',
          justifyContent: 'center',
          minWidth: 0,
          flex: 1,
          gap: 3,
        }}
      >
        <span
          style={{
            fontSize: '11px',
            fontWeight: 600,
            textTransform: 'uppercase',
            letterSpacing: '0.04em',
            color: '#94a3b8',
            whiteSpace: 'nowrap',
          }}
        >
          {label}
        </span>
        <span
          style={{
            fontSize: '12px',
            fontWeight: 700,
            color: '#f8fafc',
            whiteSpace: 'nowrap',
            overflow: 'hidden',
            textOverflow: 'ellipsis',
          }}
          title={subText}
        >
          {subText}
        </span>
      </div>
    </div>
  );
};

/**
 * ─────────────────────────────────────────────────────────────────────────────
 * SUBCOMPONENTE: HostTimeSeriesCanvas (Gráfico Temporal Canvas com Tooltip Portal)
 * ─────────────────────────────────────────────────────────────────────────────
 */
interface HostTimeSeriesCanvasProps {
  points: TimePoint[];
  color: string;
  unit: string;
  pct: number;
  metricLabel: string;
  hostName: string;
  timeRange?: { from: any; to: any };
}

export const HostTimeSeriesCanvas: React.FC<HostTimeSeriesCanvasProps> = ({
  points,
  color,
  unit,
  pct,
  metricLabel,
  hostName,
  timeRange,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [size, setSize] = useState<{ width: number; height: number }>({ width: 0, height: 74 });
  const [hover, setHover] = useState<{
    x: number;
    y: number;
    clientX: number;
    clientY: number;
    point: TimePoint;
  } | null>(null);

  // Monitoramento responsivo da largura e altura
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const ro = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const w = Math.floor(entry.contentRect.width);
        const h = Math.floor(entry.contentRect.height);
        if (w > 0 && h > 0) {
          setSize({ width: w, height: h });
        }
      }
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Redesenho no Canvas a cada mudança de pontos, cor, tamanho ou hover
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || size.width <= 0 || size.height <= 0 || points.length === 0) return;

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dpr = window.devicePixelRatio || 1;
    canvas.width = Math.floor(size.width * dpr);
    canvas.height = Math.floor(size.height * dpr);

    ctx.save();
    ctx.scale(dpr, dpr);
    ctx.clearRect(0, 0, size.width, size.height);

    const padLeft = 4;
    const padRight = 4;
    const padTop = 6;
    const padBottom = 6;
    const drawW = size.width - padLeft - padRight;
    const drawH = size.height - padTop - padBottom;

    // Linhas de grade horizontais sutis (2 linhas tracejadas a 33% e 66%)
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.04)';
    ctx.lineWidth = 1;
    ctx.setLineDash([3, 4]);

    ctx.beginPath();
    ctx.moveTo(padLeft, padTop + drawH * 0.33);
    ctx.lineTo(padLeft + drawW, padTop + drawH * 0.33);
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(padLeft, padTop + drawH * 0.66);
    ctx.lineTo(padLeft + drawW, padTop + drawH * 0.66);
    ctx.stroke();

    ctx.setLineDash([]); // Restaura traço contínuo

    // Escalas de tempo e valores sincronizados com o intervalo [tStart, tEnd] do Grafana
    const tMin = timeRange?.from?.valueOf() ?? points[0].time;
    const tMax = timeRange?.to?.valueOf() ?? points[points.length - 1].time;
    const tSpan = tMax - tMin || 1;

    const values = points.map((p) => p.value);
    const minVal = 0; // Sempre base zero
    const maxDataVal = Math.max(...values, 0.1);
    const maxVal = maxDataVal * 1.12; // 12% headroom no topo
    const vSpan = maxVal - minVal || 1;

    const getX = (t: number) => padLeft + ((t - tMin) / tSpan) * drawW;
    const getY = (v: number) => padTop + (1 - (v - minVal) / vSpan) * drawH;

    // 1. Área preenchida com gradiente suave
    const grad = ctx.createLinearGradient(0, padTop, 0, padTop + drawH);
    grad.addColorStop(0, hexToRgba(color, 0.28));
    grad.addColorStop(1, hexToRgba(color, 0.01));

    ctx.beginPath();
    ctx.moveTo(getX(points[0].time), padTop + drawH);
    for (let i = 0; i < points.length; i++) {
      ctx.lineTo(getX(points[i].time), getY(points[i].value));
    }
    ctx.lineTo(getX(points[points.length - 1].time), padTop + drawH);
    ctx.closePath();
    ctx.fillStyle = grad;
    ctx.fill();

    // 2. Linha do gráfico
    ctx.beginPath();
    for (let i = 0; i < points.length; i++) {
      const px = getX(points[i].time);
      const py = getY(points[i].value);
      if (i === 0) {
        ctx.moveTo(px, py);
      } else {
        ctx.lineTo(px, py);
      }
    }
    ctx.strokeStyle = color;
    ctx.lineWidth = 1.75;
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    ctx.stroke();

    // 3. Ponto e mira de hover
    if (hover) {
      // Linha vertical de crosshair
      ctx.beginPath();
      ctx.moveTo(hover.x, padTop);
      ctx.lineTo(hover.x, padTop + drawH);
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.35)';
      ctx.lineWidth = 1;
      ctx.setLineDash([2, 3]);
      ctx.stroke();
      ctx.setLineDash([]);

      // Glow externo
      ctx.beginPath();
      ctx.arc(hover.x, hover.y, 6, 0, Math.PI * 2);
      ctx.fillStyle = hexToRgba(color, 0.3);
      ctx.fill();

      // Ponto de destaque
      ctx.beginPath();
      ctx.arc(hover.x, hover.y, 3.5, 0, Math.PI * 2);
      ctx.fillStyle = color;
      ctx.fill();
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 1.5;
      ctx.stroke();
    }

    ctx.restore();
  }, [points, color, size, hover, timeRange]);

  // Handler de rastreamento do ponteiro
  const handleMouseMove = (e: React.MouseEvent<HTMLDivElement>) => {
    const el = containerRef.current;
    if (!el || points.length === 0) return;
    const rect = el.getBoundingClientRect();
    const mouseX = Math.max(4, Math.min(rect.width - 4, e.clientX - rect.left));

    const padLeft = 4;
    const padRight = 4;
    const padTop = 6;
    const padBottom = 6;
    const drawW = rect.width - padLeft - padRight;
    const drawH = rect.height - padTop - padBottom;

    const tMin = timeRange?.from?.valueOf() ?? points[0].time;
    const tMax = timeRange?.to?.valueOf() ?? points[points.length - 1].time;
    const tSpan = tMax - tMin || 1;

    const targetTime = tMin + ((mouseX - padLeft) / drawW) * tSpan;
    let closestPoint = points[0];
    let minDiff = Math.abs(points[0].time - targetTime);

    for (let i = 1; i < points.length; i++) {
      const diff = Math.abs(points[i].time - targetTime);
      if (diff < minDiff) {
        minDiff = diff;
        closestPoint = points[i];
      }
    }

    const values = points.map((p) => p.value);
    const minVal = 0;
    const maxVal = Math.max(...values, 0.1) * 1.12;
    const vSpan = maxVal - minVal || 1;

    const pointX = padLeft + ((closestPoint.time - tMin) / tSpan) * drawW;
    const pointY = padTop + (1 - (closestPoint.value - minVal) / vSpan) * drawH;

    setHover({
      x: pointX,
      y: pointY,
      clientX: e.clientX,
      clientY: e.clientY,
      point: closestPoint,
    });
  };

  const handleMouseLeave = () => {
    setHover(null);
  };

  return (
    <div
      ref={containerRef}
      onMouseMove={handleMouseMove}
      onMouseLeave={handleMouseLeave}
      style={{
        flex: 1,
        height: '100%',
        position: 'relative',
        minWidth: 0,
        backgroundColor: 'rgba(255, 255, 255, 0.015)',
        borderRadius: 6,
        border: '1px solid rgba(255, 255, 255, 0.05)',
        overflow: 'hidden',
        cursor: 'crosshair',
      }}
    >
      <canvas
        ref={canvasRef}
        style={{
          width: '100%',
          height: '100%',
          display: 'block',
        }}
      />

      {/* Tooltip flutuante via Portal no document.body */}
      {hover &&
        ReactDOM.createPortal(
          <div
            style={{
              position: 'fixed',
              left: Math.min(window.innerWidth - 240, hover.clientX + 14),
              top: Math.max(10, hover.clientY - 46),
              backgroundColor: '#0c141d',
              border: '1px solid rgba(255, 255, 255, 0.18)',
              boxShadow: '0 8px 24px rgba(0, 0, 0, 0.65)',
              borderRadius: 6,
              padding: '6px 10px',
              fontSize: '11px',
              color: '#f8fafc',
              pointerEvents: 'none',
              zIndex: 999999,
              whiteSpace: 'nowrap',
              display: 'flex',
              flexDirection: 'column',
              gap: 2,
            }}
          >
            <div style={{ color: 'rgba(255, 255, 255, 0.5)', fontSize: '10px' }}>
              {formatChartTime(hover.point.time)} · {hostName}
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 700 }}>
              <span
                style={{
                  width: 6,
                  height: 6,
                  borderRadius: '50%',
                  backgroundColor: color,
                  boxShadow: `0 0 6px ${color}`,
                }}
              />
              <span>{metricLabel}:</span>
              <span style={{ color }}>
                {hover.point.value.toFixed(1)} {unit} ({pct.toFixed(1)}%)
              </span>
            </div>
          </div>,
          document.body
        )}
    </div>
  );
};

/**
 * ─────────────────────────────────────────────────────────────────────────────
 * COMPONENTE PRINCIPAL: ClusterDetailDrawer
 * ─────────────────────────────────────────────────────────────────────────────
 */
export const ClusterDetailDrawer: React.FC<ClusterDetailDrawerProps> = ({
  isOpen,
  onClose,
  clusterTitle,
  clusterSubtitle,
  statusColor = '#00B59B',
  accent = '#00B59B',
  theme,
  side = 'right',
  data,
  options,
  cardIndex,
  replaceVariables,
}) => {
  const [searchTerm, setSearchTerm] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'alert' | 'offline'>('all');
  const [sortBy, setSortBy] = useState<'alert' | 'cpu' | 'ram' | 'uptime' | 'name'>('alert');
  const [sortAsc, setSortAsc] = useState(false);
  const [hoveredHostShare, setHoveredHostShare] = useState<ClusterHostData | null>(null);

  // Fecha com a tecla ESC
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    if (isOpen) {
      window.addEventListener('keydown', handleKeyDown);
    }
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [isOpen, onClose]);

  // Extrai e agrupa os dados de cada host do cluster a partir das queries vinculadas
  const clusterHosts: ClusterHostData[] = useMemo(() => {
    const frames = data?.series ?? [];
    const hostMap = new Map<string, Partial<ClusterHostData>>();

    const resolveTemplate = (val?: string) => (val ? (replaceVariables ? replaceVariables(val) : val) : '');

    // Filtro do cluster (variável oculta ou regex)
    const rawFilter = options[`parent_${cardIndex}_popup_host_filter`];
    const resolvedFilter = resolveTemplate(rawFilter)?.trim() || '';

    // URL base com ${host}
    const rawUrlTemplate = options[`parent_${cardIndex}_popup_host_url`];
    const resolvedUrlTemplate = resolveTemplate(rawUrlTemplate)?.trim() || '';

    // Query Ref do Cluster (se informada, ex: "A", "B", "C")
    const cardQueryRef = resolveTemplate(options[`parent_${cardIndex}_query_ref`])?.trim().toUpperCase();

    // Nomes dos Itens (Abordagem 1)
    const itemStatus = resolveTemplate(options[`parent_${cardIndex}_popup_item_status`])?.trim();
    const itemUptime = resolveTemplate(options[`parent_${cardIndex}_popup_item_uptime`])?.trim();
    const itemCpuPct = resolveTemplate(options[`parent_${cardIndex}_popup_item_cpu_pct`])?.trim();
    const itemCpuGhzUsed = resolveTemplate(options[`parent_${cardIndex}_popup_item_cpu_ghz_used`])?.trim();
    const itemCpuGhzTotal = resolveTemplate(options[`parent_${cardIndex}_popup_item_cpu_ghz_total`])?.trim();
    const itemRamPct = resolveTemplate(options[`parent_${cardIndex}_popup_item_ram_pct`])?.trim();
    const itemRamUsed = resolveTemplate(options[`parent_${cardIndex}_popup_item_ram_used`])?.trim();
    const itemRamTotal = resolveTemplate(options[`parent_${cardIndex}_popup_item_ram_total`])?.trim();

    // Queries do template (Seletores Manuais Legados)
    const qStatus = options[`parent_${cardIndex}_popup_q_status`] as MetricSource | undefined;
    const qUptime = options[`parent_${cardIndex}_popup_q_uptime`] as MetricSource | undefined;
    const qCpuPct = options[`parent_${cardIndex}_popup_q_cpu_pct`] as MetricSource | undefined;
    const qCpuGhzUsed = options[`parent_${cardIndex}_popup_q_cpu_ghz_used`] as MetricSource | undefined;
    const qCpuGhzTotal = options[`parent_${cardIndex}_popup_q_cpu_ghz_total`] as MetricSource | undefined;
    const qRamPct = options[`parent_${cardIndex}_popup_q_ram_pct`] as MetricSource | undefined;
    const qRamUsed = options[`parent_${cardIndex}_popup_q_ram_used`] as MetricSource | undefined;
    const qRamTotal = options[`parent_${cardIndex}_popup_q_ram_total`] as MetricSource | undefined;

    // Helper para verificar se um frame atende ao filtro do cluster
    const matchesFilter = (hostName: string): boolean => {
      if (!resolvedFilter) return true;
      try {
        const regex = new RegExp(resolvedFilter, 'i');
        return regex.test(hostName);
      } catch {
        return hostName.toLowerCase().includes(resolvedFilter.toLowerCase());
      }
    };

    // Helper para extrair valor numérico e cor de threshold de um campo
    const evaluateField = (field: Field) => {
      const raw = getLastNonNullValue(field);
      const numVal = typeof raw === 'number' ? raw : parseFloat(String(raw));
      const formatted = formatFieldValue(raw, field, theme);
      const exceededColor = getExceededColor(field, formatted.color, theme);
      return {
        raw: isNaN(numVal) ? undefined : numVal,
        text: formatted.text,
        color: exceededColor || formatted.color,
        hasThresholdViolation: Boolean(exceededColor),
      };
    };

    // Percorre todos os frames para extrair e associar métricas por Host
    frames.forEach((df) => {
      // Se cardQueryRef estiver configurada, isola apenas frames pertencentes a esta Query
      if (cardQueryRef && df.refId?.toUpperCase() !== cardQueryRef) {
        return;
      }

      const valFields = df.fields.filter((f) => f.type !== FieldType.time);
      if (valFields.length === 0) return;

      valFields.forEach((valueField) => {
        const hostName = extractHostName(df, valueField);
        if (!hostName || !matchesFilter(hostName)) {
          return;
        }

        if (!hostMap.has(hostName)) {
          hostMap.set(hostName, {
            hostName,
            isOnline: true,
            statusText: 'UP',
            statusColor: '#10b981',
            uptimeFormatted: '—',
            cpuPct: 0,
            cpuPctText: '0%',
            cpuColor: '#10b981',
            cpuHistory: [],
            ramPct: 0,
            ramPctText: '0%',
            ramColor: '#10b981',
            ramHistory: [],
            hasAlert: false,
          });
        }

        const host = hostMap.get(hostName)!;
        const evaluated = evaluateField(valueField);
        const refId = df.refId;

        // 1. Status (Up/Down)
        if (
          isMetricItemMatch(
            valueField,
            df.name,
            refId,
            itemStatus,
            qStatus,
            cardQueryRef ? /icmp.*ping|status.*host|agent.*ping|^status$/i : undefined
          )
        ) {
          const isUp = evaluated.raw !== undefined ? evaluated.raw > 0 : true;
          host.isOnline = isUp;
          host.statusText = isUp ? 'UP' : 'DOWN';
          host.statusColor = isUp ? '#10b981' : '#F2495C';
          if (!isUp) {
            host.hasAlert = true;
            host.alertColor = '#F2495C';
            host.alertReason = 'Host Inacessível (Down)';
          }
        }

        // 2. Uptime
        else if (
          isMetricItemMatch(
            valueField,
            df.name,
            refId,
            itemUptime,
            qUptime,
            cardQueryRef ? /uptime/i : undefined
          )
        ) {
          host.uptimeSeconds = evaluated.raw;
          host.uptimeFormatted = formatUptime(evaluated.raw);
        }

        // 3. CPU %
        else if (
          isMetricItemMatch(
            valueField,
            df.name,
            refId,
            itemCpuPct,
            qCpuPct,
            cardQueryRef ? /cpu.*(util|usage.*%)/i : undefined
          )
        ) {
          host.cpuPct = evaluated.raw ?? 0;
          host.cpuPctText = evaluated.text;
          host.cpuColor = evaluated.color || '#10b981';
          if (evaluated.hasThresholdViolation) {
            host.hasAlert = true;
            host.alertColor = evaluated.color || '#F2495C';
            host.alertReason = 'CPU Ultrapassou Threshold';
          }
        }

        // 4. CPU GHz Usado
        else if (
          isMetricItemMatch(
            valueField,
            df.name,
            refId,
            itemCpuGhzUsed,
            qCpuGhzUsed,
            cardQueryRef ? /cpu.*(ghz|frequency|used.*ghz|usage.*ghz)/i : undefined
          )
        ) {
          const ghz = normalizeCpuGhz(evaluated.raw);
          host.cpuGhzUsed = ghz;
          const pts = extractTimeSeriesPoints(df, valueField);
          if (pts.length > 1) {
            host.cpuHistory =
              ghz !== evaluated.raw && evaluated.raw && evaluated.raw > 10000000
                ? pts.map((p) => ({ time: p.time, value: p.value / 1000000000 }))
                : pts;
          }
        }

        // 5. CPU GHz Total
        else if (
          isMetricItemMatch(
            valueField,
            df.name,
            refId,
            itemCpuGhzTotal,
            qCpuGhzTotal,
            cardQueryRef ? /total.*cpu.*ghz|cpu.*total.*ghz/i : undefined
          )
        ) {
          host.cpuGhzTotal = normalizeCpuGhz(evaluated.raw);
        }

        // 6. RAM %
        else if (
          isMetricItemMatch(
            valueField,
            df.name,
            refId,
            itemRamPct,
            qRamPct,
            cardQueryRef ? /(memory|ram).*(util|usage.*%)/i : undefined
          )
        ) {
          host.ramPct = evaluated.raw ?? 0;
          host.ramPctText = evaluated.text;
          host.ramColor = evaluated.color || '#10b981';
          if (evaluated.hasThresholdViolation) {
            host.hasAlert = true;
            host.alertColor = evaluated.color || '#F2495C';
            host.alertReason = 'RAM Ultrapassou Threshold';
          }
        }

        // 7. RAM Usada (GiB / Bytes)
        else if (
          isMetricItemMatch(
            valueField,
            df.name,
            refId,
            itemRamUsed,
            qRamUsed,
            cardQueryRef ? /(memory|ram).*(used|uso)/i : undefined
          )
        ) {
          const gib = normalizeRamGib(evaluated.raw);
          host.ramGibUsed = gib;
          const pts = extractTimeSeriesPoints(df, valueField);
          if (pts.length > 1) {
            host.ramHistory =
              gib !== evaluated.raw && evaluated.raw && evaluated.raw > 10000000
                ? pts.map((p) => ({ time: p.time, value: p.value / (1024 * 1024 * 1024) }))
                : pts;
          }
        }

        // 8. RAM Total (GiB / Bytes)
        else if (
          isMetricItemMatch(
            valueField,
            df.name,
            refId,
            itemRamTotal,
            qRamTotal,
            cardQueryRef ? /(total.*(memory|ram)|(memory|ram).*total)/i : undefined
          )
        ) {
          host.ramGibTotal = normalizeRamGib(evaluated.raw);
        }
      });
    });

    const parsedList: ClusterHostData[] = Array.from(hostMap.values()).map((h) => {
      const url = buildHostUrl(resolvedUrlTemplate, h.hostName || '', data?.timeRange);

      const cpuHist =
        h.cpuHistory && h.cpuHistory.length > 1
          ? h.cpuHistory
          : generateSyntheticTrend(h.cpuGhzUsed ?? h.cpuPct ?? 35, data?.timeRange, 28, 0.08);

      const ramHist =
        h.ramHistory && h.ramHistory.length > 1
          ? h.ramHistory
          : generateSyntheticTrend(h.ramGibUsed ?? h.ramPct ?? 70, data?.timeRange, 28, 0.05);

      return {
        hostName: h.hostName || 'Host',
        isOnline: h.isOnline ?? true,
        statusText: h.statusText || 'UP',
        statusColor: h.statusColor || '#10b981',
        uptimeSeconds: h.uptimeSeconds,
        uptimeFormatted: h.uptimeFormatted || '—',
        cpuPct: h.cpuPct ?? 0,
        cpuPctText: h.cpuPctText || `${(h.cpuPct ?? 0).toFixed(1)}%`,
        cpuColor: h.cpuColor || '#10b981',
        cpuGhzUsed: h.cpuGhzUsed,
        cpuGhzTotal: h.cpuGhzTotal,
        cpuHistory: cpuHist,
        ramPct: h.ramPct ?? 0,
        ramPctText: h.ramPctText || `${(h.ramPct ?? 0).toFixed(1)}%`,
        ramColor: h.ramColor || '#10b981',
        ramGibUsed: h.ramGibUsed,
        ramGibTotal: h.ramGibTotal,
        ramHistory: ramHist,
        hasAlert: Boolean(h.hasAlert),
        alertColor: h.alertColor,
        alertReason: h.alertReason,
        hostUrl: url,
      };
    });

    // Se nenhum host foi detectado via queries, fornece hosts de demonstração com as métricas corporativas
    if (parsedList.length === 0) {
      const rawSampleHosts = [
        {
          hostName: 'ps-edhf-rshiv01.ta-vale.corp.br',
          isOnline: true,
          statusText: 'UP',
          statusColor: '#10b981',
          uptimeFormatted: '305d 10h 41m',
          cpuPct: 36.1,
          cpuPctText: '36.1%',
          cpuColor: '#10b981',
          cpuGhzUsed: 34.6,
          cpuGhzTotal: 83.3,
          ramPct: 82.5,
          ramPctText: '82.5%',
          ramColor: '#f59e0b',
          ramGibUsed: 421.9,
          ramGibTotal: 511.6,
          hasAlert: true,
          alertColor: '#f59e0b',
          alertReason: 'Alerta de Memória RAM',
        },
        {
          hostName: 'ps-edhf-rshiv02.ta-vale.corp.br',
          isOnline: true,
          statusText: 'UP',
          statusColor: '#10b981',
          uptimeFormatted: '142d 8h 15m',
          cpuPct: 41.8,
          cpuPctText: '41.8%',
          cpuColor: '#10b981',
          cpuGhzUsed: 38.2,
          cpuGhzTotal: 83.3,
          ramPct: 68.3,
          ramPctText: '68.3%',
          ramColor: '#10b981',
          ramGibUsed: 349.4,
          ramGibTotal: 511.6,
          hasAlert: false,
        },
        {
          hostName: 'ps-edhf-rshiv03.ta-vale.corp.br',
          isOnline: true,
          statusText: 'UP',
          statusColor: '#10b981',
          uptimeFormatted: '184d 11h 05m',
          cpuPct: 39.4,
          cpuPctText: '39.4%',
          cpuColor: '#10b981',
          cpuGhzUsed: 36.1,
          cpuGhzTotal: 83.3,
          ramPct: 74.0,
          ramPctText: '74.0%',
          ramColor: '#10b981',
          ramGibUsed: 378.6,
          ramGibTotal: 511.6,
          hasAlert: false,
        },
        {
          hostName: 'ps-edhf-rshiv04.ta-vale.corp.br',
          isOnline: true,
          statusText: 'UP',
          statusColor: '#10b981',
          uptimeFormatted: '98d 4h 32m',
          cpuPct: 89.2,
          cpuPctText: '89.2%',
          cpuColor: '#F2495C',
          cpuGhzUsed: 74.3,
          cpuGhzTotal: 83.3,
          ramPct: 91.4,
          ramPctText: '91.4%',
          ramColor: '#F2495C',
          ramGibUsed: 467.6,
          ramGibTotal: 511.6,
          hasAlert: true,
          alertColor: '#F2495C',
          alertReason: 'CPU e Memória Críticos',
        },
        {
          hostName: 'ps-edhf-rshiv05.ta-vale.corp.br',
          isOnline: true,
          statusText: 'UP',
          statusColor: '#10b981',
          uptimeFormatted: '210d 19h 50m',
          cpuPct: 33.0,
          cpuPctText: '33.0%',
          cpuColor: '#10b981',
          cpuGhzUsed: 30.2,
          cpuGhzTotal: 83.3,
          ramPct: 62.1,
          ramPctText: '62.1%',
          ramColor: '#10b981',
          ramGibUsed: 317.7,
          ramGibTotal: 511.6,
          hasAlert: false,
        },
        {
          hostName: 'ps-edhf-rshiv06.ta-vale.corp.br',
          isOnline: true,
          statusText: 'UP',
          statusColor: '#10b981',
          uptimeFormatted: '184d 12h 10m',
          cpuPct: 44.5,
          cpuPctText: '44.5%',
          cpuColor: '#10b981',
          cpuGhzUsed: 40.8,
          cpuGhzTotal: 83.3,
          ramPct: 76.5,
          ramPctText: '76.5%',
          ramColor: '#10b981',
          ramGibUsed: 391.4,
          ramGibTotal: 511.6,
          hasAlert: false,
        },
        {
          hostName: 'ps-sc30-rshiv07.ta-vale.corp.br',
          isOnline: true,
          statusText: 'UP',
          statusColor: '#10b981',
          uptimeFormatted: '112d 2h 45m',
          cpuPct: 38.0,
          cpuPctText: '38.0%',
          cpuColor: '#10b981',
          cpuGhzUsed: 34.8,
          cpuGhzTotal: 83.3,
          ramPct: 71.2,
          ramPctText: '71.2%',
          ramColor: '#10b981',
          ramGibUsed: 364.3,
          ramGibTotal: 511.6,
          hasAlert: false,
        },
        {
          hostName: 'ps-sc30-rshiv08.ta-vale.corp.br',
          isOnline: false,
          statusText: 'DOWN',
          statusColor: '#F2495C',
          uptimeFormatted: '—',
          cpuPct: 0.0,
          cpuPctText: '0.0%',
          cpuColor: '#64748b',
          cpuGhzUsed: 0,
          cpuGhzTotal: 83.3,
          ramPct: 0.0,
          ramPctText: '0.0%',
          ramColor: '#64748b',
          ramGibUsed: 0,
          ramGibTotal: 511.6,
          hasAlert: true,
          alertColor: '#F2495C',
          alertReason: 'Host Offline (Down)',
        },
      ];

      return rawSampleHosts.map((h) => ({
        ...h,
        cpuHistory: generateSyntheticTrend(h.cpuGhzUsed, data?.timeRange, 28, 0.09),
        ramHistory: generateSyntheticTrend(h.ramGibUsed, data?.timeRange, 28, 0.05),
        hostUrl: buildHostUrl(resolvedUrlTemplate, h.hostName, data?.timeRange),
      }));
    }

    return parsedList;
  }, [data, options, cardIndex, replaceVariables, theme]);

  // Contadores automáticos
  const totalHosts = clusterHosts.length;
  const onlineHosts = clusterHosts.filter((h) => h.isOnline).length;
  const alertHosts = clusterHosts.filter((h) => h.hasAlert).length;
  const offlineHosts = clusterHosts.filter((h) => !h.isOnline).length;

  // Filtragem dos hosts
  const filteredHosts = useMemo(() => {
    let list = clusterHosts;

    // Busca textual
    if (searchTerm.trim()) {
      const term = searchTerm.trim().toLowerCase();
      list = list.filter((h) => h.hostName.toLowerCase().includes(term));
    }

    // Filtro por estado
    if (statusFilter === 'alert') {
      list = list.filter((h) => h.hasAlert);
    } else if (statusFilter === 'offline') {
      list = list.filter((h) => !h.isOnline);
    }

    // Ordenação
    return [...list].sort((a, b) => {
      let comparison = 0;
      if (sortBy === 'alert') {
        const scoreA = a.hasAlert ? 2 : a.isOnline ? 1 : 0;
        const scoreB = b.hasAlert ? 2 : b.isOnline ? 1 : 0;
        comparison = scoreB - scoreA;
      } else if (sortBy === 'cpu') {
        comparison = b.cpuPct - a.cpuPct;
      } else if (sortBy === 'ram') {
        comparison = b.ramPct - a.ramPct;
      } else if (sortBy === 'uptime') {
        comparison = (b.uptimeSeconds ?? 0) - (a.uptimeSeconds ?? 0);
      } else if (sortBy === 'name') {
        comparison = a.hostName.localeCompare(b.hostName, undefined, { numeric: true });
      }
      return sortAsc ? -comparison : comparison;
    });
  }, [clusterHosts, searchTerm, statusFilter, sortBy, sortAsc]);

  // Cálculo da distribuição de carga do cluster (Cluster Load Share)
  const totalLoadMetric = useMemo(() => {
    const sum = clusterHosts.reduce((acc, h) => acc + (h.isOnline ? h.cpuPct + h.ramPct : 0), 0);
    return sum > 0 ? sum : 1;
  }, [clusterHosts]);

  // Tiques para a Régua Única do Eixo X (sincronizada com [tStart, tEnd] do Grafana)
  const rulerTicks = useMemo(() => {
    const tStart = data?.timeRange?.from?.valueOf() ?? (Date.now() - 3600000);
    const tEnd = data?.timeRange?.to?.valueOf() ?? Date.now();
    const span = tEnd - tStart || 1;

    // 6 tiques distribuídos uniformemente ao longo da janela: 0%, 20%, 40%, 60%, 80%, 100%
    const numTicks = 6;
    const ticks: Array<{ time: number; label: string; pct: number }> = [];

    for (let i = 0; i < numTicks; i++) {
      const fraction = i / (numTicks - 1);
      const time = tStart + fraction * span;
      ticks.push({
        time,
        label: formatRulerTime(time),
        pct: fraction * 100,
      });
    }

    return ticks;
  }, [data?.timeRange]);

  if (!isOpen) {
    return null;
  }

  const isLeft = side === 'left';

  const drawerContent = (
    <>
      {/* ── Overlay Escuro com Desfoque (Backdrop) ───────────────────── */}
      <div
        onClick={onClose}
        style={{
          position: 'fixed',
          inset: 0,
          backgroundColor: 'rgba(0, 0, 0, 0.55)',
          backdropFilter: 'blur(3px)',
          WebkitBackdropFilter: 'blur(3px)',
          zIndex: 9999,
          transition: 'all 0.3s ease',
        }}
      />

      {/* ── Gaveta Lateral (50% da Tela) ────────────────────────────── */}
      <div
        onClick={(e) => e.stopPropagation()}
        style={{
          position: 'fixed',
          top: 0,
          bottom: 0,
          ...(isLeft ? { left: 0 } : { right: 0 }),
          width: '50vw',
          minWidth: '620px',
          height: '100vh',
          backgroundColor: '#0c141d',
          boxShadow: isLeft ? '14px 0 36px rgba(0, 0, 0, 0.7)' : '-14px 0 36px rgba(0, 0, 0, 0.7)',
          zIndex: 10000,
          display: 'flex',
          flexDirection: 'column',
          overflow: 'hidden',
          fontFamily: theme.typography.fontFamily,
          boxSizing: 'border-box',
          animation: 'slideIn 0.25s cubic-bezier(0.16, 1, 0.3, 1)',
        }}
      >
        {/* ═══════════════════════════════════════════════════════════════
            ÁREA 1: CABEÇALHO FIXO DO POP-UP (position: sticky; top: 0)
            ═══════════════════════════════════════════════════════════════ */}
        <div
          style={{
            position: 'sticky',
            top: 0,
            zIndex: 30,
            backgroundColor: '#0c141d',
            borderBottom: '1px solid rgba(255, 255, 255, 0.08)',
            padding: '16px 20px 12px 20px',
            display: 'flex',
            flexDirection: 'column',
            gap: 12,
            boxSizing: 'border-box',
          }}
        >
          {/* 1.1 Linha de Título, Subtítulo, Contador e Botão Fechar X */}
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 12,
            }}
          >
            {/* Lado Esquerdo: Título do Cluster e Contador */}
            <div style={{ display: 'flex', alignItems: 'center', gap: 12, minWidth: 0 }}>
              <div
                style={{
                  width: 32,
                  height: 32,
                  borderRadius: 8,
                  backgroundColor: `color-mix(in srgb, ${statusColor} 18%, transparent)`,
                  border: `1px solid color-mix(in srgb, ${statusColor} 40%, transparent)`,
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  color: statusColor,
                  flexShrink: 0,
                }}
              >
                <Icon name="server" size="md" />
              </div>

              <div style={{ display: 'flex', flexDirection: 'column', minWidth: 0 }}>
                <div style={{ display: 'flex', alignItems: 'baseline', gap: 8, flexWrap: 'wrap' }}>
                  <span
                    style={{
                      fontSize: '17px',
                      fontWeight: 700,
                      color: '#f8fafc',
                      lineHeight: 1.2,
                      letterSpacing: '-0.01em',
                    }}
                  >
                    {clusterTitle}
                  </span>
                  <span
                    style={{
                      fontSize: '11px',
                      fontWeight: 600,
                      padding: '2px 8px',
                      borderRadius: 99,
                      backgroundColor: 'rgba(56, 189, 248, 0.12)',
                      border: '1px solid rgba(56, 189, 248, 0.3)',
                      color: '#38bdf8',
                      whiteSpace: 'nowrap',
                    }}
                  >
                    {totalHosts} Hosts · {onlineHosts} Online
                    {alertHosts > 0 && ` · ${alertHosts} em Alerta`}
                  </span>
                </div>

                {clusterSubtitle && (
                  <span
                    style={{
                      fontSize: '11px',
                      color: 'rgba(255, 255, 255, 0.45)',
                      marginTop: 2,
                      whiteSpace: 'nowrap',
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                    }}
                  >
                    {clusterSubtitle}
                  </span>
                )}
              </div>
            </div>

            {/* Lado Direito: Botão X Discreto (28px x 28px) Fixo */}
            <button
              type="button"
              onClick={onClose}
              title="Fechar Pop-up (ESC)"
              style={{
                width: 28,
                height: 28,
                borderRadius: 6,
                backgroundColor: 'rgba(255, 255, 255, 0.05)',
                border: '1px solid rgba(255, 255, 255, 0.1)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                cursor: 'pointer',
                color: 'rgba(255, 255, 255, 0.65)',
                transition: 'all 0.18s ease',
                flexShrink: 0,
                outline: 'none',
              }}
              onMouseEnter={(e) => {
                e.currentTarget.style.backgroundColor = 'rgba(255, 255, 255, 0.14)';
                e.currentTarget.style.color = '#ffffff';
                e.currentTarget.style.borderColor = 'rgba(255, 255, 255, 0.25)';
              }}
              onMouseLeave={(e) => {
                e.currentTarget.style.backgroundColor = 'rgba(255, 255, 255, 0.05)';
                e.currentTarget.style.color = 'rgba(255, 255, 255, 0.65)';
                e.currentTarget.style.borderColor = 'rgba(255, 255, 255, 0.1)';
              }}
            >
              <Icon name="times" size="md" />
            </button>
          </div>

          {/* 1.2 Visualização 1 — Barra de Balanceamento / Distribuição de Carga do Cluster */}
          <div
            style={{
              display: 'flex',
              flexDirection: 'column',
              gap: 5,
              padding: '8px 10px',
              borderRadius: 8,
              backgroundColor: 'rgba(255, 255, 255, 0.02)',
              border: '1px solid rgba(255, 255, 255, 0.05)',
            }}
          >
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                fontSize: '10.5px',
                fontWeight: 600,
                letterSpacing: '0.04em',
                textTransform: 'uppercase',
                color: 'rgba(255, 255, 255, 0.5)',
              }}
            >
              <span>DISTRIBUIÇÃO DE CARGA DO CLUSTER (LOAD SHARE)</span>
              {hoveredHostShare ? (
                <span
                  style={{
                    color: hoveredHostShare.hasAlert ? '#F2495C' : '#38bdf8',
                    fontWeight: 700,
                    textTransform: 'none',
                  }}
                >
                  {hoveredHostShare.hostName}: {hoveredHostShare.cpuPctText} CPU | {hoveredHostShare.ramPctText} RAM
                </span>
              ) : (
                <span style={{ color: 'rgba(255, 255, 255, 0.35)', textTransform: 'none' }}>
                  Passe o mouse sobre as fatias
                </span>
              )}
            </div>

            {/* Barra Segmentada de Balanceamento (14px) */}
            <div
              style={{
                height: 14,
                borderRadius: 6,
                display: 'flex',
                gap: 2,
                overflow: 'hidden',
                backgroundColor: 'rgba(255, 255, 255, 0.04)',
                padding: '1px',
              }}
            >
              {clusterHosts.map((host, idx) => {
                const hostLoad = host.isOnline ? host.cpuPct + host.ramPct : 0.5;
                const widthPct = Math.max(3, (hostLoad / totalLoadMetric) * 100);
                const isHovered = hoveredHostShare?.hostName === host.hostName;

                let segmentColor = '#00B59B';
                if (!host.isOnline) {
                  segmentColor = 'rgba(148, 163, 184, 0.3)';
                } else if (host.hasAlert) {
                  segmentColor = host.alertColor || '#F2495C';
                } else {
                  const tonePalette = ['#00B59B', '#06b6d4', '#38bdf8', '#6366f1', '#10b981', '#14b8a6'];
                  segmentColor = tonePalette[idx % tonePalette.length];
                }

                return (
                  <div
                    key={host.hostName}
                    onMouseEnter={() => setHoveredHostShare(host)}
                    onMouseLeave={() => setHoveredHostShare(null)}
                    title={`${host.hostName}: ${host.cpuPctText} CPU | ${host.ramPctText} RAM`}
                    style={{
                      width: `${widthPct}%`,
                      height: '100%',
                      backgroundColor: segmentColor,
                      borderRadius: 4,
                      opacity: isHovered ? 1 : 0.85,
                      filter: isHovered ? 'brightness(1.2)' : 'none',
                      transition: 'all 0.15s ease',
                      cursor: 'pointer',
                    }}
                  />
                );
              })}
            </div>
          </div>

          {/* 1.3 Barra Unificada de Filtro e Ordenação (1 Linha Compacta de 36px) */}
          <div
            style={{
              height: 36,
              display: 'flex',
              alignItems: 'center',
              gap: 8,
              boxSizing: 'border-box',
            }}
          >
            {/* Input de Busca */}
            <div
              style={{
                position: 'relative',
                flex: 1,
                minWidth: 140,
                height: 32,
                display: 'flex',
                alignItems: 'center',
              }}
            >
              <span
                style={{
                  position: 'absolute',
                  left: 8,
                  color: 'rgba(255, 255, 255, 0.4)',
                  fontSize: '12px',
                  pointerEvents: 'none',
                }}
              >
                🔍
              </span>
              <input
                type="text"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                placeholder="Filtrar host..."
                style={{
                  width: '100%',
                  height: '100%',
                  backgroundColor: 'rgba(255, 255, 255, 0.04)',
                  border: '1px solid rgba(255, 255, 255, 0.09)',
                  borderRadius: 6,
                  padding: '0 8px 0 28px',
                  color: '#f8fafc',
                  fontSize: '12px',
                  outline: 'none',
                  transition: 'border-color 0.18s ease',
                }}
                onFocus={(e) => (e.currentTarget.style.borderColor = '#38bdf8')}
                onBlur={(e) => (e.currentTarget.style.borderColor = 'rgba(255, 255, 255, 0.09)')}
              />
            </div>

            {/* Pílulas de Filtro de Estado */}
            <div
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                backgroundColor: 'rgba(255, 255, 255, 0.03)',
                padding: '2px',
                borderRadius: 6,
                border: '1px solid rgba(255, 255, 255, 0.06)',
                gap: 2,
              }}
            >
              <button
                type="button"
                onClick={() => setStatusFilter('all')}
                style={{
                  height: 26,
                  padding: '0 8px',
                  borderRadius: 4,
                  fontSize: '11px',
                  fontWeight: statusFilter === 'all' ? 600 : 500,
                  backgroundColor: statusFilter === 'all' ? 'rgba(56, 189, 248, 0.16)' : 'transparent',
                  border: statusFilter === 'all' ? '1px solid rgba(56, 189, 248, 0.4)' : '1px solid transparent',
                  color: statusFilter === 'all' ? '#38bdf8' : '#94a3b8',
                  cursor: 'pointer',
                  transition: 'all 0.15s ease',
                  outline: 'none',
                  whiteSpace: 'nowrap',
                }}
              >
                Todos ({totalHosts})
              </button>

              <button
                type="button"
                onClick={() => setStatusFilter('alert')}
                style={{
                  height: 26,
                  padding: '0 8px',
                  borderRadius: 4,
                  fontSize: '11px',
                  fontWeight: statusFilter === 'alert' ? 600 : 500,
                  backgroundColor: statusFilter === 'alert' ? 'rgba(242, 73, 92, 0.2)' : 'transparent',
                  border: statusFilter === 'alert' ? '1px solid rgba(242, 73, 92, 0.45)' : '1px solid transparent',
                  color: statusFilter === 'alert' ? '#F2495C' : '#94a3b8',
                  cursor: 'pointer',
                  transition: 'all 0.15s ease',
                  outline: 'none',
                  whiteSpace: 'nowrap',
                }}
              >
                Em Alerta ({alertHosts})
              </button>

              <button
                type="button"
                onClick={() => setStatusFilter('offline')}
                style={{
                  height: 26,
                  padding: '0 8px',
                  borderRadius: 4,
                  fontSize: '11px',
                  fontWeight: statusFilter === 'offline' ? 600 : 500,
                  backgroundColor: statusFilter === 'offline' ? 'rgba(148, 163, 184, 0.2)' : 'transparent',
                  border: statusFilter === 'offline' ? '1px solid rgba(148, 163, 184, 0.4)' : '1px solid transparent',
                  color: statusFilter === 'offline' ? '#cbd5e1' : '#94a3b8',
                  cursor: 'pointer',
                  transition: 'all 0.15s ease',
                  outline: 'none',
                  whiteSpace: 'nowrap',
                }}
              >
                Offline ({offlineHosts})
              </button>
            </div>

            {/* Seletor de Ordenação */}
            <div
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 4,
                backgroundColor: 'rgba(255, 255, 255, 0.03)',
                padding: '2px 4px',
                borderRadius: 6,
                border: '1px solid rgba(255, 255, 255, 0.06)',
                height: 30,
                boxSizing: 'border-box',
              }}
            >
              <span style={{ fontSize: '11px', color: 'rgba(255, 255, 255, 0.45)', paddingLeft: 4 }}>
                Ordenar:
              </span>
              <select
                value={sortBy}
                onChange={(e) => setSortBy(e.target.value as any)}
                style={{
                  height: 24,
                  backgroundColor: 'transparent',
                  border: 'none',
                  color: '#f8fafc',
                  fontSize: '11px',
                  fontWeight: 600,
                  outline: 'none',
                  cursor: 'pointer',
                }}
              >
                <option value="alert" style={{ background: '#0c141d', color: '#fff' }}>Criticidade / Alerta</option>
                <option value="cpu" style={{ background: '#0c141d', color: '#fff' }}>CPU (%)</option>
                <option value="ram" style={{ background: '#0c141d', color: '#fff' }}>Memória RAM (%)</option>
                <option value="uptime" style={{ background: '#0c141d', color: '#fff' }}>Uptime</option>
                <option value="name" style={{ background: '#0c141d', color: '#fff' }}>Hostname (A-Z)</option>
              </select>

              {/* Botão Alternar Crescente / Decrescente */}
              <button
                type="button"
                onClick={() => setSortAsc(!sortAsc)}
                title={sortAsc ? 'Ordem Crescente' : 'Ordem Decrescente'}
                style={{
                  width: 22,
                  height: 22,
                  borderRadius: 4,
                  backgroundColor: 'rgba(255, 255, 255, 0.05)',
                  border: 'none',
                  color: '#38bdf8',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  cursor: 'pointer',
                  padding: 0,
                  outline: 'none',
                }}
              >
                <Icon name={sortAsc ? 'arrow-up' : 'arrow-down'} size="sm" />
              </button>
            </div>
          </div>
        </div>

        {/* ═══════════════════════════════════════════════════════════════
            ÁREA 2: CORPO ROLÁVEL COM A LISTA DE CARDS DE HOSTS ESXi
            ═══════════════════════════════════════════════════════════════ */}
        <div
          style={{
            flex: 1,
            overflowY: 'auto',
            padding: '16px 20px',
            display: 'flex',
            flexDirection: 'column',
            boxSizing: 'border-box',
          }}
        >
          {filteredHosts.length === 0 ? (
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                height: 160,
                color: 'rgba(255, 255, 255, 0.45)',
                fontSize: '13px',
                fontStyle: 'italic',
              }}
            >
              Nenhum host encontrado com os filtros aplicados.
            </div>
          ) : (
            filteredHosts.map((host) => {
              // Barra vertical na borda esquerda refletindo o pior estado daquele host
              const worstStatusColor = !host.isOnline
                ? '#F2495C'
                : host.hasAlert
                ? host.alertColor || '#F2495C'
                : '#10b981';

              // Textos formatados de CPU e RAM
              const cpuGhzText = host.cpuGhzUsed !== undefined
                ? (host.cpuGhzTotal ? `${host.cpuGhzUsed.toFixed(1)} / ${host.cpuGhzTotal.toFixed(1)} GHz` : `${host.cpuGhzUsed.toFixed(1)} GHz`)
                : (host.cpuPctText || '—');

              const ramGibText = host.ramGibUsed !== undefined
                ? (host.ramGibTotal ? `${host.ramGibUsed.toFixed(1)} / ${host.ramGibTotal.toFixed(0)} GiB` : `${host.ramGibUsed.toFixed(1)} GiB`)
                : (host.ramPctText || '—');

              const hostUrl = host.hostUrl || `/d/esxi-detalhe?var-host=${encodeURIComponent(host.hostName)}`;

              return (
                <div
                  key={host.hostName}
                  style={{
                    backgroundColor: '#101924',
                    border: '1px solid rgba(255, 255, 255, 0.07)',
                    borderRadius: 10,
                    padding: 14,
                    marginBottom: 12,
                    borderLeft: `4px solid ${worstStatusColor}`,
                    transition: 'all 0.2s ease',
                    boxSizing: 'border-box',
                  }}
                >
                  {/* ─── Linha 1 do Card do Host: Cabeçalho em 1 Única Linha ─── */}
                  <div
                    style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      marginBottom: 12,
                      paddingBottom: 8,
                      borderBottom: '1px solid rgba(255, 255, 255, 0.06)',
                    }}
                  >
                    {/* Grupo Esquerdo/Central (Hostname, Status Badge e Uptime na mesma linha) */}
                    <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0, flex: 1 }}>
                      <span
                        style={{
                          fontSize: '14px',
                          fontWeight: 700,
                          color: '#f8fafc',
                          whiteSpace: 'nowrap',
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                        }}
                        title={host.hostName}
                      >
                        {host.hostName}
                      </span>

                      {/* Badge de Status Up/Down */}
                      <span
                        style={{
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: 5,
                          padding: '2px 8px',
                          borderRadius: 99,
                          fontSize: '11px',
                          fontWeight: 700,
                          textTransform: 'uppercase',
                          backgroundColor: `color-mix(in srgb, ${host.statusColor} 15%, transparent)`,
                          border: `1px solid color-mix(in srgb, ${host.statusColor} 40%, transparent)`,
                          color: host.statusColor,
                          flexShrink: 0,
                        }}
                      >
                        <span
                          style={{
                            width: 6,
                            height: 6,
                            borderRadius: '50%',
                            backgroundColor: host.statusColor,
                            boxShadow: `0 0 6px ${host.statusColor}`,
                          }}
                        />
                        {host.statusText}
                      </span>

                      {/* Uptime em texto secundário */}
                      <span
                        style={{
                          fontSize: '12px',
                          color: '#94a3b8',
                          whiteSpace: 'nowrap',
                          flexShrink: 0,
                        }}
                      >
                        Uptime: {host.uptimeFormatted}
                      </span>
                    </div>

                    {/* Canto Direito: Botão de Redirecionamento (Analisar Host ↗) */}
                    <a
                      href={hostUrl}
                      target="_blank"
                      rel="noreferrer"
                      title={`Abrir Dashboard Individual de ${host.hostName}`}
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 4,
                        padding: '4px 10px',
                        borderRadius: 6,
                        backgroundColor: 'rgba(56, 189, 248, 0.08)',
                        border: '1px solid rgba(56, 189, 248, 0.22)',
                        color: '#38bdf8',
                        textDecoration: 'none',
                        fontSize: '11px',
                        fontWeight: 600,
                        cursor: 'pointer',
                        transition: 'all 0.18s ease',
                        flexShrink: 0,
                      }}
                      onMouseEnter={(e) => {
                        e.currentTarget.style.backgroundColor = 'rgba(56, 189, 248, 0.18)';
                        e.currentTarget.style.borderColor = 'rgba(56, 189, 248, 0.45)';
                      }}
                      onMouseLeave={(e) => {
                        e.currentTarget.style.backgroundColor = 'rgba(56, 189, 248, 0.08)';
                        e.currentTarget.style.borderColor = 'rgba(56, 189, 248, 0.22)';
                      }}
                    >
                      Analisar Host ↗
                    </a>
                  </div>

                  {/* ─── Linha 2 do Card do Host: Bloco de CPU (Gauge + Time Series de GHz) ─── */}
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: 16,
                      height: 74,
                      marginBottom: 10,
                    }}
                  >
                    <HostArcGauge
                      pct={host.cpuPct}
                      color={host.cpuColor}
                      label="CPU"
                      subText={cpuGhzText}
                    />
                    <HostTimeSeriesCanvas
                      points={host.cpuHistory}
                      color={host.cpuColor}
                      unit={host.cpuGhzUsed !== undefined ? 'GHz' : '%'}
                      pct={host.cpuPct}
                      metricLabel="CPU"
                      hostName={host.hostName}
                      timeRange={data?.timeRange}
                    />
                  </div>

                  {/* ─── Linha 3 do Card do Host: Bloco de Memória RAM (Gauge + Time Series de RAM) ─── */}
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: 16,
                      height: 74,
                    }}
                  >
                    <HostArcGauge
                      pct={host.ramPct}
                      color={host.ramColor}
                      label="RAM"
                      subText={ramGibText}
                    />
                    <HostTimeSeriesCanvas
                      points={host.ramHistory}
                      color={host.ramColor}
                      unit={host.ramGibUsed !== undefined ? 'GiB' : '%'}
                      pct={host.ramPct}
                      metricLabel="RAM"
                      hostName={host.hostName}
                      timeRange={data?.timeRange}
                    />
                  </div>
                </div>
              );
            })
          )}
        </div>

        {/* ═══════════════════════════════════════════════════════════════
            ÁREA 3: RODAPÉ FIXO DO POP-UP COM EIXO X ÚNICO
            (position: sticky; bottom: 0; z-index: 30; background: #0c141d)
            ═══════════════════════════════════════════════════════════════ */}
        <div
          style={{
            position: 'sticky',
            bottom: 0,
            zIndex: 30,
            backgroundColor: '#0c141d',
            borderTop: '1px solid rgba(255, 255, 255, 0.08)',
            boxShadow: '0 -4px 16px rgba(0, 0, 0, 0.45)',
            padding: '8px 20px 10px 20px',
            boxSizing: 'border-box',
            flexShrink: 0,
          }}
        >
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              padding: '0 14px', // Alinhamento idêntico ao padding horizontal interno dos cards de host (14px)
              boxSizing: 'border-box',
            }}
          >
            {/* Espaçador à esquerda de 171px (155px gauge + 16px gap) */}
            <div
              style={{
                width: 171,
                flexShrink: 0,
                display: 'flex',
                alignItems: 'center',
                gap: 6,
                paddingRight: 6,
                boxSizing: 'border-box',
              }}
            >
              <Icon name="clock-nine" size="sm" style={{ color: 'rgba(255, 255, 255, 0.45)' }} />
              <span
                style={{
                  fontSize: '10.5px',
                  fontWeight: 600,
                  color: 'rgba(255, 255, 255, 0.45)',
                  textTransform: 'uppercase',
                  letterSpacing: '0.04em',
                  whiteSpace: 'nowrap',
                }}
              >
                Eixo X (Tempo)
              </span>
            </div>

            {/* Régua Única do Eixo X na largura restante */}
            <div
              style={{
                flex: 1,
                position: 'relative',
                height: 24,
                padding: '0 4px', // Alinhamento exato com o padLeft/padRight (4px) dos gráficos Time Series Canvas
                boxSizing: 'border-box',
              }}
            >
              {/* Linha horizontal base do eixo */}
              <div
                style={{
                  position: 'absolute',
                  top: 0,
                  left: 4,
                  right: 4,
                  height: 1,
                  backgroundColor: 'rgba(255, 255, 255, 0.14)',
                }}
              />

              {/* Tiques e horários formatados em HH:mm */}
              {rulerTicks.map((tick, idx) => {
                const isFirst = idx === 0;
                const isLast = idx === rulerTicks.length - 1;
                const transform = isFirst ? 'none' : isLast ? 'translateX(-100%)' : 'translateX(-50%)';

                return (
                  <div
                    key={`${tick.time}-${idx}`}
                    style={{
                      position: 'absolute',
                      left: `${tick.pct}%`,
                      top: 0,
                      display: 'flex',
                      flexDirection: 'column',
                      alignItems: isFirst ? 'flex-start' : isLast ? 'flex-end' : 'center',
                      transform,
                    }}
                  >
                    {/* Notch vertical indicador */}
                    <div
                      style={{
                        width: 1,
                        height: 5,
                        backgroundColor: 'rgba(255, 255, 255, 0.3)',
                        marginBottom: 3,
                        alignSelf: isFirst ? 'flex-start' : isLast ? 'flex-end' : 'center',
                      }}
                    />
                    {/* Rótulo HH:mm */}
                    <span
                      style={{
                        fontSize: '10.5px',
                        fontWeight: 600,
                        color: '#94a3b8',
                        lineHeight: 1,
                        whiteSpace: 'nowrap',
                      }}
                    >
                      {tick.label}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      </div>
    </>
  );

  return ReactDOM.createPortal(drawerContent, document.body);
};

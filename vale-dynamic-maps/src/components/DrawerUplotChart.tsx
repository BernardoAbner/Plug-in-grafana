import React, { useEffect, useMemo, useRef, useState } from 'react';
import uPlot from 'uplot';
import 'uplot/dist/uPlot.min.css';
import { TopologyThemeTokens } from '../theme/tokens';
import {
  buildAlignedDataWithGaps,
  findClosestTimeIndex,
  TimeValuePoint,
} from '../utils/uplotGapEngine';

export interface DrawerChartSeries {
  label: string;
  color: string;
  points: TimeValuePoint[];
  fillOpacity?: number;
  stepped?: boolean;
}

interface DrawerUplotChartProps {
  title: string;
  unitLabel?: string;
  series: DrawerChartSeries[];
  tokens: TopologyThemeTokens;
  height?: number;
  minY?: number;
  maxY?: number;
  formatValue?: (val: number) => string;
}

function hexToRgba(hex: string, alpha: number): string {
  const clean = hex.trim().replace('#', '');
  if (clean.length === 3) {
    const r = parseInt(clean[0] + clean[0], 16);
    const g = parseInt(clean[1] + clean[1], 16);
    const b = parseInt(clean[2] + clean[2], 16);
    return `rgba(${r}, ${g}, ${b}, ${alpha})`;
  }
  if (clean.length === 6) {
    const r = parseInt(clean.slice(0, 2), 16);
    const g = parseInt(clean.slice(2, 4), 16);
    const b = parseInt(clean.slice(4, 6), 16);
    return `rgba(${r}, ${g}, ${b}, ${alpha})`;
  }
  return hex;
}

function formatAxisTime(sec: number, spanSec: number): string {
  const d = new Date(sec * 1000);
  const pad = (n: number) => String(n).padStart(2, '0');
  if (spanSec > 86_400) {
    return `${pad(d.getDate())}/${pad(d.getMonth() + 1)} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function formatHoverStamp(sec: number): string {
  const d = new Date(sec * 1000);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

const MONO_FONT = 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';

export const DrawerUplotChart: React.FC<DrawerUplotChartProps> = ({
  title,
  unitLabel,
  series,
  tokens,
  height = 112,
  minY,
  maxY,
  formatValue = (v) => v.toFixed(1),
}) => {
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const plotHostRef = useRef<HTMLDivElement | null>(null);
  const uplotRef = useRef<uPlot | null>(null);
  const [width, setWidth] = useState(340);
  const [hoverIndex, setHoverIndex] = useState<number | null>(null);

  const nonEmptySeries = useMemo(
    () => series.filter((s) => s.points && s.points.some((p) => p.value !== null)),
    [series]
  );

  const alignedData = useMemo(
    () => buildAlignedDataWithGaps(nonEmptySeries.map((s) => s.points), 'auto'),
    [nonEmptySeries]
  );

  useEffect(() => {
    const el = wrapRef.current;
    if (!el || typeof ResizeObserver === 'undefined') {
      return;
    }
    const ro = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const w = Math.floor(entry.contentRect.width);
        if (w > 80) {
          setWidth(w);
        }
      }
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    const host = plotHostRef.current;
    if (!host) {
      return;
    }
    uplotRef.current?.destroy();
    uplotRef.current = null;

    const timesSec = alignedData[0] ?? [];
    if (timesSec.length < 2 || nonEmptySeries.length === 0 || width <= 0) {
      return;
    }

    const spanSec = Math.max(60, timesSec[timesSec.length - 1] - timesSec[0]);
    const axisColor = tokens.textMuted;
    const gridColor =
      tokens.mode === 'dark' ? 'rgba(255, 255, 255, 0.06)' : 'rgba(15, 23, 42, 0.07)';

    const uSeries: uPlot.Series[] = [
      {},
      ...nonEmptySeries.map((s) => {
        const fillAlpha = s.fillOpacity ?? 0.2;
        const paths = s.stepped
          ? uPlot.paths?.stepped?.({ align: 1 })
          : uPlot.paths?.spline?.() ?? uPlot.paths?.linear?.();

        return {
          label: s.label,
          stroke: s.color,
          width: 1.85,
          spanGaps: false, // Obrigatório: respeita os nulls injetados por buildAlignedDataWithGaps!
          paths,
          points: { show: false },
          fill: (u: uPlot) => {
            if (fillAlpha <= 0) {
              return 'rgba(0,0,0,0)';
            }
            try {
              const grad = u.ctx.createLinearGradient(0, u.bbox.top, 0, u.bbox.top + u.bbox.height);
              grad.addColorStop(0, hexToRgba(s.color, fillAlpha));
              grad.addColorStop(1, hexToRgba(s.color, 0.01));
              return grad;
            } catch {
              return hexToRgba(s.color, fillAlpha * 0.5);
            }
          },
        } satisfies uPlot.Series;
      }),
    ];

    const opts: uPlot.Options = {
      width,
      height,
      padding: [6, 8, 0, 4],
      series: uSeries,
      legend: { show: false },
      cursor: {
        x: true,
        y: false,
        drag: { x: false, y: false, setScale: false },
      },
      scales: {
        x: { time: true },
        y: {
          range: (_u, dMin, dMax) => {
            const lo = minY !== undefined ? minY : dMin != null && Number.isFinite(dMin) ? Math.min(0, dMin) : 0;
            const rawHi = dMax != null && Number.isFinite(dMax) ? dMax : 1;
            const hi =
              maxY !== undefined
                ? Math.max(maxY, rawHi)
                : rawHi <= lo
                ? lo + 1
                : rawHi + (rawHi - lo) * 0.12;
            return [lo, hi];
          },
        },
      },
      axes: [
        {
          stroke: axisColor,
          size: 20,
          space: 64,
          font: `10px ${MONO_FONT}`,
          grid: { show: true, stroke: gridColor, width: 1 },
          ticks: { show: false },
          values: (_u, splits) => splits.map((s) => formatAxisTime(s, spanSec)),
        },
        {
          stroke: axisColor,
          size: 44,
          space: 26,
          font: `10px ${MONO_FONT}`,
          grid: { show: true, stroke: gridColor, width: 1 },
          ticks: { show: false },
          values: (_u, splits) => splits.map((v) => formatValue(v)),
        },
      ],
      hooks: {
        setCursor: [
          (u) => {
            const idx = u.cursor.idx;
            if (idx === null || idx === undefined) {
              setHoverIndex(null);
            } else {
              setHoverIndex(idx);
            }
          },
        ],
      },
    };

    const instance = new uPlot(opts, alignedData, host);
    uplotRef.current = instance;

    return () => {
      instance.destroy();
      uplotRef.current = null;
    };
  }, [alignedData, nonEmptySeries, width, height, tokens, minY, maxY, formatValue]);

  const timesSec = alignedData[0] ?? [];
  const activeIdx =
    hoverIndex !== null && hoverIndex >= 0 && hoverIndex < timesSec.length
      ? hoverIndex
      : timesSec.length > 0
      ? timesSec.length - 1
      : -1;

  return (
    <div
      ref={wrapRef}
      onMouseLeave={() => setHoverIndex(null)}
      onMouseMove={(e) => {
        const u = uplotRef.current;
        if (!u || timesSec.length === 0) {
          return;
        }
        const rect = u.over.getBoundingClientRect();
        const relX = e.clientX - rect.left;
        if (relX >= 0 && relX <= rect.width) {
          const valX = u.posToVal(relX, 'x');
          const closest = findClosestTimeIndex(timesSec, valX);
          if (closest >= 0) {
            setHoverIndex(closest);
          }
        }
      }}
      style={{
        padding: '8px 10px 6px',
        borderRadius: 8,
        background: tokens.surfaceBg,
        border: `1px solid ${tokens.surfaceBorder}`,
        display: 'flex',
        flexDirection: 'column',
        gap: 4,
      }}
    >
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 8,
          flexWrap: 'wrap',
        }}
      >
        <span style={{ fontSize: 11, fontWeight: 700, color: tokens.textPrimary }}>
          {title}
          {unitLabel ? (
            <span style={{ color: tokens.textMuted, fontWeight: 600 }}> ({unitLabel})</span>
          ) : null}
        </span>

        {activeIdx >= 0 && nonEmptySeries.length > 0 && (
          <div
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 8,
              fontSize: 10.5,
              fontFamily: MONO_FONT,
              fontVariantNumeric: 'tabular-nums',
            }}
          >
            {hoverIndex !== null && (
              <span style={{ color: tokens.textMuted }}>{formatHoverStamp(timesSec[activeIdx])}</span>
            )}
            {nonEmptySeries.map((s, sIdx) => {
              const col = alignedData[sIdx + 1] as Array<number | null> | undefined;
              const v = col?.[activeIdx];
              return (
                <span
                  key={s.label}
                  style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontWeight: 700 }}
                >
                  <span
                    style={{
                      width: 7,
                      height: 7,
                      borderRadius: 99,
                      background: s.color,
                      display: 'inline-block',
                    }}
                  />
                  <span style={{ color: tokens.textSecondary }}>{s.label}:</span>
                  <span style={{ color: tokens.textPrimary }}>
                    {v !== null && v !== undefined ? formatValue(v) : 'GAP'}
                  </span>
                </span>
              );
            })}
          </div>
        )}
      </div>

      {nonEmptySeries.length === 0 || timesSec.length < 2 ? (
        <div
          style={{
            height: 64,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            fontSize: 11,
            color: tokens.textMuted,
          }}
        >
          Sem série histórica disponível nesta janela de tempo.
        </div>
      ) : (
        <div ref={plotHostRef} style={{ width: '100%', minHeight: height }} />
      )}
    </div>
  );
};

import type uPlot from 'uplot';

export type DisconnectThresholdMode = 'auto' | '1m' | '2m' | '5m' | '15m' | '30m' | '1h' | 'never';

export interface TimeValuePoint {
  timeMs: number;
  value: number | null;
}

/**
 * Calcula o intervalo típico de coleta (em ms) usando a mediana dos deltas positivos consecutivos.
 * Imune a longos períodos offline (padrão vale-grafana-standards 2.3).
 */
export function estimateTypicalStepMs(timesMs: number[]): number {
  if (!timesMs || timesMs.length < 2) {
    return 60_000;
  }
  const deltas: number[] = [];
  for (let i = 1; i < timesMs.length; i++) {
    const dt = timesMs[i] - timesMs[i - 1];
    if (dt > 0) {
      deltas.push(dt);
    }
  }
  if (deltas.length === 0) {
    return 60_000;
  }
  deltas.sort((a, b) => a - b);
  const mid = Math.floor(deltas.length / 2);
  const median =
    deltas.length % 2 !== 0 ? deltas[mid] : (deltas[mid - 1] + deltas[mid]) / 2;
  return Math.max(median, 1_000);
}

/**
 * Resolve o limite máximo de tempo sem dados antes de quebrar a linha do uPlot com `null`.
 */
export function resolveDisconnectThresholdMs(
  typicalStepMs: number,
  mode: DisconnectThresholdMode = 'auto'
): number {
  switch (mode) {
    case '1m':
      return 60_000;
    case '2m':
      return 120_000;
    case '5m':
      return 300_000;
    case '15m':
      return 900_000;
    case '30m':
      return 1_800_000;
    case '1h':
      return 3_600_000;
    case 'never':
      return Number.POSITIVE_INFINITY;
    case 'auto':
    default:
      return Math.max(typicalStepMs * 3.5, 120_000);
  }
}

/**
 * Constrói `uPlot.AlignedData` ([x_sec, y1, y2, ...]) injetando pontos `null` explícitos
 * sempre que o Zabbix omitir amostras em períodos offline (`dt > maxGapMs`) e alinhando
 * múltiplas séries em uma régua temporal única ordenada.
 */
export function buildAlignedDataWithGaps(
  seriesList: TimeValuePoint[][],
  disconnectMode: DisconnectThresholdMode = 'auto'
): uPlot.AlignedData {
  if (!seriesList || seriesList.length === 0) {
    return [[]];
  }

  const processed = seriesList.map((points) => {
    const sorted = [...points]
      .filter((p) => Number.isFinite(p.timeMs))
      .sort((a, b) => a.timeMs - b.timeMs);

    // Deduplica timestamps idênticos mantendo o último valor
    const deduped: TimeValuePoint[] = [];
    for (const pt of sorted) {
      if (deduped.length > 0 && deduped[deduped.length - 1].timeMs === pt.timeMs) {
        deduped[deduped.length - 1] = pt;
      } else {
        deduped.push(pt);
      }
    }

    const rawTimes = deduped.map((p) => p.timeMs);
    const stepMs = estimateTypicalStepMs(rawTimes);
    const maxGapMs = resolveDisconnectThresholdMs(stepMs, disconnectMode);

    const map = new Map<number, number | null>();
    for (let i = 0; i < deduped.length; i++) {
      const t = deduped[i].timeMs;
      const rawV = deduped[i].value;
      const v = rawV === null || rawV === undefined || Number.isNaN(rawV) ? null : Number(rawV);
      map.set(t, v);

      if (disconnectMode !== 'never' && i + 1 < deduped.length) {
        const nextT = deduped[i + 1].timeMs;
        const dt = nextT - t;
        if (dt > maxGapMs) {
          const offset = Math.min(stepMs, Math.max(1, Math.floor(dt * 0.2)));
          const gapStart = t + offset;
          map.set(gapStart, null);
          if (dt > stepMs * 2) {
            const gapEnd = nextT - offset;
            if (gapEnd > gapStart && gapEnd < nextT) {
              map.set(gapEnd, null);
            }
          }
        }
      }
    }

    return { map, stepMs, maxGapMs };
  });

  // Fast-path para série única
  if (processed.length === 1) {
    const entries = Array.from(processed[0].map.entries()).sort((a, b) => a[0] - b[0]);
    return [
      entries.map(([t]) => t / 1000),
      entries.map(([, v]) => v),
    ];
  }

  // União ordenada de todos os timestamps em ms
  const unifiedSet = new Set<number>();
  for (const p of processed) {
    for (const t of p.map.keys()) {
      unifiedSet.add(t);
    }
  }
  const unifiedTimes = Array.from(unifiedSet).sort((a, b) => a - b);

  const alignedSeries: Array<Array<number | null>> = processed.map((p) =>
    unifiedTimes.map((t) => (p.map.has(t) ? p.map.get(t)! : null))
  );

  return [unifiedTimes.map((t) => t / 1000), ...alignedSeries];
}

/**
 * Busca binária O(log N) do índice temporal mais próximo para tooltip/crosshair.
 */
export function findClosestTimeIndex(timesSec: ArrayLike<number>, targetSec: number): number {
  const n = timesSec.length;
  if (n === 0) {
    return -1;
  }
  let lo = 0;
  let hi = n - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (timesSec[mid] < targetSec) {
      lo = mid + 1;
    } else {
      hi = mid;
    }
  }
  if (lo > 0 && Math.abs(timesSec[lo - 1] - targetSec) <= Math.abs(timesSec[lo] - targetSec)) {
    return lo - 1;
  }
  return lo;
}

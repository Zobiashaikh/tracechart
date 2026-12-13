import type { Candle, Outcome, OutcomeKind, Update } from './types';

export interface Series {
  readonly intervalMs: number;
  /** Sorted by time, one candle per bucket. */
  candles: Candle[];
}

export function createSeries(intervalMs: number): Series {
  if (!Number.isInteger(intervalMs) || intervalMs <= 0) throw new Error('intervalMs must be a positive integer');
  return { intervalMs, candles: [] };
}

export const bucketStart = (time: number, intervalMs: number): number => Math.floor(time / intervalMs) * intervalMs;

/** Index of the first candle at or after `time`. */
export function lowerBound(candles: readonly Candle[], time: number): number {
  let low = 0;
  let high = candles.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (candles[middle].time < time) low = middle + 1;
    else high = middle;
  }
  return low;
}

const WARNINGS: ReadonlySet<OutcomeKind> = new Set([
  'duplicate',
  'out_of_order',
  'discontinuity',
  'invalid',
  'disconnect',
]);

const outcome = (kind: OutcomeKind, time: number, missing?: number): Outcome => ({
  kind,
  severity: WARNINGS.has(kind) ? 'warning' : 'info',
  time,
  ...(missing === undefined ? {} : { missing }),
});

function isValidCandle({ time, open, high, low, close }: Candle): boolean {
  return (
    [time, open, high, low, close].every(Number.isFinite) &&
    high >= Math.max(open, close, low) &&
    low <= Math.min(open, close)
  );
}

const sameData = (a: Candle, b: Candle): boolean =>
  a.open === b.open && a.high === b.high && a.low === b.low && a.close === b.close;

/** The ONE place where every feed decision is made. */
export function ingest(series: Series, update: Update): Outcome {
  if (update.kind === 'disconnect' || update.kind === 'reconnect') return outcome(update.kind, update.time);

  const { candles, intervalMs } = series;
  const latest = candles[candles.length - 1];

  if ((update.kind === 'candle' || update.kind === 'backfill') && !isValidCandle(update.candle)) {
    return outcome('invalid', update.candle.time);
  }
  if (update.kind === 'tick' && !(Number.isFinite(update.time) && Number.isFinite(update.price))) {
    return outcome('invalid', update.time);
  }

  const time = bucketStart(update.kind === 'tick' ? update.time : update.candle.time, intervalMs);

  if (update.kind === 'backfill' && latest && time <= latest.time) {
    const index = lowerBound(candles, time);
    const stored = candles[index];
    const next = { ...update.candle, time };
    if (stored.time !== time) {
      candles.splice(index, 0, next);
      return outcome('backfilled', time);
    }
    // The newest candle may already hold live prices that history has not seen yet.
    if (stored === latest) {
      next.high = Math.max(next.high, stored.high);
      next.low = Math.min(next.low, stored.low);
    }
    if (sameData(stored, next)) return outcome('unchanged', time);
    candles[index] = next;
    return outcome('backfilled', time);
  }

  if (latest && time < latest.time) {
    const stored = candles[lowerBound(candles, time)];
    const isCopy = update.kind === 'candle' && stored.time === time && sameData(stored, update.candle);
    return outcome(isCopy ? 'duplicate' : 'out_of_order', time);
  }

  if (latest && time === latest.time) {
    if (update.kind === 'tick') {
      // Ticks in one bucket are ordered by arrival: the newest one is the close.
      if (update.price === latest.close) return outcome('repeated_price', time);
      candles[candles.length - 1] = {
        time,
        open: latest.open,
        high: Math.max(latest.high, update.price),
        low: Math.min(latest.low, update.price),
        close: update.price,
      };
    } else {
      if (sameData(latest, update.candle)) return outcome('duplicate', time);
      candles[candles.length - 1] = { ...update.candle, time };
    }
    return outcome('revised', time);
  }

  if (update.kind === 'tick') {
    const { price } = update;
    candles.push({ time, open: price, high: price, low: price, close: price });
  } else {
    candles.push({ ...update.candle, time });
  }

  const missing = latest ? (time - latest.time) / intervalMs - 1 : 0;
  return missing > 0 ? outcome('discontinuity', time, missing) : outcome('accepted', time);
}

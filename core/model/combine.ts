import { bucketStart, lowerBound } from './series';
import type { Candle } from './types';

export const MINUTE = 60_000;
export const TIMEFRAMES = {
  '1m': MINUTE,
  '5m': 5 * MINUTE,
  '15m': 15 * MINUTE,
  '1h': 60 * MINUTE,
  '1D': 1440 * MINUTE,
} as const;

/** Like combineCandles, but drops a first bucket that starts before the data does: its open and range would be wrong. */
export function combineComplete(candles: readonly Candle[], intervalMs: number): Candle[] {
  const combined = combineCandles(candles, intervalMs);
  return combined.length > 1 && candles[0].time !== combined[0].time ? combined.slice(1) : combined;
}

/** Combines sorted smaller candles into bigger ones (days are UTC days). Empty buckets stay empty. */
export function combineCandles(candles: readonly Candle[], intervalMs: number): Candle[] {
  const result: Candle[] = [];
  for (const candle of candles) {
    const time = bucketStart(candle.time, intervalMs);
    const current = result[result.length - 1];
    if (current && current.time === time) {
      current.high = Math.max(current.high, candle.high);
      current.low = Math.min(current.low, candle.low);
      current.close = candle.close;
    } else {
      result.push({ ...candle, time });
    }
  }
  return result;
}

/** The provider's bar for a bucket, brought up to date by newer 1-minute data for the same bucket. */
export function mergeBar(provider: Candle, combined: Candle): Candle {
  if (provider.time !== combined.time) return combined;
  return {
    time: provider.time,
    open: provider.open, // the provider saw the whole bucket from its start
    high: Math.max(provider.high, combined.high),
    low: Math.min(provider.low, combined.low),
    close: combined.close, // the live data is newer
  };
}

/**
 * Real 1h or 1D history from the provider, with its newest bar (and any newer ones) kept up to
 * date from the 1-minute candles. Without provider bars this is the combined-from-minutes view.
 */
export function joinProvider(provider: readonly Candle[], minutes: readonly Candle[], intervalMs: number): Candle[] {
  const last = provider[provider.length - 1];
  if (!last) return combineComplete(minutes, intervalMs);
  const recent = combineCandles(minutes.slice(lowerBound(minutes, last.time)), intervalMs);
  const cut = recent[0]?.time ?? Infinity;
  return [...provider.filter((candle) => candle.time < cut), ...recent.map((bucket) => mergeBar(last, bucket))];
}

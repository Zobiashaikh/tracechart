import { bucketStart } from './series';
import type { Candle } from './types';

export const MINUTE = 60_000;
export const TIMEFRAMES = {
  '1m': MINUTE,
  '5m': 5 * MINUTE,
  '15m': 15 * MINUTE,
  '1h': 60 * MINUTE,
  '1D': 1440 * MINUTE,
} as const;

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

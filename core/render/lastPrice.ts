// The last-price line: pure geometry, so it can be tested and ported.
import type { Candle } from '../model/types';

export interface LastPriceLine {
  price: number;
  /** Where to draw, kept inside the plot even when the price is off-screen. */
  y: number;
  /** True when the newest close is at or above the previous bar's close. */
  up: boolean;
  /** Tag text: an arrow plus the price, so colour is never the only clue. */
  text: string;
}

/**
 * The newest close of the whole series (not just the visible part).
 * With a single bar, it is compared with that bar's open.
 */
export function lastPriceLine(
  candles: readonly Candle[],
  toY: (price: number) => number,
  plotHeight: number,
  decimals = 2,
): LastPriceLine | null {
  const last = candles[candles.length - 1];
  if (!last || !Number.isFinite(last.close)) return null;
  const previous = candles.length > 1 ? candles[candles.length - 2].close : last.open;
  const up = last.close >= previous;
  const y = Math.min(Math.max(toY(last.close), 0), plotHeight);
  return { price: last.close, y: Number.isFinite(y) ? y : 0, up, text: `${up ? '▲' : '▼'} ${last.close.toFixed(decimals)}` };
}

// "1s live": bars built from when each price reached our server, because feed timestamps are minute-rounded.
import { createSeries, ingest } from './series';
import type { Candle } from './types';

export const ARRIVAL_MS = 1000;
export const ARRIVAL_LIMIT = 600;
/** Bars shown at once in the 1s view: 70 to 90, so each bar keeps at least 4.5 px of width. */
export function arrivalVisible(plotWidth: number) {
  return Math.max(40, Math.min(90, Math.floor(plotWidth / 4.5)));
}
/** A new bar opens at the previous close when that bar is at most this old. */
export const ARRIVAL_JOIN_MS = 5000;
export const ARRIVAL_NOTE =
  '1s live: built from the time each price reached our server, starting with the last 2 minutes our server saw. Not exchange time.';

/** Its own series: never mixed with the 1-minute data and never part of Trust Trace. */
export function createArrivalSeries(limit = ARRIVAL_LIMIT) {
  const series = createSeries(ARRIVAL_MS);
  return {
    /** Sorted 1-second bars. Seconds with no price have no bar: nothing is invented. */
    get candles(): readonly Candle[] {
      return series.candles;
    },
    /** Returns true when the bars changed. */
    push(price: number, atMs: number): boolean {
      const before = series.candles.at(-1);
      const { kind } = ingest(series, { kind: 'tick', time: atMs, price });
      const last = series.candles.at(-1);
      // A new second continues from the previous close, like a normal candle chart (no gaps between bodies).
      // After a longer quiet spell the bar keeps its own first price. Empty seconds still get no bar.
      if (before && last && last !== before && last.time > before.time && last.time - before.time <= ARRIVAL_JOIN_MS) {
        series.candles[series.candles.length - 1] = {
          ...last,
          open: before.close,
          high: Math.max(last.high, before.close),
          low: Math.min(last.low, before.close),
        };
      }
      if (series.candles.length > limit) series.candles.splice(0, series.candles.length - limit);
      return kind === 'accepted' || kind === 'revised' || kind === 'discontinuity';
    },
  };
}

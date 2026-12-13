// "1s live": bars built from when each price reached our server, because feed timestamps are minute-rounded.
import { createSeries, ingest } from './series';
import type { Candle } from './types';

export const ARRIVAL_MS = 1000;
export const ARRIVAL_LIMIT = 600;
export const ARRIVAL_VISIBLE = 90;
export const ARRIVAL_NOTE =
  '1s live: built from the time each price reached our server, since you opened this page. Not exchange time.';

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
      const { kind } = ingest(series, { kind: 'tick', time: atMs, price });
      if (series.candles.length > limit) series.candles.splice(0, series.candles.length - limit);
      return kind === 'accepted' || kind === 'revised' || kind === 'discontinuity';
    },
  };
}

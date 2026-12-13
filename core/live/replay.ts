// Replay / chaos demo: synthetic prices plus faults on demand. Pure: the page drives it with a timer.
import type { Candle, Update } from '../model/types';

export type Fault = 'duplicate' | 'out_of_order' | 'gap' | 'disconnect';

export interface ReplayOptions {
  intervalMs?: number;
  /** Simulated time per step: 10 s, so a new candle forms every 6 steps. */
  stepMs?: number;
  /** Steps without data during a simulated disconnect. */
  outageSteps?: number;
  random?: () => number;
}

/**
 * Starts right after `last` (the newest history candle) and only talks to the chart.
 * Event times are simulated times, so markers appear where the replay data is.
 */
export function createReplay(
  chart: { pushUpdate(update: Update): unknown },
  last: Candle,
  { intervalMs = 60_000, stepMs = 10_000, outageSteps = 3, random = Math.random }: ReplayOptions = {},
) {
  let time = last.time + intervalMs;
  let price = last.close;
  let current: Candle = { ...last }; // copy of the chart's newest candle
  let outage = 0;
  let stopped = false;

  const tick = (at: number) => {
    price = Math.round(price * (1 + (random() - 0.5) * 0.0008) * 100) / 100;
    const bucket = Math.floor(at / intervalMs) * intervalMs;
    current =
      bucket === current.time
        ? { ...current, high: Math.max(current.high, price), low: Math.min(current.low, price), close: price }
        : { time: bucket, open: price, high: price, low: price, close: price };
    chart.pushUpdate({ kind: 'tick', time: at, price });
  };

  return {
    /** One synthetic price (call about once a second). */
    step() {
      if (stopped) return;
      if (outage > 0) {
        if (--outage === 0) chart.pushUpdate({ kind: 'reconnect', time });
        return;
      }
      tick(time);
      time += stepMs;
    },
    inject(fault: Fault) {
      if (stopped) return;
      switch (fault) {
        case 'duplicate': // the newest candle, sent again unchanged
          chart.pushUpdate({ kind: 'candle', candle: { ...current } });
          break;
        case 'out_of_order': // a price for two minutes before the newest candle
          chart.pushUpdate({ kind: 'tick', time: current.time - 2 * intervalMs + 1000, price });
          break;
        case 'gap': // skip three whole minutes
          time = current.time + 4 * intervalMs + 1000;
          tick(time);
          time += stepMs;
          break;
        case 'disconnect':
          if (outage > 0) return;
          chart.pushUpdate({ kind: 'disconnect', time });
          outage = outageSteps;
          break;
      }
    },
    /** For the badge and the Agent View: never "live". */
    state: () => (outage > 0 ? 'replay-disconnected' : 'replay'),
    stop() {
      stopped = true;
    },
  };
}

import type { Candle, Update } from '../model/types';
import { backoffDelay } from './backoff';
import type { FeedState, ServerMessage } from './protocol';

export const FRESH_MS = 15_000;

export type Badge = 'LIVE' | 'RECONNECTING' | 'OFFLINE';

export interface SessionChart {
  pushUpdate(update: Update): unknown;
  backfill(candles: readonly Candle[]): void;
  latestTime(): number | undefined;
  /** Feeds the 1s arrival-time view. */
  pushArrival?(price: number, atMs: number): void;
}

export interface SessionOptions {
  chart: SessionChart;
  loadHistory(): Promise<Candle[]>;
  wait(ms: number): Promise<void>;
  now(): number;
  onHistory?(error: string | null): void;
}

type Tick = { time: number; price: number };

/** Decides what the browser does with the connection: ordering, backfill and the status badge. */
export function createLiveSession({ chart, loadHistory, wait, now, onHistory }: SessionOptions) {
  let generation = 0;
  let socketUp = false;
  let failures = 0;
  let feed: FeedState = 'reconnecting';
  let lastTickAt: number | null = null;
  let held: Tick[] | null = []; // ticks waiting for history; null once history is in
  let down = false;
  let wasLive = false;

  const apply = (tick: Tick) => chart.pushUpdate({ kind: 'tick', time: tick.time * 1000, price: tick.price });

  // History already covers minutes before its newest candle, so older held ticks are skipped.
  const release = () => {
    const ticks = held ?? [];
    held = null;
    const newest = chart.latestTime() ?? -Infinity;
    for (const tick of ticks) if (tick.time * 1000 >= newest) apply(tick);
  };

  const markDown = () => {
    lastTickAt = null;
    // Not live yet (for example the server is still connecting): nothing was lost, so no event.
    if (down || !wasLive) return;
    down = true;
    chart.pushUpdate({ kind: 'disconnect', time: now() });
  };
  const markUp = () => {
    if (socketUp && feed === 'live') wasLive = true;
    if (!down || !socketUp || feed !== 'live') return;
    down = false;
    chart.pushUpdate({ kind: 'reconnect', time: now() });
  };

  async function sync(token: number) {
    for (let attempt = 0; token === generation; attempt++) {
      try {
        const candles = await loadHistory();
        if (token !== generation) return; // a newer connection took over: ignore this answer
        chart.backfill(candles);
        release();
        onHistory?.(null);
        return;
      } catch (error) {
        if (token !== generation) return;
        release(); // no history: still show live prices, and keep trying
        onHistory?.(error instanceof Error ? error.message : String(error));
        await wait(backoffDelay(attempt) + 5000);
      }
    }
  }

  return {
    connected(): Promise<void> {
      socketUp = true;
      failures = 0;
      held = [];
      return sync(++generation);
    },
    disconnected() {
      socketUp = false;
      failures++;
      feed = 'reconnecting';
      generation++;
      markDown();
    },
    message(message: ServerMessage) {
      if (message.type === 'tick') {
        lastTickAt = now();
        chart.pushArrival?.(message.price, message.at ?? now());
        if (held) held.push(message);
        else apply(message);
      } else if (message.type === 'recent') {
        if (held) held.push(...message.ticks);
        // Pre-fills the 1s view with the server's last 2 minutes, in arrival order. Ticks without `at`
        // have no arrival time and are skipped; anything older than the newest 1s bar is ignored there.
        for (const tick of message.ticks.filter((t) => t.at !== undefined).sort((a, b) => a.at! - b.at!)) {
          chart.pushArrival?.(tick.price, tick.at!);
        }
      } else if (message.type === 'backfill') {
        chart.backfill(message.candles);
      } else if (message.type === 'status') {
        feed = message.state;
        if (feed === 'live') markUp();
        else markDown();
      }
    },
    /** LIVE only when a tick really arrived in the last 15 seconds. */
    badge(): Badge {
      if (!socketUp) return failures >= 4 ? 'OFFLINE' : 'RECONNECTING';
      if (feed !== 'live') return feed === 'offline' ? 'OFFLINE' : 'RECONNECTING';
      return lastTickAt !== null && now() - lastTickAt <= FRESH_MS ? 'LIVE' : 'OFFLINE';
    },
    stop() {
      generation++;
    },
  };
}

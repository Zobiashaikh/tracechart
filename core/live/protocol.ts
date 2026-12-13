import type { Candle } from '../model/types';

export type FeedState = 'live' | 'reconnecting' | 'offline';

/** What the server knows about its upstream feed. */
export interface FeedStatus {
  state: FeedState;
  /** When the last price arrived (epoch ms), or null. */
  lastTickAt: number | null;
  /** When the feed dropped (epoch ms), most recent last. */
  disconnects: readonly number[];
}

/** Messages from our server to the browser. Tick times are epoch seconds. */
export type ServerMessage =
  /** "at" is when the price reached our server (epoch ms); older servers may not send it. */
  | { type: 'tick'; time: number; price: number; at?: number }
  | { type: 'status'; state: FeedState }
  /** Ticks from the last two minutes, sent once when a browser connects. */
  | { type: 'recent'; ticks: { time: number; price: number; at?: number }[] }
  /** History for the minutes missed while the server was disconnected. */
  | { type: 'backfill'; candles: Candle[] };

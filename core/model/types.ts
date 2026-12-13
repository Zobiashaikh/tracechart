/** One candle. `time` is the start of its bucket, in UTC milliseconds. */
export interface Candle {
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
}

/** Everything that can arrive from a feed. All of it goes through `ingest`. */
export type Update =
  | { kind: 'candle'; candle: Candle }
  | { kind: 'tick'; time: number; price: number }
  /** A candle re-fetched from history. It may fill a hole or correct an older candle. */
  | { kind: 'backfill'; candle: Candle }
  | { kind: 'disconnect'; time: number }
  | { kind: 'reconnect'; time: number };

export type OutcomeKind =
  | 'accepted'
  | 'revised'
  | 'duplicate'
  | 'repeated_price'
  | 'out_of_order'
  | 'discontinuity' // stored, but there is a gap before it
  | 'invalid'
  | 'backfilled' // history filled a hole or corrected a candle
  | 'unchanged' // history agrees with what we already have
  | 'disconnect'
  | 'reconnect';

export interface Outcome {
  kind: OutcomeKind;
  severity: 'info' | 'warning';
  /** Bucket time for data, event time for connection changes. */
  time: number;
  /** Only for discontinuity: how many buckets have no data. */
  missing?: number;
}

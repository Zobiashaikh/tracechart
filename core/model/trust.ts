// Trust Trace: the feed-quality decisions `ingest` already makes, kept as a short list of events.
import type { Outcome, OutcomeKind } from './types';

export const TRUST_KINDS = ['duplicate', 'out_of_order', 'discontinuity', 'disconnect', 'reconnect', 'backfilled'] as const;
export type TrustKind = (typeof TRUST_KINDS)[number];

/** Each kind has its own letter (and its own marker shape), so colour is never the only clue. */
export const TRUST_LETTERS: Record<TrustKind, string> = {
  duplicate: 'D',
  out_of_order: 'O',
  discontinuity: 'G',
  disconnect: 'X',
  reconnect: 'R',
  backfilled: 'B',
};

export const TRUST_NAMES: Record<TrustKind, string> = {
  duplicate: 'Duplicate',
  out_of_order: 'Out of order',
  discontinuity: 'Gap',
  disconnect: 'Disconnect',
  reconnect: 'Reconnect',
  backfilled: 'Backfilled',
};

export const TRUST_LIMIT = 200;

export interface TrustEvent {
  kind: TrustKind;
  letter: string;
  severity: 'info' | 'warning';
  /** Start of the affected span (epoch ms). For a gap, the first missing candle. */
  time: number;
  /** End of the affected span. Equal to `time` for connection events. */
  end: number;
  /** Gaps only: how many candles are missing. */
  missing?: number;
  /** One plain sentence: what happened and what the chart did about it. */
  message: string;
}

export type TrustCounts = Record<TrustKind, number>;

const two = (n: number) => String(n).padStart(2, '0');
const clock = (time: number, seconds = false) => {
  const d = new Date(time);
  return `${two(d.getUTCHours())}:${two(d.getUTCMinutes())}${seconds ? `:${two(d.getUTCSeconds())}` : ''} UTC`;
};

const isTracked = (kind: OutcomeKind): kind is TrustKind => (TRUST_KINDS as readonly string[]).includes(kind);

/** Turns a tracked outcome into an event; null for everything else (accepted, revised...). */
export function toTrustEvent(outcome: Outcome, intervalMs: number): TrustEvent | null {
  const { kind, severity } = outcome;
  if (!isTracked(kind)) return null;
  let time = outcome.time;
  let end = time + intervalMs;
  let message: string;
  switch (kind) {
    case 'duplicate':
      message = `Duplicate candle at ${clock(time)}. Ignored: identical to the stored candle.`;
      break;
    case 'out_of_order':
      message = `Out-of-order update for ${clock(time)}. Ignored: older than latest candle.`;
      break;
    case 'discontinuity': {
      const missing = outcome.missing ?? 1;
      end = time;
      time -= missing * intervalMs;
      const span = missing === 1 ? `1 missing candle at ${clock(time)}` : `${missing} missing candles, ${clock(time)} to ${clock(end - intervalMs)}`;
      message = `Gap: ${span}. Left empty: no candles were invented.`;
      break;
    }
    case 'disconnect':
      end = time;
      message = `Feed disconnected at ${clock(time, true)}. Kept the data shown; waiting to reconnect.`;
      break;
    case 'reconnect':
      end = time;
      message = `Feed reconnected at ${clock(time, true)}. Live updates resumed.`;
      break;
    case 'backfilled':
      message = `Candle for ${clock(time)} filled from history. Added or corrected from the data source.`;
      break;
  }
  return {
    kind,
    letter: TRUST_LETTERS[kind],
    severity,
    time,
    end,
    ...(kind === 'discontinuity' ? { missing: outcome.missing ?? 1 } : {}),
    message,
  };
}

const zero = (): TrustCounts => ({ duplicate: 0, out_of_order: 0, discontinuity: 0, disconnect: 0, reconnect: 0, backfilled: 0 });

/** A bounded list (oldest dropped) plus counters that are not bounded. */
export function createTrustTrace(intervalMs: number, limit = TRUST_LIMIT) {
  let events: TrustEvent[] = [];
  let counts = zero();
  let version = 0;
  return {
    record(outcome: Outcome): TrustEvent | null {
      const event = toTrustEvent(outcome, intervalMs);
      if (!event) return null;
      events.push(event);
      if (events.length > limit) events.splice(0, events.length - limit);
      counts[event.kind]++;
      version++;
      return event;
    },
    /** The live list: do not change it. */
    events: (): readonly TrustEvent[] => events,
    counts: (): TrustCounts => ({ ...counts }),
    /** Goes up on every change, so a panel knows when to redraw. */
    version: () => version,
    clear() {
      events = [];
      counts = zero();
      version++;
    },
  };
}

export type TrustTrace = ReturnType<typeof createTrustTrace>;

/** Quality counters for the events inside [from, to). A gap counts if any part of it is inside. */
export function trustQuality(events: readonly TrustEvent[], from: number, to: number) {
  const inside = (event: TrustEvent) => event.time >= from && event.time < to;
  let duplicatesIgnored = 0;
  let outOfOrderIgnored = 0;
  let gaps = 0;
  let disconnects = 0;
  for (const event of events) {
    if (event.kind === 'duplicate' && inside(event)) duplicatesIgnored++;
    else if (event.kind === 'out_of_order' && inside(event)) outOfOrderIgnored++;
    else if (event.kind === 'disconnect' && inside(event)) disconnects++;
    else if (event.kind === 'discontinuity' && event.time < to && event.end > from) gaps++;
  }
  return { duplicatesIgnored, outOfOrderIgnored, gaps, disconnects };
}

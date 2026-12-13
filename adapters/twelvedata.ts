// Turns Twelve Data's format into the core's format. Another feed gets its own file like this one.
import type { Candle, Update } from '../core/model/types';

/** "2026-12-13 11:28:00" (or "2026-12-13"), requested in UTC. */
const utcMillis = (text: unknown): number => Date.parse(`${String(text).replace(' ', 'T')}${String(text).includes(' ') ? 'Z' : ''}`);

const num = (value: unknown): number => (value === null || value === undefined || value === '' ? NaN : Number(value));

/** REST /time_series response to candles, oldest first. Broken rows are skipped. */
export function parseTimeSeries(body: unknown): Candle[] {
  const data = body as { status?: string; message?: string; values?: Record<string, unknown>[] };
  if (data?.status !== 'ok' || !Array.isArray(data.values)) {
    throw new Error(data?.message ?? 'Unexpected response from Twelve Data');
  }
  return data.values
    .map((row) => ({
      time: utcMillis(row.datetime),
      open: num(row.open),
      high: num(row.high),
      low: num(row.low),
      close: num(row.close),
    }))
    .filter((candle) => Object.values(candle).every(Number.isFinite))
    .sort((a, b) => a.time - b.time);
}

/** WebSocket message to a tick, or null for heartbeats and status messages. */
export function parsePriceMessage(message: unknown): Update | null {
  const data = message as { event?: string; timestamp?: unknown; price?: unknown };
  if (data?.event !== 'price') return null;
  return { kind: 'tick', time: num(data.timestamp) * 1000, price: num(data.price) };
}

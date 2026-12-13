import { parseTimeSeries } from '../adapters/twelvedata';
import type { Candle } from '../core/model/types';

// Enough 1-minute candles for the bigger timeframes (about 3.5 days). Still one API credit.
export const HISTORY_SIZE = 5000;
const CACHE_MS = 60_000;
const ERROR_CACHE_MS = 15_000;

/** Response of GET /api/candles. */
export interface CandleResponse {
  symbol: string;
  interval: string;
  intervalMs: number;
  candles: Candle[];
}

/** Asks Twelve Data for history. The key goes in a header, never in the address. */
export async function fetchCandles(key: string, symbol: string, interval: string, size: number, fetcher: typeof fetch = fetch) {
  const url = new URL('https://api.twelvedata.com/time_series');
  url.search = new URLSearchParams({ symbol, interval, outputsize: String(size), timezone: 'UTC' }).toString();
  const response = await fetcher(url, {
    headers: { Authorization: `apikey ${key}` },
    signal: AbortSignal.timeout(15_000),
  });
  return parseTimeSeries(await response.json());
}

/**
 * One-minute history per symbol, cached so we don't burn API credits.
 * Every other interval is combined from it. A failure is remembered for 15 seconds.
 */
export function createCandleSource(getKey: () => string, fetcher: typeof fetch = fetch, now = Date.now) {
  const cache = new Map<string, { at: number; ttl: number; result: Promise<Candle[]> }>();
  return (symbol: string): Promise<Candle[]> => {
    const hit = cache.get(symbol);
    if (hit && now() - hit.at < hit.ttl) return hit.result;
    const entry = {
      at: now(),
      ttl: CACHE_MS,
      result: Promise.resolve().then(() => fetchCandles(getKey(), symbol, '1min', HISTORY_SIZE, fetcher)),
    };
    entry.result.catch(() => (entry.ttl = ERROR_CACHE_MS));
    cache.set(symbol, entry);
    return entry.result;
  };
}

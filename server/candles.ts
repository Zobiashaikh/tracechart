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
  /** "provider": Twelve Data's own series for this interval; "combined": built from 1-minute candles. */
  source: 'provider' | 'combined';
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

/** Twelve Data's own 1h and 1day series: 500 bars each, so 1D shows real daily history. */
export const NATIVE_SIZE = 500;
export const NATIVE_CACHE_MS: Record<string, number> = { '1h': 5 * 60_000, '1day': 30 * 60_000 };

/**
 * Cached per symbol and interval (1h for 5 minutes, 1day for 30 minutes): at most about
 * 2 credits every 5 minutes on top of the 1-minute history, well inside 8 credits a minute.
 */
export function createNativeSource(getKey: () => string, fetcher: typeof fetch = fetch, now = Date.now) {
  const cache = new Map<string, { at: number; ttl: number; result: Promise<Candle[]> }>();
  return (symbol: string, interval: string): Promise<Candle[]> => {
    const ttl = NATIVE_CACHE_MS[interval];
    if (!ttl) return Promise.reject(new Error(`No native history for ${interval}`));
    const id = `${symbol} ${interval}`;
    const hit = cache.get(id);
    if (hit && now() - hit.at < hit.ttl) return hit.result;
    const entry = { at: now(), ttl, result: Promise.resolve().then(() => fetchCandles(getKey(), symbol, interval, NATIVE_SIZE, fetcher)) };
    entry.result.catch(() => (entry.ttl = ERROR_CACHE_MS));
    cache.set(id, entry);
    return entry.result;
  };
}

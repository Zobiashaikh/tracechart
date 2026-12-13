import type { IncomingMessage, ServerResponse } from 'node:http';
import { parseTimeSeries } from '../adapters/twelvedata';
import type { Candle } from '../core/model/types';

const INTERVALS: Record<string, number> = { '1min': 60_000 };
const CACHE_MS = 60_000;
const MAX_ENTRIES = 20;

// Enough 1-minute candles for the bigger timeframes (about 3.5 days). Still one API credit.
export const HISTORY_SIZE = 5000;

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

/** GET /api/candles?symbol=BTC/USD&interval=1min, cached so we don't burn API credits. */
export function createCandlesHandler(getKey: () => string, fetcher: typeof fetch = fetch, now = Date.now) {
  const cache = new Map<string, { at: number; result: Promise<CandleResponse> }>();

  async function load(symbol: string, interval: string): Promise<CandleResponse> {
    const candles = await fetchCandles(getKey(), symbol, interval, HISTORY_SIZE, fetcher);
    return { symbol, interval, intervalMs: INTERVALS[interval], candles };
  }

  return async (request: IncomingMessage, response: ServerResponse) => {
    const send = (status: number, body: unknown) => {
      response.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      response.end(JSON.stringify(body));
    };
    if (request.method !== 'GET') return send(405, { error: 'Use GET' });

    const query = new URL(request.url ?? '', 'http://localhost').searchParams;
    const symbol = (query.get('symbol') ?? '').toUpperCase();
    const interval = query.get('interval') ?? '1min';
    if (!/^[A-Z0-9]{1,10}(\/[A-Z0-9]{1,10})?$/.test(symbol)) return send(400, { error: 'Bad symbol' });
    if (!Object.hasOwn(INTERVALS, interval)) return send(400, { error: 'Only interval=1min is supported' });

    const id = `${symbol}|${interval}`;
    let entry = cache.get(id);
    if (!entry || now() - entry.at >= CACHE_MS) {
      entry = { at: now(), result: load(symbol, interval) };
      cache.delete(id);
      cache.set(id, entry);
      if (cache.size > MAX_ENTRIES) cache.delete(cache.keys().next().value!);
    }
    try {
      send(200, await entry.result);
    } catch (error) {
      // The failed entry stays for CACHE_MS, so errors don't burn credits either.
      let message = error instanceof Error ? error.message : 'Request failed';
      try {
        message = message.split(getKey()).join('***');
      } catch {
        // No key to hide.
      }
      send(502, { error: message });
    }
  };
}

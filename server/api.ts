// The public HTTP contract: /api/health, /api/candles, /api/chart-context and /llms.txt.
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { FeedStatus } from '../core/live/protocol';
import { combineComplete } from '../core/model/combine';
import type { Candle } from '../core/model/types';
import { getContext } from '../core/view/context';
import type { CandleResponse } from './candles';
import { LLMS_TXT } from './llms';
import { OPENAPI } from './openapi';

export const SYMBOLS = ['BTC/USD'];
export const INTERVALS: Record<string, number> = {
  '1min': 60_000,
  '5min': 5 * 60_000,
  '15min': 15 * 60_000,
  '1h': 60 * 60_000,
  '1day': 24 * 60 * 60_000,
};
export const MAX_CANDLES = 5000;
const MAX_URL_LENGTH = 2048;

export type ErrorCode =
  | 'BAD_SYMBOL'
  | 'BAD_INTERVAL'
  | 'BAD_RANGE'
  | 'BAD_REQUEST'
  | 'RATE_LIMITED'
  | 'UPSTREAM'
  | 'NOT_FOUND'
  | 'INTERNAL';

class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: ErrorCode,
    message: string,
  ) {
    super(message);
  }
}

const HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
  'Access-Control-Max-Age': '86400',
  'Cache-Control': 'no-store',
  'X-Content-Type-Options': 'nosniff',
};

/** Behind a proxy every request comes from the proxy, so the caller is the first X-Forwarded-For entry. */
export function clientAddress(request: IncomingMessage, trustProxy: boolean): string {
  const forwarded = request.headers['x-forwarded-for'];
  const first = (Array.isArray(forwarded) ? forwarded[0] : forwarded)?.split(',')[0].trim();
  if (trustProxy && first) return first.slice(0, 64);
  return request.socket.remoteAddress ?? 'unknown';
}

export const isApiPath = (path: string) => path === '/api' || path.startsWith('/api/') || path === '/llms.txt' || path === '/openapi.json';

export interface ApiOptions {
  /** One-minute candles for a symbol, sorted oldest first. */
  loadMinutes: (symbol: string) => Promise<Candle[]>;
  /** The provider's own candles for 1h and 1day; when missing or failing, those are combined from minutes. */
  loadNative?: (symbol: string, interval: string) => Promise<Candle[]>;
  feed: () => FeedStatus;
  /** A value that must never appear in a response (the API key). */
  secret?: () => string;
  /** Requests per minute per IP address. */
  rateLimit?: number;
  /** Behind a proxy (Railway): take the caller from the first X-Forwarded-For entry. */
  trustProxy?: boolean;
  now?: () => number;
}

export const RATE_LIMIT = 600;

export const NATIVE_INTERVALS = ['1h', '1day'];

export function createApi({ loadMinutes, loadNative, feed, secret = () => '', rateLimit = RATE_LIMIT, trustProxy = false, now = Date.now }: ApiOptions) {
  const startedAt = now();
  const visits = new Map<string, { start: number; count: number }>();

  const hide = (text: string) => {
    let key = '';
    try {
      key = secret();
    } catch {
      // No key configured: nothing to hide.
    }
    return key ? text.split(key).join('***') : text;
  };

  const send = (response: ServerResponse, status: number, body: unknown, extra: Record<string, string> = {}) => {
    const isText = typeof body === 'string';
    response.writeHead(status, {
      ...HEADERS,
      'Content-Type': isText ? 'text/plain; charset=utf-8' : 'application/json; charset=utf-8',
      ...extra,
    });
    response.end(hide(isText ? body : JSON.stringify(body)));
  };

  /** A fixed one-minute window per IP address. */
  const overLimit = (ip: string) => {
    const time = now();
    const visit = visits.get(ip);
    if (visit && time - visit.start < 60_000) return ++visit.count > rateLimit;
    if (visits.size >= 10_000) {
      for (const [address, old] of visits) if (time - old.start >= 60_000) visits.delete(address);
    }
    visits.set(ip, { start: time, count: 1 });
    return false;
  };

  const symbolOf = (query: URLSearchParams) => {
    const symbol = (query.get('symbol') ?? 'BTC/USD').toUpperCase();
    if (!/^[A-Z0-9]{1,10}\/[A-Z0-9]{1,10}$/.test(symbol)) throw new ApiError(400, 'BAD_SYMBOL', 'symbol must look like BTC/USD');
    if (!SYMBOLS.includes(symbol)) throw new ApiError(400, 'BAD_SYMBOL', `Supported symbols: ${SYMBOLS.join(', ')}`);
    return symbol;
  };

  const intervalOf = (query: URLSearchParams) => {
    const interval = query.get('interval') ?? '1min';
    if (!Object.hasOwn(INTERVALS, interval)) {
      throw new ApiError(400, 'BAD_INTERVAL', `Supported intervals: ${Object.keys(INTERVALS).join(', ')}`);
    }
    return interval;
  };

  const wholeNumber = (query: URLSearchParams, name: string, min: number, max: number) => {
    const raw = query.get(name);
    if (raw === null) return null;
    const value = /^\d{1,16}$/.test(raw) ? Number(raw) : NaN;
    if (!(value >= min && value <= max)) throw new ApiError(400, 'BAD_RANGE', `${name} must be a whole number from ${min} to ${max}`);
    return value;
  };

  const candlesFor = async (symbol: string, interval: string): Promise<{ source: CandleResponse['source']; candles: Candle[] }> => {
    if (loadNative && NATIVE_INTERVALS.includes(interval)) {
      try {
        const candles = await loadNative(symbol, interval);
        if (candles.length) return { source: 'provider', candles };
      } catch {
        // Fall back to combining 1-minute candles; "source" says so.
      }
    }
    let minutes: Candle[];
    try {
      minutes = await loadMinutes(symbol);
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      throw new ApiError(502, 'UPSTREAM', `Data source failed: ${reason.slice(0, 200)}`);
    }
    return {
      source: interval === '1min' ? 'provider' : 'combined',
      candles: interval === '1min' ? minutes : combineComplete(minutes, INTERVALS[interval]),
    };
  };

  const routes: Record<string, (query: URLSearchParams) => unknown> = {
    '/api/health': () => {
      const status = feed();
      return { ok: true, feed: status.state, lastTickAt: status.lastTickAt, uptimeSec: Math.floor((now() - startedAt) / 1000) };
    },

    '/api/candles': async (query): Promise<CandleResponse> => {
      const symbol = symbolOf(query);
      const interval = intervalOf(query);
      const limit = wholeNumber(query, 'limit', 1, MAX_CANDLES) ?? MAX_CANDLES;
      const { source, candles } = await candlesFor(symbol, interval);
      return { symbol, interval, intervalMs: INTERVALS[interval], source, candles: candles.slice(-limit) };
    },

    '/api/chart-context': async (query) => {
      const symbol = symbolOf(query);
      const interval = intervalOf(query);
      const from = wholeNumber(query, 'from', 0, Number.MAX_SAFE_INTEGER);
      const to = wholeNumber(query, 'to', 0, Number.MAX_SAFE_INTEGER);
      if ((from === null) !== (to === null)) throw new ApiError(400, 'BAD_RANGE', 'Give both from and to, or neither');
      if (from !== null && to !== null && from >= to) throw new ApiError(400, 'BAD_RANGE', 'from must be before to');
      const { candles } = await candlesFor(symbol, interval);
      const status = feed();
      return getContext(candles, from === null || to === null ? null : { from, to }, {
        symbol,
        interval,
        intervalMs: INTERVALS[interval],
        connectionState: status.state,
        generatedAt: now(),
        quality: { disconnectTimes: status.disconnects },
      });
    },
  };

  return async function handle(request: IncomingMessage, response: ServerResponse): Promise<void> {
    try {
      const raw = request.url ?? '/';
      if (raw.length > MAX_URL_LENGTH) throw new ApiError(414, 'BAD_REQUEST', 'URL is too long');
      if (request.method === 'OPTIONS') {
        response.writeHead(204, HEADERS).end();
        return;
      }
      if (request.method !== 'GET' && request.method !== 'HEAD') throw new ApiError(405, 'BAD_REQUEST', 'Use GET');
      if (overLimit(clientAddress(request, trustProxy))) {
        throw new ApiError(429, 'RATE_LIMITED', `More than ${rateLimit} requests a minute; wait and try again`);
      }
      let url: URL;
      try {
        url = new URL(`http://localhost${raw.startsWith('/') ? raw : `/${raw}`}`);
      } catch {
        throw new ApiError(400, 'BAD_REQUEST', 'Malformed URL');
      }
      if (url.pathname === '/llms.txt') return send(response, 200, LLMS_TXT);
      if (url.pathname === '/openapi.json') return send(response, 200, OPENAPI);
      const route = Object.hasOwn(routes, url.pathname) ? routes[url.pathname] : undefined;
      if (!route) throw new ApiError(404, 'NOT_FOUND', 'Unknown endpoint; see /llms.txt');
      send(response, 200, await route(url.searchParams));
    } catch (error) {
      const known = error instanceof ApiError ? error : new ApiError(500, 'INTERNAL', 'Internal error');
      if (response.headersSent) return void response.destroy();
      send(response, known.status, { error: known.message, code: known.code }, known.status === 429 ? { 'Retry-After': '60' } : {});
    }
  };
}

// Links for agents and people: the same window as a server URL or as a page URL. Pure: no DOM.

/** Interval names used in links and by the server API, with their length. */
export const LINK_INTERVALS: Record<string, number> = {
  '1min': 60_000,
  '5min': 300_000,
  '15min': 900_000,
  '1h': 3_600_000,
  '1day': 86_400_000,
};

/** The query for /api/chart-context (or the page) that reproduces this window. */
export function windowQuery(symbol: string, interval: string, from: number, to: number): string {
  const pairs: [string, string][] = [['symbol', symbol], ['interval', interval], ['from', String(from)], ['to', String(to)]];
  return pairs.map(([key, value]) => `${key}=${encodeURIComponent(value)}`).join('&');
}

const MAX_SPAN = 5000 * 86_400_000;
const whole = (text: string | null) => (text !== null && /^\d{1,15}$/.test(text) ? Number(text) : null);

/**
 * Reads ?interval=&from=&to= from a page address. Anything unknown, missing or out of range gives
 * null (the page then opens normally): from < to, at most 5000 days, and from on a whole interval is not required.
 */
export function parseViewQuery(search: string): { interval: string; intervalMs: number; from: number; to: number } | null {
  // Plain parsing (no URLSearchParams), so this file stays free of web APIs.
  const values = new Map<string, string>();
  for (const part of search.replace(/^\?/, '').split('&')) {
    const [key, value = ''] = part.split('=');
    try {
      if (key && !values.has(key)) values.set(decodeURIComponent(key), decodeURIComponent(value.replace(/\+/g, ' ')));
    } catch {
      return null;
    }
  }
  const query = { get: (name: string) => values.get(name) ?? null };
  const interval = query.get('interval') ?? '';
  if (!Object.hasOwn(LINK_INTERVALS, interval)) return null;
  const from = whole(query.get('from'));
  const to = whole(query.get('to'));
  if (from === null || to === null || from >= to || to - from > MAX_SPAN) return null;
  return { interval, intervalMs: LINK_INTERVALS[interval], from, to };
}

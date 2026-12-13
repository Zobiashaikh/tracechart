// Starts the real server on a random port with a fake feed and fake Twelve Data, then calls it from outside.
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, test } from 'node:test';
import { WebSocket, WebSocketServer } from 'ws';
import { createApi } from '../server/api';
import { startServer, type RunningServer } from '../server/app';

const KEY = 'TESTKEY0123456789';
const at = (minute: number) => Date.UTC(2026, 11, 13, 10, minute);
// Twelve Data's format: newest first, prices as text. 10:03 is missing.
const ROWS = [
  ['10:05', '108', '109', '95', '97'],
  ['10:04', '102', '110', '102', '108'],
  ['10:02', '102', '103', '100', '102'],
  ['10:01', '104', '106', '101', '102'],
  ['10:00', '100', '105', '99', '104'],
].map(([time, open, high, low, close]) => ({ datetime: `2026-12-13 ${time}:00`, open, high, low, close }));

// Twelve Data's own hourly and daily series (daily datetimes are dates only).
const HOURS = [
  { datetime: '2026-12-13 10:00:00', open: '100', high: '120', low: '90', close: '97' },
  { datetime: '2026-12-13 09:00:00', open: '80', high: '101', low: '79', close: '100' },
];
const DAYS = [
  { datetime: '2026-12-13', open: '70', high: '130', low: '60', close: '97' },
  { datetime: '2026-12-12', open: '50', high: '75', low: '45', close: '70' },
];

let upstreamCalls = 0;
const fakeTwelveData = (async (url: URL) => {
  upstreamCalls++;
  const interval = new URL(url).searchParams.get('interval');
  return new Response(JSON.stringify({ status: 'ok', values: interval === '1h' ? HOURS : interval === '1day' ? DAYS : ROWS }));
}) as typeof fetch;

const feed = new WebSocketServer({ port: 0 });
feed.on('connection', (socket) =>
  socket.on('message', (raw) => {
    if (JSON.parse(String(raw)).action !== 'subscribe') return;
    socket.send(JSON.stringify({ event: 'subscribe-status', status: 'ok', success: [{ symbol: 'BTC/USD' }] }));
    socket.send(JSON.stringify({ event: 'price', symbol: 'BTC/USD', timestamp: at(5) / 1000, price: 97 }));
  }),
);
const connect = () => new WebSocket(`ws://localhost:${(feed.address() as AddressInfo).port}`);
const quiet = () => {};

let main: RunningServer;
let failing: RunningServer;
let limited: RunningServer;
let proxied: RunningServer;
const everything: string[] = []; // every body and header we receive, to check for the key

async function call(server: RunningServer, path: string, init?: RequestInit) {
  const response = await fetch(`http://localhost:${server.port}${path}`, init);
  const text = await response.text();
  everything.push(text, JSON.stringify([...response.headers]));
  return { status: response.status, headers: response.headers, text, json: () => JSON.parse(text) };
}
const get = (path: string) => call(main, path);

before(async () => {
  await once(feed, 'listening');
  const common = { getKey: () => KEY, port: 0, connect, log: quiet, staticDir: 'no-such-folder' };
  main = await startServer({ ...common, fetcher: fakeTwelveData, rateLimit: 10_000 });
  failing = await startServer({
    ...common,
    fetcher: (async () => {
      throw new Error(`refused for apikey=${KEY}`);
    }) as typeof fetch,
  });
  limited = await startServer({ ...common, fetcher: fakeTwelveData, rateLimit: 3 });
  proxied = await startServer({ ...common, fetcher: fakeTwelveData, rateLimit: 3, trustProxy: true });
});

after(async () => {
  await Promise.all([main, failing, limited, proxied].map((server) => server?.close()));
  feed.close();
});

test('GET /api/health', async () => {
  let body = (await get('/api/health')).json();
  for (let i = 0; i < 100 && body.feed !== 'live'; i++) {
    await new Promise((resolve) => setTimeout(resolve, 20));
    body = (await get('/api/health')).json();
  }
  assert.deepEqual(Object.keys(body), ['ok', 'feed', 'lastTickAt', 'uptimeSec']);
  assert.equal(body.ok, true);
  assert.equal(body.feed, 'live');
  assert.ok(Number.isInteger(body.lastTickAt) && body.lastTickAt > Date.now() - 60_000);
  assert.ok(Number.isInteger(body.uptimeSec) && body.uptimeSec >= 0);
});

test('GET /api/candles: shape, order, limit, other intervals, cache', async () => {
  const response = await get('/api/candles?symbol=BTC/USD&interval=1min');
  assert.equal(response.status, 200);
  assert.match(response.headers.get('content-type')!, /^application\/json/);
  const body = response.json();
  assert.deepEqual(Object.keys(body), ['symbol', 'interval', 'intervalMs', 'source', 'candles']);
  assert.equal(body.source, 'provider');
  assert.deepEqual([body.symbol, body.interval, body.intervalMs], ['BTC/USD', '1min', 60_000]);
  assert.deepEqual(body.candles[0], { time: at(0), open: 100, high: 105, low: 99, close: 104 });
  assert.deepEqual(body.candles.map((c: { time: number }) => c.time), [at(0), at(1), at(2), at(4), at(5)]);

  const limitedBody = (await get('/api/candles?symbol=BTC%2FUSD&limit=2')).json();
  assert.deepEqual(limitedBody.candles.map((c: { close: number }) => c.close), [108, 97]);

  const five = (await get('/api/candles?symbol=btc/usd&interval=5min')).json();
  assert.deepEqual(five.candles, [
    { time: at(0), open: 100, high: 110, low: 99, close: 108 },
    { time: at(5), open: 108, high: 109, low: 95, close: 97 },
  ]);
  assert.equal(five.source, 'combined');
  assert.equal(upstreamCalls, 1, 'one upstream request serves them all');
});

test('GET /api/candles: 1h and 1day are the provider\'s own series, cached', async () => {
  const before = upstreamCalls;
  const hours = (await get('/api/candles?interval=1h')).json();
  assert.equal(hours.source, 'provider');
  assert.deepEqual(hours.candles, [
    { time: Date.UTC(2026, 11, 13, 9), open: 80, high: 101, low: 79, close: 100 },
    { time: Date.UTC(2026, 11, 13, 10), open: 100, high: 120, low: 90, close: 97 },
  ]);
  const days = (await get('/api/candles?interval=1day&limit=1')).json();
  assert.deepEqual([days.source, days.intervalMs, days.candles], ['provider', 86_400_000, [{ time: Date.UTC(2026, 11, 13), open: 70, high: 130, low: 60, close: 97 }]]);
  const context = (await get('/api/chart-context?interval=1day')).json();
  assert.deepEqual([context.window.barCount, context.firstClose, context.lastClose], [2, 70, 97], 'chart-context uses the same series');
  await get('/api/candles?interval=1h');
  await get('/api/candles?interval=1day');
  assert.equal(upstreamCalls - before, 2, 'one request per interval, then cached');
});

test('1h falls back to combined 1-minute candles when the provider series fails', async () => {
  const handler = createApi({
    loadMinutes: async () => [{ time: at(0), open: 1, high: 2, low: 0.5, close: 1.5 }],
    loadNative: async () => {
      throw new Error('no credits');
    },
    feed: () => ({ state: 'live', lastTickAt: null, disconnects: [] }),
  });
  const server = createServer((request, response) => void handler(request, response)).listen(0);
  await once(server, 'listening');
  const response = await fetch(`http://localhost:${(server.address() as AddressInfo).port}/api/candles?interval=1h`);
  const body = await response.json();
  server.close();
  assert.equal(response.status, 200);
  assert.equal(body.source, 'combined');
});

test('GET /api/chart-context: numbers match the hand-worked set', async () => {
  const response = await get(`/api/chart-context?symbol=BTC/USD&interval=1min&from=${at(0)}&to=${at(6)}`);
  assert.equal(response.status, 200);
  const { generatedAt, ...rest } = response.json();
  assert.ok(Number.isInteger(generatedAt));
  assert.deepEqual(rest, {
    symbol: 'BTC/USD',
    interval: '1min',
    window: { from: at(0), to: at(6), barCount: 5 },
    firstClose: 104,
    lastClose: 97,
    change: -7,
    changePct: -6.7308,
    high: 110,
    low: 95,
    range: 15,
    upBars: 2,
    downBars: 2,
    flatBars: 1,
    quality: { gaps: 1, duplicatesIgnored: 0, outOfOrderIgnored: 0, disconnects: 0 },
    connection: { state: 'live' },
    summary:
      'BTC/USD 1min: 5 bars from 2026-12-13 10:00 to 2026-12-13 10:05 UTC; close moved from 104 to 97 (-7, -6.7308%); ' +
      'low 95, high 110; 2 up, 2 down, 1 flat; 1 gap in the data.',
  });

  const latest = (await get('/api/chart-context?interval=5min')).json();
  assert.deepEqual(latest.window, { from: at(0), to: at(10), barCount: 2 });
  assert.deepEqual([latest.change, latest.changePct, latest.quality.gaps], [-11, -10.1852, 0]);

  const strip = (text: string) => text.replace(/"generatedAt":\d+/, '');
  const path = `/api/chart-context?interval=1h`;
  assert.equal(strip((await get(path)).text), strip((await get(path)).text), 'deterministic');
});

test('CORS: headers on every /api answer, preflight, and /ws from any origin', async () => {
  for (const path of ['/api/health', '/api/candles', '/api/nope', '/api/candles?interval=bad', '/llms.txt']) {
    assert.equal((await get(path)).headers.get('access-control-allow-origin'), '*', path);
  }
  const preflight = await call(main, '/api/chart-context', {
    method: 'OPTIONS',
    headers: { Origin: 'https://other.example', 'Access-Control-Request-Method': 'GET' },
  });
  assert.equal(preflight.status, 204);
  assert.equal(preflight.headers.get('access-control-allow-origin'), '*');
  assert.match(preflight.headers.get('access-control-allow-methods')!, /GET/);

  const browser = new WebSocket(`ws://localhost:${main.port}/ws`, { origin: 'https://other.example' });
  const [raw] = await once(browser, 'message');
  assert.equal(JSON.parse(String(raw)).type, 'status');
  browser.terminate();
});

test('every error is short JSON with the right status and code', async () => {
  const cases: [string, number, string, RequestInit?][] = [
    ['/api/candles?symbol=BTCUSD', 400, 'BAD_SYMBOL'],
    ['/api/candles?symbol=ETH/USD', 400, 'BAD_SYMBOL'],
    ['/api/candles?symbol=%3Cscript%3E', 400, 'BAD_SYMBOL'],
    ['/api/candles?interval=2min', 400, 'BAD_INTERVAL'],
    ['/api/chart-context?interval=1week', 400, 'BAD_INTERVAL'],
    ['/api/candles?limit=0', 400, 'BAD_RANGE'],
    ['/api/candles?limit=5001', 400, 'BAD_RANGE'],
    ['/api/candles?limit=abc', 400, 'BAD_RANGE'],
    [`/api/chart-context?from=${at(0)}`, 400, 'BAD_RANGE'],
    [`/api/chart-context?from=${at(5)}&to=${at(0)}`, 400, 'BAD_RANGE'],
    ['/api/chart-context?from=-5&to=10', 400, 'BAD_RANGE'],
    ['/api/nope', 404, 'NOT_FOUND'],
    ['/api', 404, 'NOT_FOUND'],
    ['/api/health', 405, 'BAD_REQUEST', { method: 'POST', body: 'x' }],
    [`/api/candles?symbol=${'A'.repeat(3000)}`, 414, 'BAD_REQUEST'],
  ];
  for (const [path, status, code, init] of cases) {
    const response = await call(main, path, init);
    assert.equal(response.status, status, path);
    assert.match(response.headers.get('content-type')!, /^application\/json/, path);
    const body = response.json();
    assert.deepEqual(Object.keys(body), ['error', 'code'], path);
    assert.equal(body.code, code, path);
    assert.ok(body.error.length < 200 && !/at .+:\d+:\d+/.test(body.error), `no stack trace: ${path}`);
  }

  const upstream = await call(failing, '/api/candles');
  assert.equal(upstream.status, 502);
  assert.equal(upstream.json().code, 'UPSTREAM');
  assert.ok(!upstream.text.includes(KEY));
});

test('an unexpected failure is a 500 INTERNAL with no details', async () => {
  const handler = createApi({
    loadMinutes: async () => [],
    feed: () => {
      throw new Error(`secret detail ${KEY}`);
    },
  });
  const server = createServer((request, response) => void handler(request, response)).listen(0);
  await once(server, 'listening');
  const response = await fetch(`http://localhost:${(server.address() as AddressInfo).port}/api/health`);
  const text = await response.text();
  everything.push(text);
  server.close();
  assert.equal(response.status, 500);
  assert.deepEqual(JSON.parse(text), { error: 'Internal error', code: 'INTERNAL' });
});

test('rate limit answers 429 JSON', async () => {
  for (let i = 0; i < 3; i++) assert.equal((await call(limited, '/api/health')).status, 200);
  const blocked = await call(limited, '/api/health');
  assert.equal(blocked.status, 429);
  assert.equal(blocked.json().code, 'RATE_LIMITED');
  assert.equal(blocked.headers.get('retry-after'), '60');
});

test('behind a proxy the limit is per X-Forwarded-For caller; otherwise the header is ignored', async () => {
  const from = (ip: string) => ({ headers: { 'X-Forwarded-For': `${ip}, 10.0.0.1` } });
  for (let i = 0; i < 3; i++) assert.equal((await call(proxied, '/api/health', from('1.1.1.1'))).status, 200);
  assert.equal((await call(proxied, '/api/health', from('1.1.1.1'))).status, 429);
  assert.equal((await call(proxied, '/api/health', from('2.2.2.2'))).status, 200, 'another caller is not blocked');
  // `limited` does not trust the header, so a fake address cannot dodge its limit (it is already used up).
  assert.equal((await call(limited, '/api/health', from('9.9.9.9'))).status, 429);
});

test('/llms.txt is short plain text', async () => {
  const response = await get('/llms.txt');
  assert.equal(response.status, 200);
  assert.match(response.headers.get('content-type')!, /^text\/plain/);
  assert.ok(response.text.trim().split('\n').length <= 15);
  assert.match(response.text, /\/api\/chart-context/);
});

test('the key never appears in any response', () => {
  assert.ok(everything.length > 30);
  for (const text of everything) assert.ok(!text.includes(KEY), text.slice(0, 200));
});

test('GET /openapi.json describes the same contract', async () => {
  const response = await get('/openapi.json');
  assert.equal(response.status, 200);
  assert.match(response.headers.get('content-type')!, /^application\/json/);
  const spec = response.json();
  assert.equal(spec.openapi, '3.1.0');
  assert.deepEqual(Object.keys(spec.paths), ['/api/health', '/api/candles', '/api/chart-context']);
  assert.ok(spec.components.schemas.Error.properties.code.enum.includes('RATE_LIMITED'));
  assert.match(spec.info.description, /\/ws/);
  assert.match((await get('/llms.txt')).text, /\/openapi\.json/);
});

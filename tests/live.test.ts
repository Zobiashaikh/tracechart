import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseUpstream } from '../adapters/twelvedata';
import { BACKOFF_CAP_MS, backoffDelay } from '../core/live/backoff';
import { createLiveSession } from '../core/live/session';
import { MINUTE } from '../core/model/combine';
import { createSeries, ingest } from '../core/model/series';
import type { Candle } from '../core/model/types';

test('backoff grows, is capped, and jitter stays in bounds', () => {
  const full = [0, 1, 2, 3, 4, 5, 6, 100].map((n) => backoffDelay(n, () => 0));
  assert.deepEqual(full, [1000, 2000, 4000, 8000, 16000, 30000, 30000, BACKOFF_CAP_MS]);
  for (let n = 0; n < 8; n++) {
    const low = backoffDelay(n, () => 0.999999);
    assert.ok(low >= full[n] * 0.7 - 1 && low < full[n]);
    const random = backoffDelay(n);
    assert.ok(random >= full[n] * 0.7 - 1 && random <= full[n]);
  }
});

test('upstream messages are parsed, garbage is ignored', () => {
  const parse = (value: unknown) => parseUpstream(typeof value === 'string' ? value : JSON.stringify(value), 'BTC/USD');
  assert.deepEqual(parse({ event: 'price', symbol: 'BTC/USD', timestamp: 1797161340, price: 47818.31 }), { kind: 'tick', time: 1797161340, price: 47818.31 });
  assert.deepEqual(parse({ event: 'subscribe-status', status: 'ok', success: [{ symbol: 'BTC/USD' }], fails: null }), { kind: 'subscribed', ok: true });
  assert.deepEqual(parse({ event: 'subscribe-status', status: 'error', success: null, fails: [{ symbol: 'BTC/USD' }] }), { kind: 'subscribed', ok: false });
  assert.deepEqual(parse({ event: 'heartbeat', status: 'ok' }), { kind: 'heartbeat' });
  const garbage = ['', 'not json', 'null', '42', '[]', { event: 'price', symbol: 'ETH/USD', timestamp: 1, price: 1 }, { event: 'price', symbol: 'BTC/USD', price: 'x' }];
  for (const value of garbage) assert.deepEqual(parse(value), { kind: 'ignored' });
});

const candle = (minute: number, close = 11): Candle => ({ time: minute * MINUTE, open: 10, high: 20, low: 5, close });

test('backfill fills holes through ingest and never counts as a fault', () => {
  const series = createSeries(MINUTE);
  ingest(series, { kind: 'candle', candle: candle(1) });
  ingest(series, { kind: 'candle', candle: candle(4) });
  const results = [1, 2, 3, 4, 5].map((m) => ingest(series, { kind: 'backfill', candle: candle(m) }));
  assert.deepEqual(results.map((r) => r.kind), ['unchanged', 'backfilled', 'backfilled', 'unchanged', 'accepted']);
  assert.ok(results.every((r) => r.severity === 'info'));
  assert.deepEqual(series.candles.map((c) => c.time / MINUTE), [1, 2, 3, 4, 5]);
});

function setup(history: () => Promise<Candle[]>) {
  const series = createSeries(MINUTE);
  const events: string[] = [];
  let now = 0;
  const session = createLiveSession({
    chart: {
      pushUpdate: (update) => events.push(ingest(series, update).kind),
      backfill: (candles) => candles.forEach((c) => ingest(series, { kind: 'backfill', candle: c })),
      latestTime: () => series.candles.at(-1)?.time,
    },
    loadHistory: history,
    wait: () => new Promise(() => {}),
    now: () => now,
  });
  return { session, series, events, advance: (ms: number) => (now += ms) };
}

test('ticks wait for history, so no hole appears', async () => {
  const { session, series, events } = setup(async () => [candle(1)]);
  const done = session.connected();
  session.message({ type: 'recent', ticks: [{ time: 0, price: 1 }, { time: 120, price: 12 }] });
  session.message({ type: 'tick', time: 180, price: 13 });
  assert.equal(series.candles.length, 0);
  await done;
  assert.deepEqual(series.candles.map((c) => c.time / MINUTE), [1, 2, 3]);
  assert.deepEqual(events, ['accepted', 'accepted']);
});

test('a stale history answer is ignored', async () => {
  const answers: ((c: Candle[]) => void)[] = [];
  const { session, series } = setup(() => new Promise((resolve) => answers.push(resolve)));
  const first = session.connected();
  session.disconnected();
  const second = session.connected();
  answers[1]([candle(2)]);
  answers[0]([candle(9)]);
  await Promise.all([first, second]);
  assert.deepEqual(series.candles.map((c) => c.time / MINUTE), [2]);
});

test('no disconnect event before the feed was ever live', async () => {
  const { session, events } = setup(async () => []);
  await session.connected();
  session.message({ type: 'status', state: 'reconnecting' }); // server still starting
  session.disconnected();
  await session.connected();
  session.message({ type: 'status', state: 'live' });
  assert.deepEqual(events.filter((e) => e.endsWith('connect')), []);
});

test('LIVE needs a tick in the last 15 seconds', async () => {
  const { session, events, advance } = setup(async () => []);
  assert.equal(session.badge(), 'RECONNECTING');
  await session.connected();
  session.message({ type: 'status', state: 'live' });
  assert.equal(session.badge(), 'OFFLINE', 'no tick yet');
  session.message({ type: 'tick', time: 60, price: 1 });
  assert.equal(session.badge(), 'LIVE');
  advance(15_001);
  assert.equal(session.badge(), 'OFFLINE');
  session.message({ type: 'status', state: 'reconnecting' });
  session.message({ type: 'status', state: 'reconnecting' });
  assert.equal(session.badge(), 'RECONNECTING');
  session.message({ type: 'status', state: 'live' });
  assert.equal(session.badge(), 'OFFLINE', 'needs a fresh tick again');
  assert.deepEqual(events.filter((e) => e.endsWith('connect')), ['disconnect', 'reconnect']);
});

test('recent ticks pre-fill the 1s view in arrival order; ticks without "at" are skipped', () => {
  const arrivals: [number, number][] = [];
  const session = createLiveSession({
    chart: { pushUpdate: () => undefined, backfill: () => {}, latestTime: () => undefined, pushArrival: (price, at) => arrivals.push([price, at]) },
    loadHistory: () => new Promise(() => {}),
    wait: () => Promise.resolve(),
    now: () => 0,
  });
  void session.connected();
  session.message({ type: 'recent', ticks: [{ time: 60, price: 2, at: 5000 }, { time: 60, price: 1, at: 4000 }, { time: 60, price: 9 }] });
  assert.deepEqual(arrivals, [[1, 4000], [2, 5000]]);
});

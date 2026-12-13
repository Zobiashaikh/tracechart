import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parsePriceMessage, parseTimeSeries } from '../adapters/twelvedata';
import { combineCandles, MINUTE, TIMEFRAMES } from '../core/model/combine';
import { createSeries, ingest } from '../core/model/series';
import type { Candle } from '../core/model/types';

const candle = (minute: number, open = 10, high = 12, low = 9, close = 11): Candle => ({ time: minute * MINUTE, open, high, low, close });
const push = (series: ReturnType<typeof createSeries>, value: Candle) => ingest(series, { kind: 'candle', candle: value }).kind;
const tick = (series: ReturnType<typeof createSeries>, time: number, price: number) => ingest(series, { kind: 'tick', time, price }).kind;

test('new candle, exact duplicate, live revision', () => {
  const s = createSeries(MINUTE);
  assert.equal(push(s, candle(1)), 'accepted');
  assert.equal(push(s, candle(1)), 'duplicate');
  assert.equal(push(s, candle(1, 10, 13, 9, 13)), 'revised');
  assert.equal(s.candles.length, 1);
  assert.equal(s.candles[0].close, 13);
});

test('older data is ignored', () => {
  const s = createSeries(MINUTE);
  push(s, candle(1));
  push(s, candle(2));
  assert.equal(push(s, candle(1, 1, 2, 1, 2)), 'out_of_order');
  assert.equal(push(s, candle(0)), 'out_of_order');
  assert.equal(push(s, candle(1)), 'duplicate');
  assert.equal(tick(s, MINUTE, 99), 'out_of_order');
  assert.deepEqual(s.candles, [candle(1), candle(2)]);
});

test('a gap is reported and never filled', () => {
  const s = createSeries(MINUTE);
  push(s, candle(1));
  const result = ingest(s, { kind: 'candle', candle: candle(5) });
  assert.equal(result.kind, 'discontinuity');
  assert.equal(result.severity, 'warning');
  assert.equal(result.missing, 3);
  assert.equal(s.candles.length, 2);
});

test('bad numbers are rejected', () => {
  const s = createSeries(MINUTE);
  assert.equal(push(s, candle(1, NaN)), 'invalid');
  assert.equal(push(s, candle(1, 10, 8, 9, 11)), 'invalid');
  assert.equal(tick(s, NaN, 1), 'invalid');
  assert.equal(tick(s, 0, Infinity), 'invalid');
  assert.equal(s.candles.length, 0);
});

test('ticks build candles in arrival order; identical price is info only', () => {
  const s = createSeries(MINUTE);
  assert.equal(tick(s, MINUTE, 10), 'accepted');
  assert.equal(tick(s, MINUTE, 14), 'revised');
  assert.equal(tick(s, MINUTE, 8), 'revised');
  const repeat = ingest(s, { kind: 'tick', time: MINUTE, price: 8 });
  assert.deepEqual([repeat.kind, repeat.severity], ['repeated_price', 'info']);
  assert.equal(tick(s, MINUTE, 11), 'revised');
  assert.deepEqual(s.candles, [{ time: MINUTE, open: 10, high: 14, low: 8, close: 11 }]);
});

test('ticks work with any bucket size, e.g. 500 ms', () => {
  const s = createSeries(500);
  tick(s, 0, 1);
  tick(s, 499, 2);
  tick(s, 500, 3);
  assert.deepEqual(s.candles.map((c) => [c.time, c.close]), [[0, 2], [500, 3]]);
});

test('disconnect and reconnect go through the same function', () => {
  const s = createSeries(MINUTE);
  assert.equal(ingest(s, { kind: 'disconnect', time: 1 }).severity, 'warning');
  assert.equal(ingest(s, { kind: 'reconnect', time: 2 }).severity, 'info');
});

test('1m candles combine into bigger ones', () => {
  const input = [candle(0, 10, 12, 9, 11), candle(4, 11, 20, 10, 15), candle(5, 15, 16, 5, 6)];
  assert.deepEqual(combineCandles(input, TIMEFRAMES['5m']), [
    { time: 0, open: 10, high: 20, low: 9, close: 15 },
    { time: 5 * MINUTE, open: 15, high: 16, low: 5, close: 6 },
  ]);
  for (const size of [TIMEFRAMES['15m'], TIMEFRAMES['1h'], TIMEFRAMES['1D']]) {
    assert.deepEqual(combineCandles(input, size), [{ time: 0, open: 10, high: 20, low: 5, close: 6 }]);
  }
  assert.equal(input[0].high, 12, 'input is not changed');
  assert.equal(combineCandles([candle(1439), candle(1440)], TIMEFRAMES['1D']).length, 2);
});

test('adapter converts Twelve Data formats to UTC milliseconds', () => {
  const rows = [
    { datetime: '2026-12-13 11:28:00', open: '2', high: '3', low: '1', close: '2' },
    { datetime: '2026-12-13 11:27:00', open: '1', high: '2', low: '1', close: '2' },
    { datetime: '2026-12-13 11:26:00', open: 'x', high: '2', low: '1', close: '2' },
  ];
  const result = parseTimeSeries({ status: 'ok', values: rows });
  assert.deepEqual(result.map((c) => c.time), [Date.UTC(2026, 11, 13, 11, 27), Date.UTC(2026, 11, 13, 11, 28)]);
  assert.throws(() => parseTimeSeries({ status: 'error', message: 'limit' }), /limit/);
  assert.deepEqual(parsePriceMessage({ event: 'price', timestamp: 1797161340, price: 5 }), { kind: 'tick', time: 1797161340000, price: 5 });
  assert.equal(parsePriceMessage({ event: 'heartbeat' }), null);
});

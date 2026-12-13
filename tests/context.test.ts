import assert from 'node:assert/strict';
import { test } from 'node:test';
import { combineComplete } from '../core/model/combine';
import type { Candle } from '../core/model/types';
import { getContext } from '../core/view/context';

const at = (minute: number) => Date.UTC(2026, 11, 13, 10, minute);
const bar = (minute: number, open: number, high: number, low: number, close: number): Candle => ({ time: at(minute), open, high, low, close });
// 10:03 is missing on purpose.
const CANDLES = [
  bar(0, 100, 105, 99, 104), // up
  bar(1, 104, 106, 101, 102), // down
  bar(2, 102, 103, 100, 102), // flat
  bar(4, 102, 110, 102, 108), // up
  bar(5, 108, 109, 95, 97), // down
];
const meta = { symbol: 'BTC/USD', interval: '1min', intervalMs: 60_000, connectionState: 'live', generatedAt: 123 };

test('getContext numbers, worked out by hand', () => {
  assert.deepEqual(getContext(CANDLES, { from: at(0), to: at(6) }, { ...meta, quality: { disconnectTimes: [at(3), at(9)] } }), {
    symbol: 'BTC/USD',
    interval: '1min',
    window: { from: at(0), to: at(6), barCount: 5 },
    firstClose: 104,
    lastClose: 97,
    change: -7,
    changePct: -6.7308, // -7 / 104 * 100 = -6.730769...
    high: 110,
    low: 95,
    range: 15,
    upBars: 2,
    downBars: 2,
    flatBars: 1,
    quality: { gaps: 1, duplicatesIgnored: 0, outOfOrderIgnored: 0, disconnects: 1 },
    connection: { state: 'live' },
    generatedAt: 123,
    summary:
      'BTC/USD 1min: 5 bars from 2026-12-13 10:00 to 2026-12-13 10:05 UTC; close moved from 104 to 97 (-7, -6.7308%); ' +
      'low 95, high 110; 2 up, 2 down, 1 flat; 1 gap in the data.',
  });
});

test('window edges: from is included, to is not', () => {
  const context = getContext(CANDLES, { from: at(1), to: at(4) }, meta);
  assert.equal(context.window.barCount, 2);
  assert.deepEqual([context.firstClose, context.lastClose, context.change, context.flatBars], [102, 102, 0, 1]);
  assert.match(context.summary, /close unchanged at 102/);
});

test('no window means the latest bars; 5-minute bars come from 1-minute ones', () => {
  const fiveMinutes = combineComplete(CANDLES, 300_000);
  const context = getContext(fiveMinutes, null, { ...meta, interval: '5min', intervalMs: 300_000 });
  assert.deepEqual(context.window, { from: at(0), to: at(10), barCount: 2 });
  assert.deepEqual([context.firstClose, context.lastClose, context.change, context.changePct], [108, 97, -11, -10.1852]);
  assert.deepEqual([context.upBars, context.downBars, context.quality.gaps], [1, 1, 0]);
  assert.equal(getContext(CANDLES, null, { ...meta, defaultBars: 2 }).window.from, at(4));
});

test('empty data gives nulls and a plain sentence, never NaN', () => {
  const context = getContext([], null, { ...meta, generatedAt: at(30) + 5 });
  assert.deepEqual(context.window, { from: at(-29), to: at(31), barCount: 0 });
  assert.deepEqual([context.firstClose, context.change, context.changePct, context.high, context.range], [null, null, null, null, null]);
  assert.equal(context.summary, 'BTC/USD 1min: no bars between 2026-12-13 09:31 and 2026-12-13 10:31 UTC.');
  assert.ok(!JSON.stringify(context).includes('NaN'));
});

test('same input gives byte-identical JSON', () => {
  const one = JSON.stringify(getContext(CANDLES, null, meta));
  assert.equal(JSON.stringify(getContext([...CANDLES], null, meta)), one);
});

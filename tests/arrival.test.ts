import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ARRIVAL_LIMIT, createArrivalSeries } from '../core/model/arrival';
import { lastPriceLine } from '../core/render/lastPrice';
import { createPriceScale } from '../core/scale/scale';

const T = Date.UTC(2026, 11, 13, 13, 0, 0); // a whole second

test('prices are bucketed into 1s bars by arrival time, in arrival order', () => {
  const series = createArrivalSeries();
  series.push(100, T + 10);
  series.push(103, T + 400);
  series.push(99, T + 999);
  series.push(101, T + 999); // same millisecond: the later one is the close
  series.push(105, T + 1000); // next second
  assert.deepEqual(series.candles, [
    { time: T, open: 100, high: 103, low: 99, close: 101 },
    { time: T + 1000, open: 105, high: 105, low: 105, close: 105 },
  ]);
});

test('seconds with no price stay empty: nothing is invented', () => {
  const series = createArrivalSeries();
  series.push(100, T);
  series.push(101, T + 5_500);
  assert.deepEqual(series.candles.map((c) => (c.time - T) / 1000), [0, 5]);
});

test('at most 600 bars, oldest dropped', () => {
  const series = createArrivalSeries();
  for (let s = 0; s < 700; s++) series.push(100 + s, T + s * 1000);
  assert.equal(series.candles.length, ARRIVAL_LIMIT);
  assert.equal(series.candles[0].time, T + 100_000);
  assert.equal(series.candles.at(-1)!.close, 799);
});

test('an older arrival changes nothing and reports no change', () => {
  const series = createArrivalSeries();
  series.push(100, T + 2000);
  assert.equal(series.push(50, T), false);
  assert.equal(series.candles.length, 1);
});

const bar = (close: number, open = close) => ({ time: 0, open, high: Math.max(open, close), low: Math.min(open, close), close });

test('last-price line: position, direction and arrow', () => {
  const scale = createPriceScale({ min: 100, max: 200 }, 0, 400, 0); // no padding: 4 px per unit
  assert.deepEqual(lastPriceLine([bar(150), bar(175)], scale.toY, 400), { price: 175, y: 100, up: true, text: '▲ 175.00' });
  assert.deepEqual(lastPriceLine([bar(150), bar(150)], scale.toY, 400)?.up, true, 'equal counts as up');
  assert.deepEqual(lastPriceLine([bar(150), bar(120)], scale.toY, 400), { price: 120, y: 320, up: false, text: '▼ 120.00' });
  assert.equal(lastPriceLine([bar(110, 120)], scale.toY, 400)?.up, false, 'one bar: compared with its open');
  assert.equal(lastPriceLine([bar(150), bar(500)], scale.toY, 400)?.y, 0, 'off-screen price is kept at the edge');
  assert.equal(lastPriceLine([bar(150), bar(10)], scale.toY, 400)?.y, 400);
  assert.equal(lastPriceLine([], scale.toY, 400), null);
});

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createPriceScale, createTimeScale, priceRange, priceTicks, timeTicks } from '../core/scale/scale';
import { follow, latestView, pan, zoom } from '../core/view/viewport';

const close = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-6, `${a} != ${b}`);

test('time and price mapping round-trip', () => {
  const time = createTimeScale(1000, 2000, 10, 500);
  close(time.toX(1500), 260);
  close(time.toTime(time.toX(1234)), 1234);
  const price = createPriceScale({ min: 100, max: 200 }, 0, 400);
  assert.ok(price.min < 100 && price.max > 200, 'padded');
  close(price.toPrice(price.toY(150)), 150);
  assert.ok(price.toY(200) < price.toY(100), 'higher price is higher on screen');
});

test('flat and empty data stay finite', () => {
  const flat = createPriceScale({ min: 50, max: 50 }, 0, 100);
  close(flat.toY(50), 50);
  const zero = createPriceScale({ min: 0, max: 0 }, 0, 100);
  assert.ok(Number.isFinite(zero.toY(0)));
  assert.equal(priceRange([]), null);
  assert.ok(Number.isFinite(createPriceScale(null, 0, 0).toY(1)));
  assert.ok(Number.isFinite(createTimeScale(5, 5, 0, 0).toX(5)));
  assert.deepEqual(priceTicks(1, 1, 5).ticks, []);
  assert.deepEqual(timeTicks(1, 1, 5).ticks, []);
});

const data = { first: 0, last: 999_000, intervalMs: 1000 };

test('initial view shows the newest candles, pinned', () => {
  const view = latestView(data, 200);
  assert.equal(view.to, 1_003_000);
  assert.equal(view.from, 800_000);
  assert.ok(view.pinned);
});

test('zoom keeps the point under the mouse still', () => {
  const view = { from: 400_000, to: 600_000, pinned: false };
  const next = zoom(view, 0.5, 0.25, data);
  close(next.from + 0.25 * (next.to - next.from), 450_000);
  close(next.to - next.from, 100_000);
  close(zoom(view, 0.0001, 0.5, data).to - zoom(view, 0.0001, 0.5, data).from, 10_000);
  assert.deepEqual(zoom(view, NaN, 0.5, data), view);
});

test('pan unpins, cannot leave the data, and pinned views follow new candles', () => {
  const start = latestView(data);
  const back = pan(start, 0.5, data);
  assert.ok(!back.pinned && back.to < start.to);
  assert.deepEqual(follow(back, data.last, { ...data, last: data.last + 1000 }), back);
  const moved = follow(start, data.last, { ...data, last: data.last + 1000 });
  assert.equal(moved.to, start.to + 1000);
  assert.ok(pan(start, 100, data).to > data.first);
  assert.ok(pan(start, -100, data).from < data.last);
  assert.ok(pan(back, -5, data).pinned, 'dragging back to the newest candle pins again');
});

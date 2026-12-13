import assert from 'node:assert/strict';
import { test } from 'node:test';
import { areaPoints, referenceLine, tooltipPosition } from '../core/render/overlay';

const c = (time: number, close: number) => ({ time, open: close, high: close, low: close, close });

test('area points: closes of the visible range only, bad values skipped', () => {
  const candles = [c(0, 10), c(1, 20), c(2, NaN), c(3, 40), c(4, 50)];
  const points = areaPoints(candles, 1, 4, (t) => t * 10, (p) => 100 - p);
  assert.deepEqual(points, [[10, 80], [30, 60]]);
});

test('24h reference line: 1m to 1h only, inside the visible range only', () => {
  const toY = (p: number) => 400 - (p - 100) * 4; // 100..200 maps to 400..0
  assert.deepEqual(referenceLine(47592.59 - 47492.59, 60_000, toY, 400), { y: 400, text: '24h ago 100.00' });
  assert.deepEqual(referenceLine(150, 3_600_000, toY, 400), { y: 200, text: '24h ago 150.00' });
  assert.equal(referenceLine(150, 86_400_000, toY, 400), null, '1D: no line');
  assert.equal(referenceLine(150, 1000, toY, 400), null, '1s: no line');
  assert.equal(referenceLine(250, 60_000, toY, 400), null, 'off-screen: no line');
  assert.equal(referenceLine(null, 60_000, toY, 400), null);
  assert.equal(referenceLine(47592.59, 60_000, () => 10, 400)?.text, '24h ago 47,592.59');
});

test('hover card stays inside the plot', () => {
  assert.deepEqual(tooltipPosition(100, 100, 170, 80, 800, 400), { x: 114, y: 114 });
  assert.deepEqual(tooltipPosition(750, 380, 170, 80, 800, 400), { x: 566, y: 286 }, 'flipped left and up');
  assert.deepEqual(tooltipPosition(5, 5, 170, 80, 120, 60), { x: 4, y: 4 }, 'clamped when the plot is tiny');
});

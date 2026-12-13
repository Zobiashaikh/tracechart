// The browser's Viewport Contract: visible window -> the same pure getContext() the server uses.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { MINUTE } from '../core/model/combine';
import { createSeries, ingest } from '../core/model/series';
import { createTrustTrace, trustQuality } from '../core/model/trust';
import type { Candle } from '../core/model/types';
import { getContext, viewWindow } from '../core/view/context';
import { latestView, pan, zoom, type View } from '../core/view/viewport';

const at = (minute: number) => Date.UTC(2026, 11, 13, 10, minute);
// Ten rising candles, 10:00 to 10:09: open 100+m, high 102+m, low 99+m, close 101+m.
const CANDLES: Candle[] = Array.from({ length: 10 }, (_, m) => ({ time: at(m), open: 100 + m, high: 102 + m, low: 99 + m, close: 101 + m }));
const data = { first: at(0), last: at(9), intervalMs: MINUTE };
const meta = { symbol: 'BTC/USD', interval: '1min', intervalMs: MINUTE, connectionState: 'live', generatedAt: at(10) };
const contextOf = (view: View) => getContext(CANDLES, viewWindow(view), meta);

test('context of the opening view, by hand', () => {
  const view = latestView(data, 5); // 5 candles plus 3 empty slots on the right: 10:05 to 10:13
  const context = contextOf(view);
  assert.deepEqual(context.window, { from: at(5), to: at(13), barCount: 5 });
  assert.deepEqual(
    [context.firstClose, context.lastClose, context.change, context.changePct, context.high, context.low, context.range, context.upBars],
    [106, 110, 4, 3.7736, 111, 104, 7, 5], // 4 / 106 * 100 = 3.77358...
  );
  assert.equal(
    context.summary,
    'BTC/USD 1min: 5 bars from 2026-12-13 10:05 to 2026-12-13 10:09 UTC; close moved from 106 to 110 (+4, +3.7736%); low 104, high 111; 5 up, 0 down, 0 flat; no gaps in the data.',
  );
});

test('pan moves the window; zoom keeps the edge under the mouse', () => {
  const start = latestView(data, 5);
  const back = pan(start, 0.5, data); // drag right by half the width: 4 minutes older
  assert.deepEqual(contextOf(back).window, { from: at(1), to: at(9), barCount: 8 });
  assert.deepEqual([contextOf(back).firstClose, contextOf(back).lastClose], [102, 109]);

  const wider = zoom(start, 0.5, 1, data); // zoom in at the right edge: limited to 10 candles wide
  assert.deepEqual(contextOf(wider).window, { from: at(3), to: at(13), barCount: 7 });
});

test('fractional views are rounded, so the same view always gives the same JSON', () => {
  const view = { from: at(5) + 0.4, to: at(13) - 0.4, pinned: true };
  assert.deepEqual(viewWindow(view), { from: at(5), to: at(13) });
  assert.equal(JSON.stringify(contextOf(view)), JSON.stringify(contextOf({ ...view })));
});

test('quality comes from Trust Trace, as in the chart', () => {
  const series = createSeries(MINUTE);
  const trust = createTrustTrace(MINUTE);
  for (const candle of [CANDLES[0], CANDLES[1], CANDLES[1], CANDLES[5]]) trust.record(ingest(series, { kind: 'candle', candle }));
  trust.record(ingest(series, { kind: 'tick', time: at(2), price: 1 }));
  const window = { from: at(0), to: at(10) };
  const context = getContext(series.candles, window, { ...meta, quality: trustQuality(trust.events(), window.from, window.to) });
  assert.deepEqual(context.quality, { gaps: 1, duplicatesIgnored: 1, outOfOrderIgnored: 1, disconnects: 0 });
  assert.match(context.summary, /1 gap in the data/);
});

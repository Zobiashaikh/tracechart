import assert from 'node:assert/strict';
import { test } from 'node:test';
import { MINUTE } from '../core/model/combine';
import { createSeries, ingest } from '../core/model/series';
import { createTrustTrace, trustQuality, TRUST_LIMIT } from '../core/model/trust';
import type { Candle, Update } from '../core/model/types';
import { markerAt } from '../core/render/markers';

const at = (minute: number) => Date.UTC(2026, 11, 13, 10, minute);
const candle = (minute: number, close = 11): Candle => ({ time: at(minute), open: 10, high: 20, low: 5, close });

/** The same path the chart uses: ingest, then record. */
function setup() {
  const series = createSeries(MINUTE);
  const trust = createTrustTrace(MINUTE);
  const feed = (update: Update) => trust.record(ingest(series, update));
  return { series, trust, feed };
}

test('each bad update gives exactly one expected event', () => {
  const { trust, feed } = setup();
  feed({ kind: 'candle', candle: candle(0) });
  feed({ kind: 'candle', candle: candle(1) });
  assert.equal(trust.events().length, 0, 'normal candles are not events');

  feed({ kind: 'candle', candle: candle(1) }); // identical
  feed({ kind: 'tick', time: at(0) + 5000, price: 12 }); // older
  feed({ kind: 'candle', candle: candle(5) }); // 3 missing
  feed({ kind: 'disconnect', time: at(5) + 7000 });
  feed({ kind: 'reconnect', time: at(5) + 9000 });
  feed({ kind: 'backfill', candle: candle(3) }); // fills part of the hole
  feed({ kind: 'tick', time: at(5), price: 11 }); // same price: info only, not an event
  feed({ kind: 'candle', candle: candle(5, 13) }); // live revision: not an event

  const events = trust.events();
  assert.deepEqual(events.map((e) => [e.kind, e.letter, e.severity]), [
    ['duplicate', 'D', 'warning'],
    ['out_of_order', 'O', 'warning'],
    ['discontinuity', 'G', 'warning'],
    ['disconnect', 'X', 'warning'],
    ['reconnect', 'R', 'info'],
    ['backfilled', 'B', 'info'],
  ]);
  assert.deepEqual([events[2].time, events[2].end, events[2].missing], [at(2), at(5), 3], 'gap spans the missing minutes');
  assert.equal(events[0].message, 'Duplicate candle at 10:01 UTC. Ignored: identical to the stored candle.');
  assert.equal(events[1].message, 'Out-of-order update for 10:00 UTC. Ignored: older than latest candle.');
  assert.equal(events[2].message, 'Gap: 3 missing candles, 10:02 UTC to 10:04 UTC. Left empty: no candles were invented.');
  assert.match(events[3].message, /^Feed disconnected at 10:05:07 UTC/);
  assert.deepEqual(trust.counts(), { duplicate: 1, out_of_order: 1, discontinuity: 1, disconnect: 1, reconnect: 1, backfilled: 1 });
});

test('the list keeps the newest 200; counters keep counting', () => {
  const { trust, feed } = setup();
  feed({ kind: 'candle', candle: candle(0) });
  for (let i = 0; i < 250; i++) feed({ kind: 'candle', candle: candle(0) });
  assert.equal(trust.events().length, TRUST_LIMIT);
  assert.equal(trust.counts().duplicate, 250);
  trust.clear();
  assert.equal(trust.events().length, 0);
  assert.equal(trust.counts().duplicate, 0);
});

test('quality inside a window, as the Agent View uses it', () => {
  const { trust, feed } = setup();
  feed({ kind: 'candle', candle: candle(0) });
  feed({ kind: 'candle', candle: candle(4) }); // gap 10:01-10:03
  feed({ kind: 'candle', candle: candle(4) }); // duplicate at 10:04
  feed({ kind: 'tick', time: at(1), price: 1 }); // out of order at 10:01
  feed({ kind: 'disconnect', time: at(4) + 1 });
  assert.deepEqual(trustQuality(trust.events(), at(0), at(10)), { duplicatesIgnored: 1, outOfOrderIgnored: 1, gaps: 1, disconnects: 1 });
  assert.deepEqual(trustQuality(trust.events(), at(2), at(3)), { duplicatesIgnored: 0, outOfOrderIgnored: 0, gaps: 1, disconnects: 0 });
  assert.deepEqual(trustQuality(trust.events(), at(5), at(10)), { duplicatesIgnored: 0, outOfOrderIgnored: 0, gaps: 0, disconnects: 0 });
});

test('markers can be found under the pointer, including anywhere on a gap', () => {
  const { trust, feed } = setup();
  feed({ kind: 'candle', candle: candle(0) });
  feed({ kind: 'candle', candle: candle(5) }); // gap 10:01-10:05
  feed({ kind: 'candle', candle: candle(5) }); // duplicate at 10:05
  const view = { from: at(0), to: at(10), pinned: false };
  // 1000 px wide, so one minute is 100 px. The marker lane is 33 px below the plot (height 400).
  const [gap, duplicate] = trust.events();
  assert.equal(markerAt(trust.events(), view, 1000, 400, { x: 250, y: 433 }), gap, 'middle of the gap');
  assert.equal(markerAt(trust.events(), view, 1000, 400, { x: 552, y: 431 }), duplicate);
  assert.equal(markerAt(trust.events(), view, 1000, 400, { x: 550, y: 300 }), null, 'not in the lane');
  assert.equal(markerAt(trust.events(), view, 1000, 400, { x: 900, y: 433 }), null);
});

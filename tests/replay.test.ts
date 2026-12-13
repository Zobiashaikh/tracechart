import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createLiveSession } from '../core/live/session';
import { createReplay, type Fault } from '../core/live/replay';
import { MINUTE } from '../core/model/combine';
import { createSeries, ingest } from '../core/model/series';
import { createTrustTrace } from '../core/model/trust';
import type { Candle, Update } from '../core/model/types';

const at = (minute: number) => Date.UTC(2026, 11, 13, 10, minute);
const LAST: Candle = { time: at(0), open: 100, high: 101, low: 99, close: 100 };

/** A stand-in for the chart: the same ingest + Trust Trace path. */
function fakeChart() {
  const series = createSeries(MINUTE);
  const trust = createTrustTrace(MINUTE);
  const chart = {
    pushUpdate: (update: Update) => trust.record(ingest(series, update)),
    setHistory(candles: Candle[]) {
      series.candles = [];
      trust.clear();
      candles.forEach((candle) => trust.record(ingest(series, { kind: 'candle', candle })));
    },
    backfill: (candles: readonly Candle[]) => candles.forEach((candle) => trust.record(ingest(series, { kind: 'backfill', candle }))),
    latestTime: () => series.candles.at(-1)?.time,
  };
  chart.setHistory([LAST]);
  return { chart, series, trust };
}

function replayWith(fault: Fault, stepsBefore = 8) {
  const { chart, series, trust } = fakeChart();
  const replay = createReplay(chart, LAST, { random: () => 0.5 });
  for (let i = 0; i < stepsBefore; i++) replay.step();
  replay.inject(fault);
  for (let i = 0; i < 4; i++) replay.step();
  return { kinds: trust.events().map((e) => e.kind), series, trust, replay };
}

test('synthetic prices build candles with no events', () => {
  const { kinds, series } = replayWith('duplicate', 0);
  assert.ok(series.candles.length >= 2);
  assert.deepEqual(kinds, ['duplicate']);
  assert.deepEqual(replayWith('duplicate').kinds, ['duplicate'], 'also mid-candle');
});

test('each fault button gives its Trust Trace event', () => {
  assert.deepEqual(replayWith('out_of_order').kinds, ['out_of_order']);
  const gap = replayWith('gap');
  assert.deepEqual(gap.kinds, ['discontinuity']);
  assert.equal(gap.trust.events()[0].missing, 3);
  const outage = replayWith('disconnect');
  assert.deepEqual(outage.kinds, ['disconnect', 'reconnect']);
});

test('replay is never "live", and stops completely', () => {
  const { chart, series } = fakeChart();
  const replay = createReplay(chart, LAST);
  assert.equal(replay.state(), 'replay');
  replay.inject('disconnect');
  assert.equal(replay.state(), 'replay-disconnected');
  replay.stop();
  const count = series.candles.length;
  for (let i = 0; i < 20; i++) replay.step();
  replay.inject('gap');
  assert.equal(series.candles.length, count);
});

test('exiting replay: cleared chart, then live history and ticks as normal', async () => {
  const { chart, series, trust } = fakeChart();
  const replay = createReplay(chart, LAST, { random: () => 0.5 });
  for (let i = 0; i < 30; i++) replay.step();
  replay.inject('gap');
  replay.stop();
  chart.setHistory([]); // what the page does on "Exit replay"
  assert.equal(series.candles.length, 0);
  assert.equal(trust.events().length, 0, 'replay faults do not leak into live data');

  const live: Candle[] = [{ time: at(0), open: 1, high: 2, low: 1, close: 2 }, { time: at(1), open: 2, high: 3, low: 2, close: 3 }];
  const session = createLiveSession({ chart, loadHistory: async () => live, wait: async () => {}, now: () => 0 });
  const synced = session.connected(); // resubscribe
  session.message({ type: 'tick', time: at(2) / 1000, price: 4 }); // held until history is in
  await synced;
  session.message({ type: 'status', state: 'live' });
  assert.deepEqual(series.candles.map((c) => c.close), [2, 3, 4]);
  assert.equal(session.badge(), 'LIVE');
});

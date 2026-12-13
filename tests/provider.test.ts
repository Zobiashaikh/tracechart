import assert from 'node:assert/strict';
import { test } from 'node:test';
import { joinProvider, mergeBar } from '../core/model/combine';

const H = 3_600_000;
const T = Date.UTC(2026, 11, 13, 9);
const c = (time: number, open: number, high: number, low: number, close: number) => ({ time, open, high, low, close });

test('provider 1h history keeps its bars; the newest is updated from 1-minute data', () => {
  const provider = [c(T - H, 90, 101, 85, 100), c(T, 100, 110, 95, 105)];
  const minutes = [c(T + 50 * 60_000, 104, 112, 103, 111), c(T + H + 60_000, 111, 113, 109, 112)];
  assert.deepEqual(joinProvider(provider, minutes, H), [
    c(T - H, 90, 101, 85, 100),
    c(T, 100, 112, 95, 111), // provider open and low, new high and close
    c(T + H, 111, 113, 109, 112), // a new hour from live data
  ]);
});

test('without provider bars it is the combined view; minutes older than the provider are ignored', () => {
  assert.deepEqual(joinProvider([], [c(T, 1, 2, 0, 1)], H), [c(T, 1, 2, 0, 1)]);
  assert.deepEqual(joinProvider([c(T, 5, 6, 4, 5)], [c(T - H, 1, 2, 0, 1)], H), [c(T, 5, 6, 4, 5)]);
  assert.deepEqual(mergeBar(c(T, 5, 6, 4, 5), c(T + H, 1, 2, 0, 1)), c(T + H, 1, 2, 0, 1), 'different bucket: unchanged');
});

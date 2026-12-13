import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createCandleSource } from '../server/candles';

const ok = { status: 'ok', values: [{ datetime: '2026-12-13 11:28:00', open: '2', high: '3', low: '1', close: '2' }] };

test('history is cached for a minute, failures for 15 seconds', async () => {
  let calls = 0;
  let time = 0;
  let fail = false;
  const fetcher = (async (url: URL, init: RequestInit) => {
    calls++;
    assert.ok(!String(url).includes('SECRET'), 'key is not in the address');
    assert.equal((init.headers as Record<string, string>).Authorization, 'apikey SECRET');
    if (fail) throw new Error('down');
    return new Response(JSON.stringify(ok));
  }) as unknown as typeof fetch;
  const load = createCandleSource(() => 'SECRET', fetcher, () => time);

  assert.equal((await load('BTC/USD')).length, 1);
  await load('BTC/USD');
  assert.equal(calls, 1);
  time = 60_000;
  fail = true;
  await assert.rejects(load('BTC/USD'), /down/);
  time = 70_000;
  await assert.rejects(load('BTC/USD'));
  assert.equal(calls, 2, 'failure is remembered');
  time = 75_001;
  fail = false;
  await load('BTC/USD');
  assert.equal(calls, 3);
});

test('a missing key becomes a rejected promise, not a crash', async () => {
  const load = createCandleSource(() => {
    throw new Error('No API key');
  });
  await assert.rejects(load('BTC/USD'), /No API key/);
});

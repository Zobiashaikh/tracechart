import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createCandlesHandler } from '../server/candles';

async function call(handler: ReturnType<typeof createCandlesHandler>, url: string) {
  let status = 0;
  let body = '';
  const response = { writeHead: (code: number) => (status = code), end: (text: string) => (body = text) };
  await handler({ method: 'GET', url } as never, response as never);
  return { status, body };
}

test('candles are cached and the key never leaks', async () => {
  let calls = 0;
  let time = 0;
  const ok = { status: 'ok', values: [{ datetime: '2026-12-13 11:28:00', open: '2', high: '3', low: '1', close: '2' }] };
  const handler = createCandlesHandler(() => 'SECRET', (async () => (calls++, new Response(JSON.stringify(ok)))) as typeof fetch, () => time);
  await call(handler, '/?symbol=BTC/USD&interval=1min');
  const second = await call(handler, '/?symbol=BTC/USD&interval=1min');
  assert.equal(calls, 1);
  assert.equal(JSON.parse(second.body).candles.length, 1);
  time = 61_000;
  await call(handler, '/?symbol=BTC/USD');
  assert.equal(calls, 2);
  assert.equal((await call(handler, '/?symbol=../x')).status, 400);
  assert.equal((await call(handler, '/?symbol=BTC/USD&interval=9')).status, 400);

  const failing = createCandlesHandler(() => 'SECRET', (async () => { throw new Error('bad SECRET'); }) as typeof fetch);
  const result = await call(failing, '/?symbol=BTC/USD');
  assert.equal(result.status, 502);
  assert.ok(!result.body.includes('SECRET'));
});

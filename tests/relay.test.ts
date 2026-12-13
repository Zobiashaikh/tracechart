import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { test } from 'node:test';
import { WebSocket, WebSocketServer } from 'ws';
import type { ServerMessage } from '../core/live/protocol';
import { createRelay } from '../server/relay';

test('one upstream for all browsers; reconnects, resubscribes and backfills first', { timeout: 15_000 }, async () => {
  // A stand-in for Twelve Data on this computer.
  const feed = new WebSocketServer({ port: 0 });
  await once(feed, 'listening');
  const connections: WebSocket[] = [];
  let subscriptions = 0;
  const price = (socket: WebSocket, value: number) =>
    socket.send(JSON.stringify({ event: 'price', symbol: 'BTC/USD', timestamp: 60, price: value }));
  feed.on('connection', (socket) => {
    connections.push(socket);
    socket.on('message', (raw) => {
      if (JSON.parse(String(raw)).action !== 'subscribe') return;
      subscriptions++;
      socket.send(JSON.stringify({ event: 'subscribe-status', status: 'ok', success: [{ symbol: 'BTC/USD' }] }));
    });
  });

  const lines: string[] = [];
  let finishBackfill = () => {};
  const relay = createRelay({
    getKey: () => 'SECRET',
    connect: () => new WebSocket(`ws://localhost:${(feed.address() as AddressInfo).port}`),
    fetchHistory: () => new Promise((resolve) => (finishBackfill = () => resolve([{ time: 0, open: 1, high: 1, low: 1, close: 1 }]))),
    log: (text) => lines.push(text),
  });
  const server = createServer();
  relay.attach(server);
  server.listen(0);
  await once(server, 'listening');

  const received: ServerMessage[][] = [[], []];
  const browsers = received.map((inbox) => {
    const browser = new WebSocket(`ws://localhost:${(server.address() as AddressInfo).port}/ws`);
    browser.on('message', (raw) => inbox.push(JSON.parse(String(raw))));
    return browser;
  });
  const until = async (condition: () => boolean) => {
    while (!condition()) await new Promise((resolve) => setTimeout(resolve, 20));
  };
  const has = (match: (m: ServerMessage) => boolean) => () => received.every((inbox) => inbox.some(match));

  await until(has((m) => m.type === 'status' && m.state === 'live'));
  assert.equal(connections.length, 1, 'two browsers, one upstream');

  received.forEach((inbox) => (inbox.length = 0));
  connections[0].close();
  await until(() => subscriptions === 2);
  price(connections[1], 5); // arrives while the backfill is still running
  await new Promise((resolve) => setTimeout(resolve, 100));
  assert.ok(!received[0].some((m) => m.type === 'tick'), 'tick is held');
  finishBackfill();
  await until(has((m) => m.type === 'tick'));
  await until(has((m) => m.type === 'status' && m.state === 'live'));

  // Every tick carries "at", the server arrival time in ms, next to the unchanged "time" and "price".
  const tick = received[0].find((m) => m.type === 'tick');
  assert.ok(tick && tick.type === 'tick');
  assert.equal(tick.time, 60);
  assert.equal(tick.price, 5);
  assert.ok(Number.isInteger(tick.at) && Math.abs(tick.at! - Date.now()) < 10_000);
  const late = new WebSocket(`ws://localhost:${(server.address() as AddressInfo).port}/ws`);
  const recent = await new Promise<ServerMessage>((resolve) =>
    late.on('message', (raw) => {
      const message = JSON.parse(String(raw)) as ServerMessage;
      if (message.type === 'recent') resolve(message);
    }),
  );
  late.terminate();
  assert.ok(recent.type === 'recent' && recent.ticks.length === 1);
  assert.deepEqual(recent.ticks[0], { time: 60, price: 5, at: tick.at });

  const order = received[0].map((m) => (m.type === 'status' ? m.state : m.type));
  assert.deepEqual(order.filter((x) => x !== 'recent'), ['reconnecting', 'backfill', 'tick', 'live']);
  assert.ok(!lines.join(' ').includes('SECRET'));

  browsers.forEach((browser) => browser.terminate());
  relay.close();
  server.close();
  feed.close();
});

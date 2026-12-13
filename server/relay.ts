// One upstream connection to Twelve Data, shared by every browser.
import type { IncomingMessage, Server } from 'node:http';
import type { Duplex } from 'node:stream';
import { WebSocket, WebSocketServer } from 'ws';
import { parseUpstream } from '../adapters/twelvedata';
import { backoffDelay } from '../core/live/backoff';
import type { FeedState, FeedStatus, ServerMessage } from '../core/live/protocol';
import type { Candle } from '../core/model/types';
import { fetchCandles, HISTORY_SIZE } from './candles';

const SYMBOL = 'BTC/USD';
const HEARTBEAT_MS = 10_000;
const SILENCE_MS = 30_000; // the feed answers every heartbeat, so this long without anything means dead
const OFFLINE_AFTER = 5; // failed attempts
const RECENT_MS = 120_000;

export interface RelayOptions {
  getKey: () => string;
  connect?: (url: string) => WebSocket;
  fetchHistory?: (size: number) => Promise<Candle[]>;
  log?: (text: string) => void;
}

export function createRelay({
  getKey,
  connect = (url) => new WebSocket(url),
  fetchHistory = (size) => fetchCandles(getKey(), SYMBOL, '1min', size),
  log = (text) => console.log(`[feed] ${text}`),
}: RelayOptions) {
  const browsers = new WebSocketServer({ noServer: true, maxPayload: 1024 });
  let upstream: WebSocket | null = null;
  let state: FeedState = 'reconnecting';
  let attempt = 0;
  let lastMessageAt = 0;
  let lostAt: number | null = null; // when the feed dropped, until it has been backfilled
  let held: ServerMessage[] | null = null; // ticks waiting behind a backfill
  let recent: { at: number; time: number; price: number }[] = [];
  let retry: NodeJS.Timeout | undefined;
  let closed = false;
  let lastTickAt: number | null = null;
  const disconnects: number[] = [];

  const send = (message: ServerMessage) => {
    const text = JSON.stringify(message);
    for (const browser of browsers.clients) if (browser.readyState === WebSocket.OPEN) browser.send(text);
  };
  const setState = (next: FeedState) => {
    if (next !== state) log(next);
    state = next;
    send({ type: 'status', state });
  };

  async function backfill(since: number, tries = 0): Promise<void> {
    const size = Math.min(HISTORY_SIZE, Math.ceil((Date.now() - since) / 60_000) + 5);
    try {
      const candles = await fetchHistory(size);
      if (!closed) send({ type: 'backfill', candles });
      log(`backfilled ${candles.length} minutes`);
    } catch {
      log('backfill failed');
      if (!closed && tries < 4) setTimeout(() => void backfill(since, tries + 1), backoffDelay(tries + 2)).unref();
    }
  }

  async function subscribed() {
    if (lostAt === null) return setState('live');
    const since = lostAt;
    const socket = upstream;
    held = [];
    await backfill(since); // history first, then the ticks that arrived meanwhile
    if (upstream !== socket) return; // dropped again: lostAt is kept for the next try
    lostAt = null;
    held?.forEach(send);
    held = null;
    setState('live');
  }

  function open() {
    if (closed) return;
    let socket: WebSocket;
    try {
      socket = connect(`wss://ws.twelvedata.com/v1/quotes/price?apikey=${getKey()}`);
    } catch {
      log('cannot connect: check the key in .env');
      return schedule();
    }
    upstream = socket;
    lastMessageAt = Date.now();
    let subscribedHere = false;
    socket.on('open', () => {
      lastMessageAt = Date.now();
      socket.send(JSON.stringify({ action: 'subscribe', params: { symbols: SYMBOL } }));
    });
    socket.on('message', (raw) => {
      lastMessageAt = Date.now();
      const message = parseUpstream(String(raw), SYMBOL);
      if (message.kind === 'subscribed') {
        if (message.ok) {
          subscribedHere = true;
          void subscribed();
        }
        else {
          log('subscription refused');
          socket.close();
        }
      } else if (message.kind === 'tick') {
        attempt = 0;
        lastTickAt = Date.now();
        const { time, price } = message;
        recent.push({ at: Date.now(), time, price });
        recent = recent.filter((tick) => Date.now() - tick.at <= RECENT_MS);
        const at = Date.now();
        if (held) held.push({ type: 'tick', time, price, at });
        else send({ type: 'tick', time, price, at });
      }
    });
    // Error details are not logged: they could contain the address, which holds the key.
    socket.on('error', () => log('connection error'));
    socket.on('close', () => {
      if (upstream !== socket) return;
      if (subscribedHere && !closed) {
        disconnects.push(Date.now());
        if (disconnects.length > 1000) disconnects.shift();
      }
      upstream = null;
      held = null;
      schedule();
    });
  }

  function schedule() {
    if (closed) return;
    if (state === 'live') lostAt ??= lastMessageAt;
    const delay = backoffDelay(attempt++);
    setState(attempt > OFFLINE_AFTER ? 'offline' : 'reconnecting');
    log(`retry in ${delay} ms`);
    retry = setTimeout(open, delay);
  }

  const heartbeat = setInterval(() => {
    if (upstream?.readyState === WebSocket.OPEN) upstream.send(JSON.stringify({ action: 'heartbeat' }));
    if (upstream && Date.now() - lastMessageAt > SILENCE_MS) upstream.terminate();
    send({ type: 'status', state }); // also tells browsers that our server is still there
  }, HEARTBEAT_MS);

  browsers.on('connection', (browser) => {
    browser.on('error', () => browser.terminate());
    browser.send(JSON.stringify({ type: 'status', state } satisfies ServerMessage));
    const ticks = recent.filter((tick) => Date.now() - tick.at <= RECENT_MS).map(({ time, price, at }) => ({ time, price, at }));
    browser.send(JSON.stringify({ type: 'recent', ticks } satisfies ServerMessage));
  });

  const upgrade = (request: IncomingMessage, socket: Duplex, head: Buffer) => {
    if (request.url?.split('?')[0] !== '/ws') return; // leave other upgrades (Vite reload) alone
    browsers.handleUpgrade(request, socket, head, (browser) => browsers.emit('connection', browser, request));
  };

  open();

  const close = () => {
    closed = true;
    clearTimeout(retry);
    clearInterval(heartbeat);
    upstream?.terminate();
    for (const browser of browsers.clients) browser.terminate();
  };

  return {
    status: (): FeedStatus => ({ state, lastTickAt, disconnects }),
    attach(server: Server) {
      server.on('upgrade', upgrade);
      server.once('close', close);
    },
    close,
  };
}

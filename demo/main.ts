import { createChart } from '../core/api/chart';
import { backoffDelay } from '../core/live/backoff';
import { createLiveSession } from '../core/live/session';
import { TIMEFRAMES } from '../core/model/combine';
import type { CandleResponse } from '../server/candles';

const element = <T extends HTMLElement>(selector: string) => document.querySelector<T>(selector)!;
const statusLine = element('#status');
const badge = element('#badge');

const chart = createChart(element('#chart'));
const session = createLiveSession({
  chart,
  async loadHistory() {
    const response = await fetch('/api/candles?symbol=BTC/USD&interval=1min', { signal: AbortSignal.timeout(20_000) });
    const body = (await response.json()) as CandleResponse & { error?: string };
    if (!response.ok) throw new Error(body.error ?? `HTTP ${response.status}`);
    return body.candles;
  },
  wait: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  now: Date.now,
  onHistory(error) {
    statusLine.textContent = error ? `Could not load history: ${error}` : 'BTC/USD, times in UTC';
  },
});

let socket: WebSocket;
let attempt = 0;
let retry: number | undefined;
let lastMessageAt = 0;

function connect() {
  socket = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`);
  lastMessageAt = Date.now();
  socket.onopen = () => {
    attempt = 0;
    lastMessageAt = Date.now();
    void session.connected();
  };
  socket.onmessage = (event) => {
    lastMessageAt = Date.now();
    session.message(JSON.parse(String(event.data)));
    showBadge();
  };
  socket.onclose = drop;
}

function drop() {
  socket.onopen = socket.onmessage = socket.onclose = null;
  socket.close();
  session.disconnected();
  showBadge();
  retry = window.setTimeout(connect, backoffDelay(attempt++));
}

function showBadge() {
  const state = session.badge();
  badge.textContent = state;
  badge.dataset.state = state;
}

const ticker = window.setInterval(() => {
  // Our server sends something every 10 seconds; long silence means the connection is dead.
  if (socket.onclose && Date.now() - lastMessageAt > 30_000) drop();
  showBadge();
}, 1000);

const buttons = element('#timeframes');
for (const [name, intervalMs] of Object.entries(TIMEFRAMES)) {
  const button = document.createElement('button');
  button.textContent = name;
  button.setAttribute('aria-pressed', String(name === '1m'));
  button.onclick = () => {
    for (const other of buttons.children) other.setAttribute('aria-pressed', String(other === button));
    chart.setTimeframe(intervalMs);
  };
  buttons.appendChild(button);
}

connect();
showBadge();

import.meta.hot?.dispose(() => {
  clearInterval(ticker);
  clearTimeout(retry);
  session.stop();
  socket.onclose = null;
  socket.close();
  buttons.replaceChildren();
  chart.destroy();
});

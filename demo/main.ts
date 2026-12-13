import { createChart } from '../core/api/chart';
import { backoffDelay } from '../core/live/backoff';
import { createReplay, type Fault } from '../core/live/replay';
import { createLiveSession } from '../core/live/session';
import { TIMEFRAMES } from '../core/model/combine';
import type { CandleResponse } from '../server/candles';

const element = <T extends HTMLElement>(selector: string) => document.querySelector<T>(selector)!;
const statusLine = element('#status');
const badge = element('#badge');
const banner = element('#replay-banner');
const replayButton = element<HTMLButtonElement>('#replay');
const faults = element('#faults');

async function fetchCandles(limit?: number) {
  const response = await fetch(`/api/candles?symbol=BTC/USD&interval=1min${limit ? `&limit=${limit}` : ''}`, {
    signal: AbortSignal.timeout(20_000),
  });
  const body = (await response.json()) as CandleResponse & { error?: string };
  if (!response.ok) throw new Error(body.error ?? `HTTP ${response.status}`);
  return body.candles;
}

const chart = createChart(element('#chart'));
const session = createLiveSession({
  chart,
  loadHistory: () => fetchCandles(),
  wait: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  now: Date.now,
  onHistory(error) {
    if (mode === 'live') statusLine.textContent = error ? `Could not load history: ${error}` : 'BTC/USD, times in UTC';
  },
});

let mode: 'live' | 'replay' = 'live';
let socket: WebSocket | null = null;
let attempt = 0;
let retry: number | undefined;
let lastMessageAt = 0;

function connect() {
  const next = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`);
  socket = next;
  lastMessageAt = Date.now();
  next.onopen = () => {
    attempt = 0;
    lastMessageAt = Date.now();
    void session.connected();
  };
  next.onmessage = (event) => {
    lastMessageAt = Date.now();
    session.message(JSON.parse(String(event.data)));
    showBadge();
  };
  next.onclose = drop;
}

/** Closes the live socket without reconnecting (for replay and page reloads). */
function closeLive() {
  clearTimeout(retry);
  if (!socket) return;
  socket.onopen = socket.onmessage = socket.onclose = null;
  socket.close();
  socket = null;
}

function drop() {
  closeLive();
  session.disconnected();
  showBadge();
  retry = window.setTimeout(connect, backoffDelay(attempt++));
}

function showBadge() {
  // Replay data is never shown as LIVE.
  const state = mode === 'replay' ? 'REPLAY' : session.badge();
  badge.textContent = state;
  badge.dataset.state = state;
  chart.setConnectionState(mode === 'replay' ? (replay?.state() ?? 'replay') : state.toLowerCase());
}

// ---- Replay / chaos demo ----
let replay: ReturnType<typeof createReplay> | null = null;
let replayTimer: number | undefined;
let replayToken = 0;

async function startReplay() {
  if (mode === 'replay') return;
  mode = 'replay';
  const token = ++replayToken;
  closeLive(); // live paused: nothing is sent to or read from /ws while replaying
  session.stop();
  document.body.classList.add('replaying');
  replayButton.textContent = 'Exit replay';
  statusLine.textContent = 'Loading the last 120 candles...';
  showBadge();
  try {
    const candles = await fetchCandles(120);
    if (token !== replayToken) return; // exited meanwhile
    chart.setHistory(candles);
    replay = createReplay(chart, candles[candles.length - 1]);
    replayTimer = window.setInterval(() => {
      replay?.step();
      showBadge();
    }, 1000);
    statusLine.textContent = 'Simulated prices from the last 120 real candles. Try the fault buttons.';
  } catch (error) {
    if (token === replayToken) statusLine.textContent = `Could not start replay: ${error instanceof Error ? error.message : error}`;
  }
}

function stopReplay() {
  replayToken++;
  clearInterval(replayTimer);
  replay?.stop();
  replay = null;
}

function exitReplay() {
  if (mode !== 'replay') return;
  stopReplay();
  mode = 'live';
  chart.setHistory([]); // drop every simulated candle and event
  document.body.classList.remove('replaying');
  replayButton.textContent = 'Replay';
  statusLine.textContent = 'Reconnecting to live data...';
  attempt = 0;
  connect(); // resubscribes; history is loaded again before live prices are applied
  showBadge();
}

replayButton.onclick = () => (mode === 'replay' ? exitReplay() : void startReplay());
for (const button of faults.querySelectorAll<HTMLButtonElement>('button[data-fault]')) {
  button.onclick = () => {
    replay?.inject(button.dataset.fault as Fault);
    showBadge();
  };
}

const ticker = window.setInterval(() => {
  // Our server sends something every 10 seconds; long silence means the connection is dead.
  if (mode === 'live' && socket && Date.now() - lastMessageAt > 30_000) drop();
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
  stopReplay();
  session.stop();
  closeLive();
  buttons.replaceChildren();
  chart.destroy();
});

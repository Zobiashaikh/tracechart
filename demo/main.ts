// Installed first: the "Destroy proof" button counts what the chart leaves behind (demo only, never in core).
import { installInstrument, type ActiveCounts } from './instrument';
import { createChart, type Chart } from '../core/api/chart';
import { backoffDelay } from '../core/live/backoff';
import { createReplay, type Fault } from '../core/live/replay';
import { createLiveSession } from '../core/live/session';
import { ARRIVAL_MS, ARRIVAL_NOTE } from '../core/model/arrival';
import { TIMEFRAMES } from '../core/model/combine';
import type { CandleResponse } from '../server/candles';

const element = <T extends HTMLElement>(selector: string) => document.querySelector<T>(selector)!;
const statusLine = element('#status');
const badge = element('#badge');
const banner = element('#replay-banner');
const replayButton = element<HTMLButtonElement>('#replay');
const faults = element('#faults');
const chartHost = element('#chart');
const proofButton = element<HTMLButtonElement>('#destroy-proof');
const proofLine = element('#proof');
const probe = installInstrument();
const baseline = probe.counts(); // the page before any chart exists

async function fetchSeries(interval: string, limit?: number) {
  const response = await fetch(`/api/candles?symbol=BTC/USD&interval=${interval}${limit ? `&limit=${limit}` : ''}`, {
    signal: AbortSignal.timeout(20_000),
  });
  const body = (await response.json()) as CandleResponse & { error?: string };
  if (!response.ok) throw new Error(body.error ?? `HTTP ${response.status}`);
  return body;
}
const fetchCandles = async (limit?: number) => (await fetchSeries('1min', limit)).candles;

// 1h and 1D use the provider's own history (the 1-minute history only covers about 3.5 days).
const PROVIDER_INTERVALS = new Map<number, [string, string]>([
  [TIMEFRAMES['1h'], ['1h', '1h']],
  [TIMEFRAMES['1D'], ['1day', '1D']],
]);
let timeframeToken = 0;
let timeframeNote: string | null = null;

async function loadTimeframeHistory(intervalMs: number) {
  const token = ++timeframeToken;
  timeframeNote = null;
  const names = PROVIDER_INTERVALS.get(intervalMs);
  if (!names || mode !== 'live') return;
  const [interval, label] = names;
  try {
    const body = await fetchSeries(interval, 500);
    if (token !== timeframeToken || mode !== 'live') return; // the user moved on: drop this answer
    if (body.source !== 'provider') throw new Error('not available');
    chart.setTimeframeHistory(intervalMs, body.candles);
  } catch {
    if (token !== timeframeToken || mode !== 'live') return;
    timeframeNote = `${label}: real ${label} history unavailable, built from 1-minute data (about 3.5 days)`;
  }
  showStatus();
}

const waits = new Set<number>(); // the session's retry waits, so a teardown can cancel them
let chart: Chart;
let session: ReturnType<typeof createLiveSession>;
function build() {
  chart = createChart(chartHost);
  session = createLiveSession({
    chart,
    loadHistory: () => fetchCandles(),
    wait: (ms) =>
      new Promise((resolve) => {
        const id = window.setTimeout(() => {
          waits.delete(id);
          resolve(undefined);
        }, ms);
        waits.add(id);
      }),
    now: Date.now,
    onHistory(error) {
      if (mode === 'live') {
        historyError = error;
        showStatus();
      }
    },
  });
}
build();

let mode: 'live' | 'replay' = 'live';
let historyError: string | null = null;
let activeInterval = TIMEFRAMES['1m'] as number;

/** The live status line; the 1s view always says how it is built. */
function showStatus() {
  if (mode !== 'live') return;
  if (activeInterval === ARRIVAL_MS) statusLine.textContent = ARRIVAL_NOTE;
  else if (timeframeNote) statusLine.textContent = timeframeNote;
  else statusLine.textContent = historyError ? `Could not load history: ${historyError}` : 'BTC/USD, times in UTC';
}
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
  if (activeInterval === ARRIVAL_MS) selectTimeframe(TIMEFRAMES['1m']); // 1s needs live arrivals
  arrivalButton.disabled = true;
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
  arrivalButton.disabled = false;
  statusLine.textContent = 'Reconnecting to live data...';
  attempt = 0;
  connect(); // resubscribes; history is loaded again before live prices are applied
  void loadTimeframeHistory(activeInterval); // setHistory([]) dropped the 1h/1D history
  showBadge();
}

replayButton.onclick = () => (mode === 'replay' ? exitReplay() : void startReplay());
for (const button of faults.querySelectorAll<HTMLButtonElement>('button[data-fault]')) {
  button.onclick = () => {
    replay?.inject(button.dataset.fault as Fault);
    showBadge();
  };
}

const startTicker = () =>
  window.setInterval(() => {
    // Our server sends something every 10 seconds; long silence means the connection is dead.
    if (mode === 'live' && socket && Date.now() - lastMessageAt > 30_000) drop();
    showBadge();
  }, 1000);
let ticker = startTicker();

const buttons = element('#timeframes');
const timeframeButtons = new Map<number, HTMLButtonElement>();
function selectTimeframe(intervalMs: number) {
  activeInterval = intervalMs;
  for (const [interval, button] of timeframeButtons) button.setAttribute('aria-pressed', String(interval === intervalMs));
  chart.setTimeframe(intervalMs);
  void loadTimeframeHistory(intervalMs);
  showStatus();
}
for (const [name, intervalMs] of [['1s live', ARRIVAL_MS], ...Object.entries(TIMEFRAMES)] as [string, number][]) {
  const button = document.createElement('button');
  button.type = 'button';
  button.textContent = name;
  if (intervalMs === ARRIVAL_MS) {
    button.className = 'arrival';
    button.title = ARRIVAL_NOTE;
  }
  button.onclick = () => selectTimeframe(intervalMs);
  timeframeButtons.set(intervalMs, button);
  buttons.appendChild(button);
}
const arrivalButton = timeframeButtons.get(ARRIVAL_MS)!;
selectTimeframe(TIMEFRAMES['1m']);

connect();
showBadge();

/** Stops everything the demo itself runs around the chart (socket, ticker, replay, waits). */
function pauseDemo() {
  clearInterval(ticker);
  stopReplay();
  session.stop();
  closeLive();
  for (const id of waits) clearTimeout(id);
  waits.clear();
}

// ---- Destroy proof: destroy the chart, show what is still active, then rebuild and reconnect ----
const chartOnly = (counts: ActiveCounts) =>
  Object.fromEntries(Object.entries(counts).map(([key, value]) => [key, value - baseline[key as keyof ActiveCounts]])) as unknown as ActiveCounts;
const describe = (c: ActiveCounts, nodes: number) =>
  `listeners ${c.listeners}, timers ${c.timers + c.intervals}, frames ${c.frames}, observers ${c.observers}, nodes ${nodes}`;

proofButton.onclick = () => {
  if (mode === 'replay') {
    stopReplay();
    mode = 'live';
    document.body.classList.remove('replaying');
    replayButton.textContent = 'Replay';
    arrivalButton.disabled = false;
  }
  pauseDemo();
  const before = chartOnly(probe.counts());
  const beforeNodes = chartHost.getElementsByTagName('*').length;
  chart.destroy();
  const after = chartOnly(probe.counts());
  const afterNodes = chartHost.getElementsByTagName('*').length;
  const clean = Object.values(after).every((value) => value === 0) && afterNodes === 0;
  proofLine.textContent = `After destroy(): ${describe(after, afterNodes)} ${clean ? '✓' : '✗'} (before: ${describe(before, beforeNodes)})`;
  proofLine.dataset.ok = String(clean);

  // Rebuild and go live again.
  build();
  historyError = null;
  selectTimeframe(activeInterval);
  ticker = startTicker();
  attempt = 0;
  connect();
  showStatus();
  showBadge();
};

import.meta.hot?.dispose(() => {
  pauseDemo();
  buttons.replaceChildren();
  chart.destroy();
});

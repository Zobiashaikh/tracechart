// Installed first: the "Destroy proof" button counts what the chart leaves behind (demo only, never in core).
import { installInstrument, type ActiveCounts } from './instrument';
import { createChart, type Chart } from '../core/api/chart';
import { backoffDelay } from '../core/live/backoff';
import { createReplay, type Fault } from '../core/live/replay';
import { createLiveSession } from '../core/live/session';
import { ARRIVAL_MS, ARRIVAL_NOTE } from '../core/model/arrival';
import { TIMEFRAMES } from '../core/model/combine';
import type { CandleResponse } from '../server/candles';
import { LINK_INTERVALS, parseViewQuery, windowQuery } from '../core/view/link';

const element = <T extends HTMLElement>(selector: string) => document.querySelector<T>(selector)!;
const statusLine = element('#status');
const badge = element('#badge');
const banner = element('#replay-banner');
const replayButton = element<HTMLButtonElement>('#replay');
const replayLabel = replayButton.querySelector('span') ?? replayButton;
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

let chartStyle: 'candles' | 'area' = 'candles';
let chartTheme: 'dark' | 'light' = 'dark'; // always starts dark; not stored anywhere
const waits = new Set<number>(); // the session's retry waits, so a teardown can cancel them
let chart!: Chart; // assigned by build() below
let session: ReturnType<typeof createLiveSession>;
function build() {
  chart = createChart(chartHost, { panelHost: element('#panels'), style: chartStyle, theme: chartTheme });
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
    const message = JSON.parse(String(event.data));
    session.message(message);
    if (message.type === 'tick' && mode === 'live') showPrice(message.price);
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
  priceState.textContent = priceState.dataset.state = mode === 'replay' ? 'Simulated' : state;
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
  replayLabel.textContent = 'Exit replay';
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
  replayLabel.textContent = 'Replay';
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
    keepLinkAndSummary();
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
// A view link (?interval=&from=&to=) opens that exact window; bad values are ignored.
const linked = parseViewQuery(location.search);
selectTimeframe(linked && timeframeButtons.has(linked.intervalMs) ? linked.intervalMs : TIMEFRAMES['1m']);
if (linked && timeframeButtons.has(linked.intervalMs)) chart.showWindow(linked.from, linked.to);

// ---- Live price card: only derived numbers are kept, never the candles ----
const priceBox = element('#pc-price');
const priceChange = element('#pc-change');
const priceRange = element('#pc-range');
const priceState = element('#pc-state');
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
const money = (n: number) => n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
let lastPrice: number | null = null;
let flashTimer: number | undefined;
let day: { ago: number; high: number; low: number } | null = null; // 24h reference from our own history

function showPrice(price: number) {
  const before = lastPrice;
  lastPrice = price;
  const text = money(price);
  const old = before === null ? '' : money(before);
  const direction = before === null || price === before ? '' : price > before ? 'up' : 'down';
  const arrow = document.createElement('span');
  arrow.className = 'pc-arrow';
  arrow.textContent = direction === 'up' ? '▲' : direction === 'down' ? '▼' : '';
  const digits = [...text].map((char, i) => {
    const span = document.createElement('span');
    span.className = 'd';
    span.textContent = char;
    // Only the digits that changed flash (aligned from the right when the length changes).
    const j = i - (text.length - old.length);
    if (direction && !reducedMotion.matches && (j < 0 || old[j] !== char)) span.classList.add(direction);
    return span;
  });
  const unit = document.createElement('span');
  unit.className = 'unit';
  unit.textContent = 'USD';
  priceBox.replaceChildren(arrow, ...digits, unit);
  clearTimeout(flashTimer);
  cancelAnimationFrame(resizeFrame); // one timer at most
  if (direction) flashTimer = window.setTimeout(() => priceBox.querySelectorAll('.d').forEach((d) => d.classList.remove('up', 'down')), 600);
  if (day) {
    day.high = Math.max(day.high, price);
    day.low = Math.min(day.low, price);
  }
  showDay();
}

function showDay() {
  if (!day) return;
  const now = lastPrice;
  if (now !== null) {
    const change = now - day.ago;
    const pct = (change / day.ago) * 100;
    const sign = change >= 0 ? '+' : '−';
    priceChange.textContent = `${change >= 0 ? '▲' : '▼'} 24h ${sign}${money(Math.abs(change))} USD (${sign}${Math.abs(pct).toFixed(2)}%)`;
    priceChange.className = `pc-change ${change >= 0 ? 'up' : 'down'}`;
  }
  priceRange.textContent = `24h high ${money(day.high)} · 24h low ${money(day.low)}`;
}

async function loadDay() {
  if (mode !== 'live') return;
  try {
    const candles = await fetchCandles(1441);
    if (mode !== 'live' || candles.length < 2) return;
    const last = candles[candles.length - 1];
    const from = last.time - 24 * 3_600_000;
    const recent = candles.filter((c) => c.time >= from);
    day = { ago: recent[0].open, high: Math.max(...recent.map((c) => c.high)), low: Math.min(...recent.map((c) => c.low)) };
    if (lastPrice === null) showPrice(last.close);
    else showDay();
    chart.setReference?.(day.ago);
  } catch {
    // Keep the last numbers; the next refresh tries again.
  }
}
const startDayTimer = () => window.setInterval(() => void loadDay(), 60_000);
let dayTimer = startDayTimer();
void loadDay();

// ---- Page address follows the view (at most once a second), and a screen-reader summary ----
const liveSummary = element('#summary-live');
let lastSpoken = 0;
function keepLinkAndSummary() {
  if (mode !== 'live') return;
  const context = chart.getContext();
  if (Object.hasOwn(LINK_INTERVALS, context.interval)) {
    const search = `?${windowQuery(context.symbol, context.interval, context.window.from, context.window.to)}`;
    if (search !== location.search) history.replaceState(history.state, '', search); // no reload, no new entry
  }
  // Read out at most every 5 seconds, and only when the sentence changed.
  if (Date.now() - lastSpoken >= 5000 && context.summary !== liveSummary.textContent) {
    liveSummary.textContent = context.summary;
    lastSpoken = Date.now();
  }
}

// ---- Light / dark: CSS variables for the page, a palette for the canvas ----
const themeButton = element<HTMLButtonElement>('#theme');
themeButton.onclick = () => {
  chartTheme = chartTheme === 'dark' ? 'light' : 'dark';
  document.documentElement.dataset.theme = chartTheme;
  themeButton.setAttribute('aria-pressed', String(chartTheme === 'light'));
  themeButton.querySelector('span')!.textContent = chartTheme === 'light' ? 'Dark mode' : 'Light mode';
  chart.setTheme(chartTheme);
};

// ---- Candles | Area, and full screen ----
const styleButtons = { candles: element<HTMLButtonElement>('#style-candles'), area: element<HTMLButtonElement>('#style-area') };
function selectStyle(next: 'candles' | 'area') {
  chartStyle = next;
  for (const [name, button] of Object.entries(styleButtons)) button.setAttribute('aria-pressed', String(name === next));
  chart.setStyle(next);
}
styleButtons.candles.onclick = () => selectStyle('candles');
styleButtons.area.onclick = () => selectStyle('area');

const chartCard = element('#chart-card');
const fullButton = element<HTMLButtonElement>('#fullscreen');
const isFull = () => document.fullscreenElement === chartCard || chartCard.classList.contains('full');
let resizeFrame = 0;
function showFull() {
  fullButton.setAttribute('aria-pressed', String(isFull()));
  fullButton.textContent = isFull() ? '✕ Exit full screen' : '⛶ Full screen';
  cancelAnimationFrame(resizeFrame); // at most one waiting
  resizeFrame = requestAnimationFrame(() => chart.resize()); // after the layout has settled
}
fullButton.onclick = async () => {
  if (isFull()) {
    if (document.fullscreenElement) await document.exitFullscreen().catch(() => {});
    chartCard.classList.remove('full');
  } else {
    try {
      await chartCard.requestFullscreen();
    } catch {
      chartCard.classList.add('full'); // fallback: fixed position over the page
    }
  }
  showFull();
};
// Property handlers (not addEventListener), so a rebuild never stacks listeners.
document.onfullscreenchange = showFull;
document.onkeydown = (event) => {
  if (event.key === 'Escape' && chartCard.classList.contains('full')) {
    chartCard.classList.remove('full');
    showFull();
  }
};

connect();
showBadge();

/** Stops everything the demo itself runs around the chart (socket, ticker, replay, waits). */
function pauseDemo() {
  clearInterval(ticker);
  stopReplay();
  session.stop();
  closeLive();
  for (const id of waits) clearTimeout(id);
  clearTimeout(flashTimer);
  clearInterval(dayTimer);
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
    replayLabel.textContent = 'Replay';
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
  dayTimer = startDayTimer();
  attempt = 0;
  connect();
  void loadDay();
  showStatus();
  showBadge();
};

import.meta.hot?.dispose(() => {
  document.onfullscreenchange = document.onkeydown = null;
  pauseDemo();
  buttons.replaceChildren();
  chart.destroy();
});

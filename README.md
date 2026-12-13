# TraceChart

A lean live candlestick chart for BTC/USD, built from scratch: TypeScript, plain DOM, Canvas 2D,
Vite and a small Node server. No chart library and no UI framework; the chart core has zero
runtime dependencies. Data comes from Twelve Data (REST history plus WebSocket prices).

## Run it

You need Node 20+ and a Twelve Data key in `.env` (one line: the bare key, or `TWELVEDATA_API_KEY=...`).

```
npm install
npm run dev        # test page with live data: http://localhost:5173
npm run build      # typecheck + production build into dist/
npm start          # production server: http://localhost:3000 (PORT to change)
```

Checks: `npm run typecheck`, `npm test` (unit and contract tests), `npm run test:browser`
(destroy proof and data hygiene in headless Edge/Chrome), `npm run check:layout` (phone and
desktop layout, touch, layout shift; needs the key, uses live data).

## Chart API

```ts
import { createChart } from './core/api/chart';

const chart = createChart(document.getElementById('chart')!, { symbol: 'BTC/USD' });
chart.setHistory(candles);                                    // [{ time, open, high, low, close }], UTC epoch ms
const outcome = chart.pushUpdate({ kind: 'tick', time, price }); // live price; returns what ingest decided
chart.pushArrival(price, Date.now());                         // feeds the separate "1s live" view
chart.backfill(missedCandles);                                // after a reconnect, without resetting the view
chart.setTimeframe(5 * 60_000);                               // 1s (1000), 1m, 5m, 15m, 1h, 1D
const context = chart.getContext();                           // Viewport Contract: JSON of what is visible
const events = chart.getTrustTrace();                         // feed-quality events, oldest first
chart.setConnectionState('live');                             // shown in getContext()
chart.setStyle('area');                                       // or 'candles' (default); also createChart(el, { style })
chart.setReference(price24hAgo);                              // dotted "24h ago" line on 1m to 1h
window.addEventListener('orientationchange', () => chart.resize()); // also automatic via ResizeObserver
chart.destroy();                                              // removes every listener, timer, frame, observer, node
```

Other options: `showWindow(from, to)` opens an exact time window (used by view links),
`setTimeframeHistory(ms, candles)` takes the provider's own 1h/1D history, and `panelHost`
puts the Trust and Agent View panels in another element.

The server API for other teams (also as [/openapi.json](API.md#get-openapijson), OpenAPI 3.1) (`/api/candles`, `/api/chart-context`, `/ws`, `/llms.txt`) is in [API.md](API.md).
Every choice we made, and what we rejected, is in [DECISIONS.md](DECISIONS.md).

## Architecture

```
core/model   series store, the single ingest() decision function, timeframe combining, Trust Trace   pure
core/scale   time and price math, axis ticks                                                          pure
core/view    viewport (zoom, pan, pinned to live) and the Viewport Contract getContext()              pure
core/live    live session, reconnect backoff, replay/chaos simulator                                   pure
core/render  Canvas 2D drawing; markers and last-price geometry are pure helpers                       web
core/input   mouse, wheel and touch (pinch, drag, tap) turned into view actions                         web
core/ui      the Trust and Agent View side panels                                                       web
core/api     createChart(): wires the layers, one requestAnimationFrame per change                      web
server/      Node: keeps the API key, one upstream WebSocket relayed to all browsers, JSON API, rate limit
demo/        the test page
```

The pure layers have no DOM and no Node code (checked by a separate `tsc` pass with no DOM types),
so model, scale, view and live can be ported to Flutter/Dart one-to-one. Render, input, ui and api
are the web shell, about a third of the code.

## The two features

**Trust Trace.** Every incoming candle or price goes through one function, `ingest()`, which decides:
accepted, live revision, duplicate, out-of-order, gap, disconnect, reconnect, backfilled. The
problems are drawn as letter-and-shape markers under the candles (D, O, G, X, R, B; not colour
alone), listed in the Trust panel and returned by `getTrustTrace()`. Why it matters: a chart that
silently hides a dropped connection or a gap is lying; here you can see when the data is not perfect.

**Viewport Contract.** `chart.getContext()` returns deterministic JSON of exactly what is on screen:
symbol, interval, time window, open/high/low/close, change, bar count and the feed quality in that
window. The same pure function powers `/api/chart-context` on the server, so the same view gives
byte-identical JSON. The Agent View panel shows it live. Why it matters: an AI assistant or another
program can be told precisely what the user is looking at, instead of guessing from a screenshot.

## The demo page

- **Glass-card dashboard:** live price card, chart card, Trust card and Agent View card; one column on phones.
- **Live price card:** big last price where only the changed digits flash, with ▲/▼ as well as colour; 24h change,
  high and low from our own 1-minute history; says "Simulated" in Replay.
- **Candles | Area:** Area is a 2 px line through the closes with a soft gradient. Both modes have a glowing
  dot and a small card with time, O H L C and change under the mouse.
- **Full screen** for the chart card (Esc to leave), and a dotted **24h ago** reference line on 1m to 1h.
- **Copy for AI:** one button copies a plain-text block: the JSON facts of exactly what is on screen,
  the `/api/chart-context` URL that returns the same JSON from the server (tested), and a page address
  (`?interval=&from=&to=`) that reopens the same view; the address bar follows the view at most once a
  second. In the 1s view only the facts are copied, since that view exists only in this browser.
  The raw JSON is under "Show raw JSON".
- **Screen readers:** the Agent View sentence is read out (aria-live, at most every 5 s, only when it changes).
- Footer links: GitHub, README, API.md, DECISIONS.md, /llms.txt, /openapi.json.

## Edge cases

- Duplicate candle (same time, same data): ignored and counted. An identical live price is normal
  (info level), not a fault.
- Same time, changed data on the newest candle: accepted as a live revision.
- Older than the newest candle: ignored and recorded as out-of-order.
- Gap bigger than one interval: recorded as a gap. A missing candle is never invented.
- Disconnect: reconnect with backoff (1 s doubling to 30 s, with jitter), then re-fetch the missed
  minutes (backfill) before applying held prices. The badge says LIVE only if a price arrived in the last 15 s.
- NaN, empty data, flat price: rejected or padded so the chart never breaks.
- Symbol or timeframe change while a request is in flight: stale answers are dropped (generation token).
- Replay mode: simulated data has a banner and a REPLAY badge, is never shown as LIVE, and is never sent to the server.

## How destroy() is proven

`npm run test:browser` builds a test page, opens it in real headless Edge or Chrome, and wraps the
browser's own `addEventListener` (including AbortSignal removal), timers, intervals,
`requestAnimationFrame` and `ResizeObserver` so it can count what is still active. It then runs the
chart through everything (history, live prices, all replay faults, timeframes, backfill, panels,
mouse, wheel, tap, copy) and calls `destroy()`. It checks 0 listeners, 0 timers, 0 intervals,
0 frames, 0 observers and no chart nodes left, then 2 seconds later, then after 50 more create and
destroy cycles. The demo has a **Destroy proof** button that does the same on the live page, shows
the counts before and after, then rebuilds the chart and reconnects.

## Data protection, honestly

Anything shown in a browser can be read by its user. We keep the API key on the server (it is never
sent to the browser), keep the series out of globals, the DOM, data attributes and browser storage
(checked by `npm run test:browser`), and rate-limit the API (600 requests a minute per address),
but we cannot stop someone copying data they can see.

## Limits

- BTC/USD only.
- The "1s live" view is built from the time each price reached our server, not exchange time:
  Twelve Data timestamps are rounded to the minute. It opens pre-filled with the prices our server
  received in the last 2 minutes, then keeps up to 10 minutes. Seconds with no price have no bar;
  a new bar opens at the previous close (after a quiet spell of more than 5 s, at its own first price).
- 1m, 5m and 15m come from 5000 one-minute candles (about 3.5 days). 1h and 1D use Twelve Data's own
  hourly and daily history (500 bars each); if that cannot be loaded, the status line says so and
  they are built from the 1-minute candles (1D then shows only about 3 bars).

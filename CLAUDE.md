# TraceChart

Hackathon project. **Code freeze: 19:12 Dubai time (UTC+4), 13 December 2026.**

## How to work with the user

- The user is not a programmer: small steps, plain words.
- After each step, say what to open and what they should see.
- NEVER print the API key or ask the user to paste it. It lives in `.env`
  (created by the user, gitignored). It is currently a bare key on one line;
  also accept `TWELVEDATA_API_KEY=...`.

## Product

"TraceChart", a lean charting library built from scratch:
TypeScript + vanilla DOM + Canvas 2D + Vite, with a small Node server.

- **Forbidden:** Chart.js, TradingView Lightweight Charts, uPlot, ECharts, D3,
  React, Vue, Angular.
- The core has **zero runtime dependencies**.

## Second phase (later, do NOT build yet)

- **Trust Trace:** feed-quality events shown on the chart and in an API.
- **Viewport Contract:** `chart.getContext()` returns deterministic JSON of
  exactly what is visible.

So design the ingestion code NOW so that every decision (duplicate, revision,
out-of-order, gap, disconnect, reconnect) goes through **ONE function** that can
emit a quality event.

## Architecture (strictly separate)

Pure layers have no DOM, so they can be ported to Flutter.

| Folder | Contents |
|---|---|
| `core/model` | series store + candle aggregator, normalized to UTC epoch |
| `core/scale` | time and price math, pure functions |
| `core/view` | viewport state (visible range, zoom, pan) |
| `core/render` | Canvas renderer behind a small interface; draw only visible bars; redraw via one `requestAnimationFrame`, only when state changed; handle `devicePixelRatio` and `ResizeObserver` |
| `core/input` | pointer events (mouse + touch) turned into view actions |
| `core/api` | `createChart(container, options)` with `setHistory()`, `pushUpdate()`, `setTimeframe()`, `resize()`, `destroy()` |
| `server/` | Node proxy holding the key in `.env`, relaying history + live feed |
| `demo/` | test page |

## Ingestion rules

- Same timestamp + identical data = exact duplicate (ignore, count).
  **Applies to candles only.** An identical live price is recorded as an
  info-level `repeated_price`, not a feed fault.
- Live timestamps are only minute-precision: ticks inside the same minute are
  ordered by arrival, and the last to arrive is the close.
- Keep a `DECISIONS.md`: one short entry per decision (chose, rejected, why).
- Same timestamp + changed data on the latest candle = legitimate live revision
  (accept).
- Older than the latest accepted candle = out-of-order (ignore, record).
- Gap bigger than the interval = record "time discontinuity". NEVER invent a
  candle.
- Guard against NaN, empty data and flat price (add padding).
- Ignore stale async responses with a generation token on symbol/timeframe
  changes.
- `destroy()` removes every listener, observer, timer, animation frame and
  socket.

## Feed facts (captured 13 December 2026, BTC/USD)

- WebSocket `price` events are **price updates, not candles**: `timestamp`
  (UTC epoch **seconds**) and `price`. No volume, no OHLC.
- All 27 captured price events had timestamps on a whole minute. Many share one
  timestamp, some with identical price. So an identical repeat is not proof that
  the message was sent twice.
- Other events: `subscribe-status`, `heartbeat`.
- REST `/time_series` returns 1-minute candles, **newest first**, prices as
  **strings**, `datetime` as text (UTC when `timezone=UTC` is requested), no
  volume.

## Commands

- `npm run dev` : test page with live data on http://localhost:5173 (one command)
- `npm run build` then `npm start` : production server on http://localhost:3000 (`PORT` to change)
- Public API contract: `API.md` (keep it, `server/llms.ts` and `tests/contract.test.ts` in step)
- `npm run capture` : record 30 raw feed messages into `captures/` (gitignored)
- `npm run typecheck` : check the TypeScript (pure layers are checked without DOM)
- `npm test` : unit tests (`tests/`)
- `npm run test:browser` : destroy() proof + data hygiene in headless Edge/Chrome (`-- --soak` adds a heap soak; `SOAK_MS` sets its length, default 120000)
- `npm run check:layout` : phone + desktop layout, touch and layout-shift check with live data; screenshots in `captures/layout/`

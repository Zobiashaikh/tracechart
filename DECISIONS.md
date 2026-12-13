# Decisions

Each entry: what we chose, what we rejected, and why.

1. **Repeated live price.** Chose: record it as info-level `repeated_price`. Rejected: counting it as a duplicate. Why: live times are only minute-precision, so it may be a real second trade.
2. **Order inside a minute.** Chose: arrival order; last to arrive is the close. Rejected: sorting by timestamp. Why: the timestamps are all the same.
3. **One ingestion function (`ingest`).** Chose: every candle, tick, disconnect and reconnect returns one outcome. Rejected: checks spread over the loader and the chart. Why: Trust Trace can listen in one place.
4. **Gaps.** Chose: store the candle, report `discontinuity` with the number missing. Rejected: filling with flat candles. Why: never invent data.
5. **Time axis.** Chose: position by real time, so gaps show as empty space. Rejected: placing candles side by side by index. Why: missing data should be visible.
6. **History order.** Chose: sort a history snapshot before ingesting. Rejected: ingesting newest-first as received. Why: that would report almost every row as out-of-order.
7. **Older identical candle.** Chose: `duplicate`; older changed candle is `out_of_order` and ignored. Rejected: rewriting old candles. Why: only the latest candle is legitimately revised live.
8. **Bigger timeframes.** Chose: combine 1-minute candles (days are UTC days). Rejected: asking the server per timeframe. Why: fewer API credits and one source of truth.
9. **Feed adapter.** Chose: `adapters/`, outside the core. Rejected: parsing inside the model. Why: the organizers' own feed can be plugged in.
10. **Server.** Chose: our request handler mounted inside the Vite dev server. Rejected: a second process or extra tool to run both. Why: one command for the user.
11. **Cache.** Chose: in memory for 60 seconds, errors included, 500 candles per request. Rejected: fetching on every page load. Why: saves API credits.
12. **Key.** Chose: sent in a request header by the server only. Rejected: key in the URL or in the browser. Why: it cannot leak to the page or logs.
13. **Axis times.** Chose: UTC, labelled. Rejected: the viewer's local time. Why: the same on every machine.
14. **Tests.** Chose: Node's test runner, loaded through `tsx` (already installed). Rejected: a test framework. Why: no new dependencies.
15. **Pinned view.** Chose: scroll by the amount the latest candle moved, only if it was in view. Rejected: jumping to the newest candle. Why: keeps the user's zoom and position.
16. **Upstream connection.** Chose: the server holds one Twelve Data WebSocket and relays it to every browser. Rejected: one per browser, or browsers connecting directly. Why: respects the plan's connection limit and keeps the key on the server.
17. **Reconnect.** Chose: doubling waits from 1s to a 30s cap, minus up to 30% random jitter. Rejected: a fixed interval. Why: does not hammer the feed, and clients don't all return at the same instant.
18. **Backfill after reconnect.** Chose: re-fetch the missed minutes and send them before the held ticks; `ingest` treats them as `backfilled`. Rejected: leaving a hole, or sending history as normal candles. Why: normal candles older than the latest are rejected as out-of-order.
19. **Browser ordering.** Chose: hold ticks until history is loaded; the server replays the last 2 minutes of ticks to new browsers. Rejected: applying ticks at once. Why: the 60s cache would otherwise leave a one-minute hole.
20. **LIVE badge.** Chose: LIVE only if a tick arrived in the last 15s; connected but quiet shows OFFLINE. Rejected: LIVE whenever the socket is open. Why: an open socket does not prove prices are arriving.
21. **Production vs dev server.** Chose: `server/index.ts` (`npm start`) for the built page; dev mounts the same handlers inside Vite. Rejected: two separate implementations. Why: same behaviour, one command each.
22. **History size.** Chose: 5000 one-minute candles (about 3.5 days), still one credit. Rejected: 500. Why: 1h and 1D would have almost nothing to show. Replaces the 500 in entry 11.
23. **First partial bucket.** Chose: hide a first 5m to 1D candle that starts before the data does. Rejected: showing it. Why: its open and range would be wrong.
24. **`ws` and `tsx`.** Chose: both are server dependencies. Rejected: hand-written WebSocket code, or a separate server compile step. Why: the core still has zero runtime dependencies.
25. **API contract.** Chose: three plain JSON endpoints (`/api/health`, `/api/candles`, `/api/chart-context`) with no version prefix, all times in UTC epoch ms, documented in `API.md` and `/llms.txt`, and pinned by a contract test against the real server. Rejected: a versioned path, or making other teams read our demo code. Why: another team must use it without our page; the test keeps the shape from drifting.
26. **CORS.** Chose: `Access-Control-Allow-Origin: *` on every `/api` answer, preflight answered, `/ws` open to any origin. Rejected: an allow-list of origins. Why: callers need no credentials and we hold no user data; the key never leaves the server.
27. **Error format.** Chose: always `{"error","code"}` JSON with a fixed code list and the matching HTTP status; unknown `/api` paths are 404 JSON. Added `BAD_REQUEST` (bad method, malformed or too-long URL) and `RATE_LIMITED` (429) to the requested list. Rejected: HTML error pages or raw exception text. Why: programs can branch on `code`, and no stack trace or key can leak.
28. **Context on the server from shared pure code.** Chose: `core/view/context.ts` `getContext()` with no DOM, rounding to fixed decimals, called by the server now and by the browser chart later. Rejected: separate server and browser versions. Why: one definition of the numbers, the same JSON everywhere, and it can be ported.
29. **Rate limiting.** Chose: a fixed one-minute window of 120 requests per IP address, in memory, with `Retry-After: 60`. Rejected: no limit, or a shared store. Why: it protects our Twelve Data credits with no new dependency. Behind a proxy every caller shares one IP; that is not handled yet.
30. **Symbols.** Chose: only `BTC/USD` is accepted (strict pattern plus an allow-list). Rejected: passing any symbol through to Twelve Data. Why: each new symbol costs credits on an 8-per-minute plan, and the live feed is BTC/USD only.
31. **Bigger intervals in the API.** Chose: `/api/candles` and `/api/chart-context` build 5min to 1day from the cached 1-minute data with the chart's own `combineComplete`. Rejected: one upstream request per interval. Why: one credit serves every interval, and API and chart agree.

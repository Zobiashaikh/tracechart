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

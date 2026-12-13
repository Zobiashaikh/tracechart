/** Served at /llms.txt: a short guide for AI agents. At most 15 lines. */
export const LLMS_TXT = `# TraceChart API: BTC/USD market data as JSON. No auth, CORS open, times are UTC epoch milliseconds.
GET /api/health -> {ok, feed:"live|reconnecting|offline", lastTickAt: ms|null, uptimeSec}
GET /api/candles?symbol=BTC/USD&interval=1min&limit=200 -> {symbol, interval, intervalMs, source, candles:[{time,open,high,low,close}]}
  time = start of the bar, oldest first, no volume. interval: 1min|5min|15min|1h|1day. limit: 1..5000 (default 5000).
  source "provider" = Twelve Data's own series (1min, 1h, 1day: 500 bars); "combined" = built from 1-minute bars.
GET /api/chart-context?symbol=BTC/USD&interval=1min&from=<ms>&to=<ms> -> facts about the bars starting in [from, to).
  Leave out from and to for the latest 60 bars. Fields: window{from,to,barCount}, firstClose, lastClose, change,
  changePct (percent), high, low, range, upBars, downBars, flatBars, quality{gaps,duplicatesIgnored,outOfOrderIgnored,
  disconnects}, connection{state}, generatedAt, summary (one factual sentence about the data, never advice).
  Quote these numbers instead of computing your own; null means the window has no bars.
Errors: {"error":"message","code":"BAD_SYMBOL|BAD_INTERVAL|BAD_RANGE|BAD_REQUEST|RATE_LIMITED|UPSTREAM|NOT_FOUND|INTERNAL"}
Live: WebSocket /ws sends {"type":"tick","time":<epoch SECONDS, minute-rounded>,"price":n,"at":<server arrival epoch ms>},
  {"type":"status","state":"live|reconnecting|offline"}, {"type":"recent","ticks":[{time,price,at}]} once on connect,
  {"type":"backfill","candles":[...]} after a feed outage.
Limits: 600 requests per minute per IP (HTTP 429). Only BTC/USD is available. Full docs: API.md in the repository.
`;

# TraceChart API

Live and historical **BTC/USD** prices as plain JSON, plus a live WebSocket.
No API key or login is needed by the caller: the Twelve Data key stays on our server.

- **Base URL:** wherever the server runs, for example `http://localhost:3000` (`npm start`) or `http://localhost:5173` (`npm run dev`).
- **Times:** UTC, epoch **milliseconds**. The one exception is the `time` field of WebSocket ticks, which is in epoch **seconds**, as the feed sends it. Ticks also carry `at`, in epoch ms.
- **Candles:** `time` is the start of the bar, oldest first. There is no volume.
- **Intervals:** `1min`, `5min`, `15min`, `1h`, `1day`. Bigger bars are built from the last 5000 one-minute bars (about 3.5 days), so `1day` has only 3 or 4 bars. A first bar that starts before the data does is left out.
- **Symbols:** only `BTC/USD` for now. It is case-insensitive, and `BTC%2FUSD` works too.
- **CORS:** every `/api` answer has `Access-Control-Allow-Origin: *`, and `OPTIONS` preflight is answered. `/ws` accepts any origin.
- **Freshness:** history is cached for 60 seconds, to save API credits. A failed upstream request is retried after 15 seconds.

## GET /api/health

Is the server up, and is the live feed flowing?

```
GET /api/health
```
```json
{ "ok": true, "feed": "live", "lastTickAt": 1797163561234, "uptimeSec": 842 }
```
- `feed` is `live`, `reconnecting` or `offline`. This is the server's connection to Twelve Data.
- `lastTickAt` is when the last live price arrived, or `null` if none has arrived yet. If it is more than about 15 seconds old, treat the data as not live.

## GET /api/candles

Historical bars.

| Parameter | Required | Values | Default |
|---|---|---|---|
| `symbol` | no | `BTC/USD` | `BTC/USD` |
| `interval` | no | `1min` `5min` `15min` `1h` `1day` | `1min` |
| `limit` | no | 1 to 5000: only the newest N bars | 5000 |

```
GET /api/candles?symbol=BTC/USD&interval=1min&limit=2
```
```json
{
  "symbol": "BTC/USD",
  "interval": "1min",
  "intervalMs": 60000,
  "source": "provider",
  "candles": [
    { "time": 1797163380000, "open": 47815.01, "high": 47830, "low": 47815, "close": 47823.39 },
    { "time": 1797163440000, "open": 47823.39, "high": 47841.2, "low": 47820.05, "close": 47838.1 }
  ]
}
```
A minute with no trades is missing from the list. Gaps are never filled with made-up bars.

`source` says where the bars come from:

| Interval | `source` | Bars |
|---|---|---|
| `1min` | `provider` | Twelve Data 1-minute series, newest 5000 (about 3.5 days), cached 60 s |
| `5min`, `15min` | `combined` | built from the 1-minute bars; a first bucket that starts before the data is left out |
| `1h`, `1day` | `provider` | Twelve Data's own 1h / 1day series, newest 500, cached 5 min (1h) and 30 min (1day) |
| `1h`, `1day` | `combined` | only if that series fails: built from the 1-minute bars instead |

`/api/chart-context` uses exactly the same bars as `/api/candles` for each interval. A daily bar starts at 00:00 UTC.

## GET /api/chart-context

The **Viewport Contract**: plain facts about the bars in one time window. The same data and window always give the same JSON, apart from `generatedAt`.

| Parameter | Required | Values | Default |
|---|---|---|---|
| `symbol` | no | `BTC/USD` | `BTC/USD` |
| `interval` | no | `1min` `5min` `15min` `1h` `1day` | `1min` |
| `from`, `to` | together or not at all | epoch ms; bars whose **start** is in `[from, to)` | the latest 60 bars |

```
GET /api/chart-context?symbol=BTC/USD&interval=1min&from=1797156000000&to=1797156360000
```
```json
{
  "symbol": "BTC/USD",
  "interval": "1min",
  "window": { "from": 1797156000000, "to": 1797156360000, "barCount": 5 },
  "firstClose": 104,
  "lastClose": 97,
  "change": -7,
  "changePct": -6.7308,
  "high": 110,
  "low": 95,
  "range": 15,
  "upBars": 2,
  "downBars": 2,
  "flatBars": 1,
  "quality": { "gaps": 1, "duplicatesIgnored": 0, "outOfOrderIgnored": 0, "disconnects": 0 },
  "connection": { "state": "live" },
  "generatedAt": 1797163561234,
  "summary": "BTC/USD 1min: 5 bars from 2026-12-13 10:00 to 2026-12-13 10:05 UTC; close moved from 104 to 97 (-7, -6.7308%); low 95, high 110; 2 up, 2 down, 1 flat; 1 gap in the data."
}
```
(The prices in this example are small test numbers. They are taken from the automated tests.)

| Field | Meaning |
|---|---|
| `window.barCount` | bars found in the window |
| `firstClose`, `lastClose` | close of the first and last bar in the window |
| `change`, `changePct` | `lastClose - firstClose`, and the same as a percent of `firstClose` (4 decimals) |
| `high`, `low`, `range` | highest high, lowest low, and `high - low` |
| `upBars`, `downBars`, `flatBars` | bars that closed above, below, or equal to their open |
| `quality.gaps` | places where one or more bars are missing between two bars in the window |
| `quality.disconnects` | times the server lost the live feed inside the window (counted since the server started) |
| `quality.duplicatesIgnored`, `quality.outOfOrderIgnored` | always `0` for now (the server does not track these yet) |
| `connection.state` | the server's feed state right now |
| `summary` | one sentence that only restates the numbers above. Never a prediction or advice. |

An empty window gives `null` for the price fields, and a sentence such as `"BTC/USD 1min: no bars between ... UTC."`.

## GET /openapi.json

The same contract as an OpenAPI 3.1 document (paths, parameters, schemas, error format; the `/ws` messages are described in its `info.description`).

## GET /llms.txt

A plain-text guide for AI agents, at most 15 lines.

## Errors

Every error is JSON with a short message and a fixed code. It never includes HTML or a stack trace.

```json
{ "error": "Supported intervals: 1min, 5min, 15min, 1h, 1day", "code": "BAD_INTERVAL" }
```

| Status | `code` | When |
|---|---|---|
| 400 | `BAD_SYMBOL` | symbol malformed or not supported |
| 400 | `BAD_INTERVAL` | interval not in the list |
| 400 | `BAD_RANGE` | `limit`, `from` or `to` not a whole number in range; only one of `from`/`to`; `from >= to` |
| 400 / 405 / 414 | `BAD_REQUEST` | malformed URL, a method other than GET, or a URL longer than 2048 characters |
| 404 | `NOT_FOUND` | unknown `/api/...` path |
| 429 | `RATE_LIMITED` | more than 600 requests a minute from one caller (`Retry-After: 60`); behind a proxy (when `PORT` or `TRUST_PROXY=1` is set) the caller is the first `X-Forwarded-For` address |
| 502 | `UPSTREAM` | Twelve Data could not be reached or refused the request |
| 500 | `INTERNAL` | anything unexpected |

## WebSocket /ws

Connect to `ws://<host>/ws` (or `wss://` on HTTPS). It only sends: messages you send are ignored. Every message is JSON with a `type`.

| `type` | When | Example |
|---|---|---|
| `status` | on connect, on every change, and every 10 s as a keep-alive | `{"type":"status","state":"live"}` |
| `recent` | once, right after connecting: the last 2 minutes of prices | `{"type":"recent","ticks":[{"time":1797163500,"price":47838.1,"at":1797163531207}]}` |
| `tick` | each live price | `{"type":"tick","time":1797163560,"price":47840.14,"at":1797163574612}` |
| `backfill` | after the server's feed came back: the bars it missed | `{"type":"backfill","candles":[{"time":1797163380000,"open":47815.01,"high":47830,"low":47815,"close":47823.39}]}` |

In a tick, `time` is the feed's timestamp in epoch **seconds**, rounded to the minute by Twelve Data. `at` is when the price reached our server, in epoch **ms**; older servers may leave it out. The demo's **1s live** view is built from `at`: it shows arrival time at our server, not exchange time.

`state` is `live`, `reconnecting` or `offline`. Live prices carry only minute-precision timestamps, so several ticks share one `time`. Treat the last one to arrive as the latest price.

If you hear nothing for 30 seconds, the connection is dead. Reconnect after waiting 1, 2, 4… up to 30 seconds.

## How to plug this into another frontend

1. **Draw history:** call `GET /api/candles?symbol=BTC/USD&interval=1min&limit=500`, and draw `candles` (times are UTC epoch ms).
2. **Go live:** open `new WebSocket("ws://<host>/ws")`. For each `tick`, update the newest bar: bar start = `Math.floor(time * 1000 / 60000) * 60000`. A new start begins a new bar. Merge `recent` and `backfill` the same way, so there are no holes.
3. **Describe the view:** when the user zooms or pans, call `GET /api/chart-context?interval=1min&from=<left edge ms>&to=<right edge ms>`, and show `summary` and `quality`. Use `GET /api/health` for a LIVE / OFFLINE badge.

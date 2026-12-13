// Served at /openapi.json (OpenAPI 3.1). Keep in step with API.md, llms.ts and tests/contract.test.ts.
const candle = {
  type: 'object',
  required: ['time', 'open', 'high', 'low', 'close'],
  properties: {
    time: { type: 'integer', description: 'Bar start, UTC epoch milliseconds' },
    open: { type: 'number' },
    high: { type: 'number' },
    low: { type: 'number' },
    close: { type: 'number' },
  },
};
const symbol = { name: 'symbol', in: 'query', schema: { type: 'string', enum: ['BTC/USD'], default: 'BTC/USD' } };
const interval = { name: 'interval', in: 'query', schema: { type: 'string', enum: ['1min', '5min', '15min', '1h', '1day'], default: '1min' } };
const errors = {
  '400': { description: 'Bad symbol, interval, range or request', content: { 'application/json': { schema: { $ref: '#/components/schemas/Error' } } } },
  '429': { description: 'More than 600 requests a minute from one address; see Retry-After', content: { 'application/json': { schema: { $ref: '#/components/schemas/Error' } } } },
  '502': { description: 'The data source failed', content: { 'application/json': { schema: { $ref: '#/components/schemas/Error' } } } },
};

export const OPENAPI = {
  openapi: '3.1.0',
  info: {
    title: 'TraceChart API',
    version: '1.0.0',
    description:
      'BTC/USD market data as JSON. No auth, CORS open, times are UTC epoch milliseconds. ' +
      'Live: WebSocket /ws sends {"type":"tick","time":<epoch seconds, minute-rounded>,"price":n,"at":<server arrival epoch ms>}, ' +
      '{"type":"status","state":"live|reconnecting|offline"}, {"type":"recent","ticks":[{time,price,at}]} once on connect, ' +
      'and {"type":"backfill","candles":[...]} after a feed outage. Full docs: API.md.',
  },
  paths: {
    '/api/health': {
      get: {
        summary: 'Server and feed status',
        responses: {
          '200': {
            description: 'OK',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: {
                    ok: { type: 'boolean' },
                    feed: { type: 'string', enum: ['live', 'reconnecting', 'offline'] },
                    lastTickAt: { type: ['integer', 'null'] },
                    uptimeSec: { type: 'integer' },
                  },
                },
              },
            },
          },
        },
      },
    },
    '/api/candles': {
      get: {
        summary: 'Historical bars, oldest first',
        parameters: [symbol, interval, { name: 'limit', in: 'query', schema: { type: 'integer', minimum: 1, maximum: 5000, default: 5000 } }],
        responses: {
          '200': {
            description: 'OK',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: {
                    symbol: { type: 'string' },
                    interval: { type: 'string' },
                    intervalMs: { type: 'integer' },
                    source: { type: 'string', enum: ['provider', 'combined'], description: 'provider = Twelve Data series; combined = built from 1-minute bars' },
                    candles: { type: 'array', items: candle },
                  },
                },
              },
            },
          },
          ...errors,
        },
      },
    },
    '/api/chart-context': {
      get: {
        summary: 'Deterministic facts about the bars starting in [from, to); the latest 60 bars without from/to',
        parameters: [
          symbol,
          interval,
          { name: 'from', in: 'query', schema: { type: 'integer', minimum: 0 } },
          { name: 'to', in: 'query', schema: { type: 'integer', minimum: 0 } },
        ],
        responses: {
          '200': {
            description: 'The Viewport Contract (same JSON as chart.getContext() in the browser for the same window)',
            content: { 'application/json': { schema: { type: 'object' } } },
          },
          ...errors,
        },
      },
    },
  },
  components: {
    schemas: {
      Error: {
        type: 'object',
        required: ['error', 'code'],
        properties: {
          error: { type: 'string' },
          code: { type: 'string', enum: ['BAD_SYMBOL', 'BAD_INTERVAL', 'BAD_RANGE', 'BAD_REQUEST', 'RATE_LIMITED', 'UPSTREAM', 'NOT_FOUND', 'INTERNAL'] },
        },
      },
    },
  },
};

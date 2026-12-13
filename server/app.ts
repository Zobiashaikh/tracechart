import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { WebSocket } from 'ws';
import { createApi, isApiPath } from './api';
import { createCandleSource, createNativeSource, fetchCandles } from './candles';
import { createRelay } from './relay';
import { createStaticHandler } from './static';

export interface ServerOptions {
  getKey: () => string;
  port?: number;
  /** Replaces fetch for Twelve Data requests (tests). */
  fetcher?: typeof fetch;
  /** Replaces the Twelve Data WebSocket (tests). */
  connect?: (url: string) => WebSocket;
  staticDir?: string;
  rateLimit?: number;
  /** Use X-Forwarded-For for the rate limit (set when running behind a proxy). */
  trustProxy?: boolean;
  log?: (text: string) => void;
}

export interface RunningServer {
  server: Server;
  port: number;
  close(): Promise<void>;
}

/** The whole backend: built page, JSON API, /llms.txt and the /ws relay. */
export function startServer(options: ServerOptions): Promise<RunningServer> {
  const { getKey, fetcher = fetch } = options;
  const relay = createRelay({
    getKey,
    connect: options.connect,
    fetchHistory: (size) => fetchCandles(getKey(), 'BTC/USD', '1min', size, fetcher),
    log: options.log,
  });
  const api = createApi({
    loadMinutes: createCandleSource(getKey, fetcher),
    loadNative: createNativeSource(getKey, fetcher),
    feed: relay.status,
    secret: getKey,
    rateLimit: options.rateLimit,
    trustProxy: options.trustProxy,
  });
  const files = createStaticHandler(options.staticDir ?? 'dist');

  const server = createServer((request, response) => {
    const path = (request.url ?? '/').split('?')[0];
    void (isApiPath(path) ? api(request, response) : files(request, response));
  });
  server.requestTimeout = 30_000;
  relay.attach(server);

  return new Promise((resolve, reject) => {
    server.once('error', (error) => {
      relay.close();
      reject(error);
    });
    server.listen(options.port ?? 3000, () =>
      resolve({
        server,
        port: (server.address() as AddressInfo).port,
        close: () =>
          new Promise((done) => {
            relay.close();
            server.closeAllConnections();
            server.close(() => done());
          }),
      }),
    );
  });
}

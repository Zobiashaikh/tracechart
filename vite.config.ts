import type { Server } from 'node:http';
import { defineConfig } from 'vite';
import { createApi, isApiPath } from './server/api';
import { createCandleSource, createNativeSource } from './server/candles';
import { readKey } from './server/key';
import { createRelay } from './server/relay';

export default defineConfig({
  root: 'demo',
  build: { outDir: '../dist', emptyOutDir: true },
  // cors: false, because Vite's own CORS handling would answer /api preflight requests before ours.
  server: { port: 5173, strictPort: true, cors: false },
  plugins: [
    {
      // Runs the same backend inside the dev server, so one command starts everything.
      name: 'tracechart-api',
      configureServer(server) {
        const relay = server.httpServer ? createRelay({ getKey: readKey }) : null;
        const api = createApi({
          loadMinutes: createCandleSource(readKey),
          loadNative: createNativeSource(readKey),
          feed: () => relay?.status() ?? { state: 'offline', lastTickAt: null, disconnects: [] },
          secret: readKey,
        });
        // Added before Vite's own middleware, so /api paths never fall through to the page.
        server.middlewares.use((request, response, next) => {
          if (isApiPath((request.url ?? '/').split('?')[0])) void api(request, response);
          else next();
        });
        if (relay) relay.attach(server.httpServer as Server);
      },
    },
  ],
});

import type { Server } from 'node:http';
import { defineConfig } from 'vite';
import { createCandlesHandler } from './server/candles';
import { readKey } from './server/key';
import { createRelay } from './server/relay';

export default defineConfig({
  root: 'demo',
  build: { outDir: '../dist', emptyOutDir: true },
  server: { port: 5173, strictPort: true },
  plugins: [
    {
      // Runs our Node server parts inside the dev server, so one command starts everything.
      name: 'tracechart-api',
      configureServer(server) {
        server.middlewares.use('/api/candles', createCandlesHandler(readKey));
        if (server.httpServer) createRelay({ getKey: readKey }).attach(server.httpServer as Server);
      },
    },
  ],
});

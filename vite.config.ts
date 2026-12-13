import { defineConfig } from 'vite';
import { createCandlesHandler } from './server/candles';
import { readKey } from './server/key';

export default defineConfig({
  root: 'demo',
  build: { outDir: '../dist', emptyOutDir: true },
  server: { port: 5173 },
  plugins: [
    {
      // Runs our Node proxy inside the dev server, so one command starts everything.
      name: 'tracechart-api',
      configureServer(server) {
        server.middlewares.use('/api/candles', createCandlesHandler(readKey));
      },
    },
  ],
});

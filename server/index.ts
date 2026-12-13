// Production server: built page, /api/candles and /ws. Run `npm run build` first, then `npm start`.
import { createServer } from 'node:http';
import { createCandlesHandler } from './candles';
import { readKey } from './key';
import { createRelay } from './relay';
import { createStaticHandler } from './static';

const port = Number(process.env.PORT) || 3000;
const candles = createCandlesHandler(readKey);
const files = createStaticHandler('dist');

const server = createServer((request, response) => {
  const path = (request.url ?? '/').split('?')[0];
  void (path === '/api/candles' ? candles(request, response) : files(request, response));
});
createRelay({ getKey: readKey }).attach(server);
server.listen(port, () => console.log(`TraceChart: http://localhost:${port}`));

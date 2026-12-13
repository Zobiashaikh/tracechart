// Production server. Run `npm run build` first, then `npm start`.
// Needs only TWELVEDATA_API_KEY (or a .env file); PORT is optional (default 3000).
import { startServer } from './app';
import { readKey } from './key';

startServer({ getKey: readKey, port: Number(process.env.PORT) || 3000 }).then(
  ({ port }) => console.log(`TraceChart: http://localhost:${port}`),
  (error: Error) => {
    console.error(`Could not start: ${error.message}`);
    process.exit(1);
  },
);

// Production server. Run `npm run build` first, then `npm start`.
// Needs only TWELVEDATA_API_KEY (or a .env file); PORT is optional (default 3000).
import { startServer } from './app';
import { readKey } from './key';

// A host such as Railway sets PORT and puts a proxy in front, so the caller's address is in X-Forwarded-For.
const trustProxy = process.env.TRUST_PROXY === '1' || process.env.PORT !== undefined;

startServer({ getKey: readKey, port: Number(process.env.PORT) || 3000, trustProxy }).then(
  ({ port }) => console.log(`TraceChart: http://localhost:${port}`),
  (error: Error) => {
    console.error(`Could not start: ${error.message}`);
    process.exit(1);
  },
);

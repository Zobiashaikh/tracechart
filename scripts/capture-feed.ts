// Records raw Twelve Data messages so we can see what the feed really contains.
// The API key is never printed or saved.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';

const SYMBOL = 'BTC/USD';
const WANTED = 30;
const GIVE_UP_MS = 150_000;

function readKey(): string {
  const lines = readFileSync('.env', 'utf8')
    .replace(/^﻿/, '')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith('#'));
  const named = lines.find((line) => /^(export\s+)?TWELVE_?DATA_API_KEY\s*=/.test(line));
  const raw = named ? named.slice(named.indexOf('=') + 1) : lines.length === 1 ? lines[0] : '';
  const key = raw.trim().replace(/^["']|["']$/g, '');
  if (!/^[A-Za-z0-9]+$/.test(key)) throw new Error('No usable API key found in .env');
  return key;
}

const key = readKey();
const redact = (text: string) => text.split(key).join('***');

async function fetchHistory(): Promise<void> {
  const url = new URL('https://api.twelvedata.com/time_series');
  url.search = new URLSearchParams({ symbol: SYMBOL, interval: '1min', outputsize: '5', timezone: 'UTC' }).toString();
  const response = await fetch(url, {
    headers: { Authorization: `apikey ${key}` },
    signal: AbortSignal.timeout(20_000),
  });
  console.log(`\n=== History (/time_series), HTTP ${response.status} ===`);
  console.log(redact(await response.text()));
}

function captureLive(): Promise<void> {
  return new Promise((resolve) => {
    const messages: string[] = [];
    const socket = new WebSocket(`wss://ws.twelvedata.com/v1/quotes/price?apikey=${key}`);
    let heartbeat: NodeJS.Timeout | undefined;
    let done = false;

    const finish = (reason: string) => {
      if (done) return;
      done = true;
      clearInterval(heartbeat);
      clearTimeout(timeout);
      socket.close();

      mkdirSync('captures', { recursive: true });
      const file = `captures/feed-${Date.now()}.jsonl`;
      writeFileSync(file, messages.join('\n') + '\n');

      const fields = new Map<string, Set<string>>();
      for (const message of messages) {
        try {
          const data = JSON.parse(message);
          const event = String(data.event ?? 'unknown');
          const names = fields.get(event) ?? new Set<string>();
          Object.keys(data).forEach((name) => names.add(name));
          fields.set(event, names);
        } catch {
          console.log('A message was not JSON.');
        }
      }

      console.log(`\n=== Live feed: ${messages.length} messages (${reason}) ===`);
      console.log(`Saved to ${file}`);
      for (const [event, names] of fields) console.log(`Fields in "${event}": ${[...names].join(', ')}`);
      for (const event of fields.keys()) {
        const sample = messages.find((m) => m.includes(`"${event}"`));
        if (sample) console.log(`Sample "${event}": ${sample}`);
      }
      resolve();
    };

    const timeout = setTimeout(() => finish('time limit reached'), GIVE_UP_MS);

    socket.addEventListener('open', () => {
      console.log('Connected. Listening...');
      socket.send(JSON.stringify({ action: 'subscribe', params: { symbols: SYMBOL } }));
      heartbeat = setInterval(() => socket.send(JSON.stringify({ action: 'heartbeat' })), 10_000);
    });
    socket.addEventListener('message', (event) => {
      if (done) return;
      messages.push(redact(String(event.data)));
      if (messages.length >= WANTED) finish('got all we wanted');
    });
    socket.addEventListener('error', () => console.log('WebSocket error.'));
    socket.addEventListener('close', (event) => finish(`connection closed, code ${event.code}`));
  });
}

try {
  await fetchHistory();
} catch (error) {
  console.log('History request failed:', redact(String(error)));
}
await captureLive();

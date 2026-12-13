import { createChart } from '../core/api/chart';
import type { CandleResponse } from '../server/candles';

const statusLine = document.querySelector<HTMLElement>('#status')!;
const chart = createChart(document.querySelector<HTMLElement>('#chart')!);

async function load() {
  try {
    const response = await fetch('/api/candles?symbol=BTC/USD&interval=1min');
    const body = (await response.json()) as CandleResponse & { error?: string };
    if (!response.ok) throw new Error(body.error ?? `HTTP ${response.status}`);
    chart.setHistory(body.candles);
    statusLine.textContent = `BTC/USD, 1 minute, ${body.candles.length} candles loaded, times in UTC (not live yet)`;
  } catch (error) {
    statusLine.textContent = `Could not load data: ${error instanceof Error ? error.message : error}`;
  }
}

void load();
import.meta.hot?.dispose(() => chart.destroy());

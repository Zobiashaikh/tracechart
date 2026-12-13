// Runs inside a real headless browser (see scripts/browser-proof.ts).
import { createChart, type Chart } from '../../core/api/chart';
import { createReplay } from '../../core/live/replay';
import type { Candle } from '../../core/model/types';
import { installInstrument, type ActiveCounts } from '../../demo/instrument';

const probe = installInstrument();
const host = document.getElementById('host')!;
const MINUTE = 60_000;
const START = Date.UTC(2026, 11, 13, 10, 0);
// Distinctive prices (12345.67, 12346.04, ...) so they can be searched for in the page.
const HISTORY: Candle[] = Array.from({ length: 300 }, (_, i) => {
  const close = Math.round((12345.67 + i * 0.37) * 100) / 100;
  return { time: START + i * MINUTE, open: close - 0.5, high: close + 1.25, low: close - 1.75, close };
});
const LAST = HISTORY[HISTORY.length - 1];

const sleep = (ms: number) => new Promise((resolve) => probe.raw.setTimeout(resolve, ms));
const nextFrame = () => new Promise((resolve) => probe.raw.requestAnimationFrame(resolve));
const nodes = () => document.getElementsByTagName('*').length;

function pointer(target: Element, type: string, x: number, y: number, pointerType = 'mouse', pointerId = 1) {
  target.dispatchEvent(new PointerEvent(type, { clientX: x, clientY: y, pointerId, pointerType, button: 0, bubbles: true }));
}

/** Everything the chart can do: history, live ticks, 1s arrivals, replay faults, input, panels, copy. */
function exercise(): Chart {
  const chart = createChart(host);
  chart.setHistory(HISTORY);
  chart.setConnectionState('live');
  for (let k = 0; k < 20; k++) {
    chart.pushUpdate({ kind: 'tick', time: LAST.time + MINUTE + k * 3000, price: LAST.close + k / 10 });
    chart.pushArrival(LAST.close + k / 10, Date.now() + k * 300);
  }
  const replay = createReplay(chart, { time: LAST.time + 2 * MINUTE, open: 1, high: 1, low: 1, close: LAST.close }, { random: () => 0.7 });
  for (let k = 0; k < 8; k++) replay.step();
  for (const fault of ['duplicate', 'out_of_order', 'gap', 'disconnect'] as const) replay.inject(fault);
  for (let k = 0; k < 4; k++) replay.step();
  replay.stop();
  chart.setTimeframe(1000);
  chart.setTimeframe(5 * MINUTE);
  chart.setTimeframe(MINUTE);
  chart.backfill(HISTORY.slice(-10));

  for (const details of host.querySelectorAll('details')) {
    details.open = false;
    details.open = true;
  }
  const canvas = host.querySelector('canvas')!;
  pointer(canvas, 'pointerdown', 300, 200);
  pointer(canvas, 'pointermove', 250, 210);
  pointer(canvas, 'pointerup', 250, 210);
  pointer(canvas, 'pointerdown', 400, 470); // a tap on the marker lane
  pointer(canvas, 'pointerup', 400, 470);
  canvas.dispatchEvent(new WheelEvent('wheel', { deltaY: -120, clientX: 400, clientY: 200, bubbles: true, cancelable: true }));
  pointer(canvas, 'pointerleave', 0, 0);
  for (const button of host.querySelectorAll<HTMLButtonElement>('.tc-side button')) button.click(); // Copy JSON and both links
  chart.getContext();
  chart.getTrustTrace();
  chart.resize();
  return chart;
}

const same = (a: ActiveCounts, b: ActiveCounts) => (Object.keys(a) as (keyof ActiveCounts)[]).every((k) => a[k] === b[k]);

async function run() {
  await sleep(300);
  const baseline = probe.counts();
  const baseNodes = nodes();

  const chart = exercise();
  await nextFrame();
  await sleep(50);
  chart.pushUpdate({ kind: 'tick', time: LAST.time + 9 * MINUTE, price: 1 }); // leave a frame and a timer pending
  const during = probe.counts();
  const duringNodes = host.getElementsByTagName('*').length;
  chart.destroy();
  const after = probe.counts();
  const leftInHost = host.childNodes.length;
  await sleep(2000); // anything scheduled late (a clipboard answer, a resize) would show up now
  const later = probe.counts();

  const cycles: { cycle: number; counts: ActiveCounts; nodes: number }[] = [];
  for (let cycle = 1; cycle <= 50; cycle++) {
    const c = exercise();
    if (cycle % 10 === 0) await nextFrame();
    c.destroy();
    cycles.push({ cycle, counts: probe.counts(), nodes: nodes() });
  }
  await sleep(2000);
  const end = { counts: probe.counts(), nodes: nodes() };

  return {
    baseline,
    during,
    duringNodes,
    after,
    later,
    leftInHost,
    baseNodes,
    cyclesFlat: cycles.every((c) => same(c.counts, baseline) && c.nodes === baseNodes),
    firstBadCycle: cycles.find((c) => !same(c.counts, baseline) || c.nodes !== baseNodes) ?? null,
    end,
  };
}

/** No new globals, no prices in DOM attributes, no global holding candles. */
async function hygiene() {
  const before = new Set((window as unknown as { __before: string[] }).__before);
  const chart = createChart(host);
  chart.setHistory(HISTORY);
  chart.setTimeframe(MINUTE);
  await nextFrame();
  await sleep(400);
  const allowed = new Set(['__before', '__proof']);
  const newGlobals = Object.getOwnPropertyNames(window).filter((name) => !before.has(name) && !allowed.has(name));

  const prices = new Set(HISTORY.flatMap((c) => [c.open, c.high, c.low, c.close].map((n) => n.toFixed(2))));
  const attributeHits: string[] = [];
  for (const element of document.querySelectorAll('*')) {
    for (const attribute of element.attributes) {
      for (const price of prices) {
        if (attribute.value.includes(price)) attributeHits.push(`<${element.tagName.toLowerCase()} ${attribute.name}>`);
      }
    }
  }

  const looksLikeCandles = (value: unknown) =>
    Array.isArray(value) && value.length > 0 && typeof value[0] === 'object' && value[0] !== null && 'close' in value[0];
  const globalHits: string[] = [];
  for (const name of Object.getOwnPropertyNames(window)) {
    let value: unknown;
    try {
      value = (window as unknown as Record<string, unknown>)[name];
    } catch {
      continue;
    }
    if (looksLikeCandles(value)) globalHits.push(name);
    else if (value && typeof value === 'object' && !(value instanceof Node) && value !== window) {
      try {
        for (const inner of Object.values(value)) if (looksLikeCandles(inner)) globalHits.push(`${name}.*`);
      } catch {
        // Some host objects cannot be listed.
      }
    }
  }
  const storage = localStorage.length + sessionStorage.length;
  chart.destroy();
  return { newGlobals, attributeHits: [...new Set(attributeHits)], globalHits, storage };
}

/** Fast fake ticks for `ms` milliseconds, then destroy. */
async function soak(ms: number) {
  const chart = createChart(host);
  chart.setHistory(HISTORY);
  let time = LAST.time + MINUTE;
  let at = Date.now();
  let ticks = 0;
  const end = performance.now() + ms;
  while (performance.now() < end) {
    for (let k = 0; k < 50; k++) {
      time += 50;
      at += 50;
      const price = LAST.close + Math.sin(ticks / 40) * 5;
      chart.pushUpdate({ kind: 'tick', time, price });
      chart.pushArrival(price, at);
      if (ticks % 100 === 0) chart.pushUpdate({ kind: 'candle', candle: HISTORY[0] }); // a Trust Trace event
      ticks++;
    }
    await nextFrame();
  }
  const context = chart.getContext();
  const trust = chart.getTrustTrace().length;
  chart.destroy();
  return { ticks, trustEvents: trust, barCount: context.window.barCount };
}

(window as unknown as { __proof: unknown }).__proof = { run, hygiene, soak };

// Runs the real createChart against a tiny stand-in for the browser, to check wiring and clean-up.
import assert from 'node:assert/strict';
import { afterEach, beforeEach, test } from 'node:test';
import { createChart } from '../core/api/chart';
import { createLiveSession } from '../core/live/session';
import { ARRIVAL_MS, ARRIVAL_NOTE } from '../core/model/arrival';
import type { Candle } from '../core/model/types';

const active = { listeners: 0, observers: 0, timers: new Set<unknown>(), frames: new Map<number, FrameRequestCallback>() };
let removed = 0;

class FakeElement {
  style: Record<string, string> = {};
  dataset: Record<string, string> = {};
  children: unknown[] = [];
  className = '';
  textContent = '';
  open = false;
  type = '';
  title = '';
  width = 0;
  height = 0;
  clientWidth = 800;
  clientHeight = 400;
  append(...nodes: unknown[]) {
    this.children.push(...nodes);
  }
  appendChild(node: unknown) {
    this.children.push(node);
    return node;
  }
  replaceChildren(...nodes: unknown[]) {
    this.children = nodes;
  }
  remove() {
    removed++;
  }
  addEventListener(_type: string, _listener: unknown, options?: { signal?: AbortSignal }) {
    active.listeners++;
    options?.signal?.addEventListener('abort', () => active.listeners--, { once: true });
  }
  setPointerCapture() {}
  getBoundingClientRect() {
    return { left: 0, top: 0 };
  }
  getContext() {
    const state: Record<string | symbol, unknown> = {};
    return new Proxy(state, {
      get: (target, key) => (key in target ? target[key] : key === 'measureText' ? () => ({ width: 10 }) : () => undefined),
      set: (target, key, value) => ((target[key] = value), true),
    });
  }
}

const saved = { setTimeout: globalThis.setTimeout, clearTimeout: globalThis.clearTimeout };
const g = globalThis as Record<string, unknown>;

beforeEach(() => {
  removed = 0;
  active.listeners = 0;
  active.observers = 0;
  active.timers.clear();
  active.frames.clear();
  let frameId = 0;
  g.document = { createElement: () => new FakeElement() };
  g.window = { devicePixelRatio: 2, addEventListener: FakeElement.prototype.addEventListener };
  g.ResizeObserver = class {
    observe() {
      active.observers++;
    }
    disconnect() {
      active.observers--;
    }
  };
  g.requestAnimationFrame = (callback: FrameRequestCallback) => (active.frames.set(++frameId, callback), frameId);
  g.cancelAnimationFrame = (id: number) => active.frames.delete(id);
  g.setTimeout = ((callback: () => void, ms?: number) => {
    const handle = saved.setTimeout(() => {
      active.timers.delete(handle);
      callback();
    }, ms);
    active.timers.add(handle);
    return handle;
  }) as typeof setTimeout;
  g.clearTimeout = ((handle: NodeJS.Timeout) => {
    active.timers.delete(handle);
    saved.clearTimeout(handle);
  }) as typeof clearTimeout;
});

afterEach(() => {
  g.setTimeout = saved.setTimeout;
  g.clearTimeout = saved.clearTimeout;
  for (const key of ['document', 'window', 'ResizeObserver', 'requestAnimationFrame', 'cancelAnimationFrame']) delete g[key];
});

/** Runs pending animation frames, so drawing code really runs. */
const flush = () => {
  for (const [id, callback] of [...active.frames]) {
    active.frames.delete(id);
    callback(0);
  }
};

const T = Date.UTC(2026, 11, 13, 13, 0, 0);
const minute = (m: number, close = 100): Candle => ({ time: T + m * 60_000, open: 100, high: 101, low: 99, close });

test('1s arrival view: separate series, no Trust Trace events, labelled context', () => {
  const chart = createChart(new FakeElement() as unknown as HTMLElement);
  chart.setHistory([minute(0), minute(1)]);
  const minuteBefore = chart.getContext();

  chart.pushArrival(100, T + 120_000);
  chart.pushArrival(102, T + 120_400);
  chart.pushArrival(103, T + 130_000); // nine empty seconds in between
  flush();
  assert.deepEqual(chart.getTrustTrace(), [], 'empty seconds are not Trust Trace gaps');
  assert.equal(chart.latestTime(), T + 60_000, 'the 1-minute series is untouched');
  assert.deepEqual(chart.getContext(), minuteBefore, '1-minute context is unchanged');
  assert.equal('note' in minuteBefore, false);

  chart.setTimeframe(ARRIVAL_MS);
  flush();
  const context = chart.getContext();
  assert.equal(context.interval, '1s-arrival');
  assert.equal(context.note, ARRIVAL_NOTE);
  assert.equal(context.window.barCount, 2);
  assert.deepEqual([context.firstClose, context.lastClose, context.high], [102, 103, 103]);
  assert.equal(context.window.to - context.window.from, (90 + 3) * 1000, '90 bars plus the right margin');

  chart.pushUpdate({ kind: 'candle', candle: minute(1) }); // a 1-minute duplicate while on 1s
  assert.equal(chart.getTrustTrace().length, 1, 'Trust Trace still works');
  assert.deepEqual(chart.getContext().window.barCount, 2, 'the 1s view still shows only arrivals');

  chart.setTimeframe(60_000);
  assert.equal(chart.getContext().interval, '1min');
  chart.destroy();
});

test('the live session feeds arrivals using "at", or the clock when it is missing', async () => {
  const chart = createChart(new FakeElement() as unknown as HTMLElement);
  const session = createLiveSession({ chart, loadHistory: async () => [], wait: async () => {}, now: () => T + 5_000 });
  await session.connected();
  session.message({ type: 'tick', time: T / 1000, price: 100, at: T + 1_200 });
  session.message({ type: 'tick', time: T / 1000, price: 101 }); // older server: no "at"
  chart.setTimeframe(ARRIVAL_MS);
  const context = chart.getContext();
  assert.equal(context.window.barCount, 2);
  assert.deepEqual([context.firstClose, context.lastClose], [100, 101]);
  chart.destroy();
});

test('destroy() leaves no timers, frames, observers or listeners', async () => {
  const chart = createChart(new FakeElement() as unknown as HTMLElement);
  chart.setHistory([minute(0), minute(1), minute(5)]);
  chart.pushArrival(100, T);
  chart.setTimeframe(ARRIVAL_MS);
  chart.pushArrival(101, T + 1000);
  flush();
  chart.setConnectionState('live');
  assert.ok(active.listeners > 0 && active.observers > 0);
  assert.ok(active.timers.size > 0 || active.frames.size > 0, 'something was pending');

  chart.destroy();
  assert.equal(active.listeners, 0, 'listeners');
  assert.equal(active.observers, 0, 'observers');
  assert.equal(active.frames.size, 0, 'animation frames');
  assert.equal(active.timers.size, 0, 'timers');
  assert.equal(removed, 1, 'the chart removed its own element');
  chart.pushArrival(102, T + 2000); // after destroy: ignored, no new timers
  assert.equal(active.timers.size + active.frames.size, 0);
});

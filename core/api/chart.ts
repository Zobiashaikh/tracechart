import { attachInput } from '../input/pointer';
import { ARRIVAL_MS, ARRIVAL_NOTE, arrivalVisible, createArrivalSeries } from '../model/arrival';
import { combineCandles, combineComplete, joinProvider, mergeBar, MINUTE } from '../model/combine';
import { bucketStart, createSeries, ingest, lowerBound } from '../model/series';
import { createTrustTrace, trustQuality, type TrustEvent } from '../model/trust';
import type { Candle, Outcome, Update } from '../model/types';
import { createCanvasRenderer } from '../render/canvas';
import { markerAt } from '../render/markers';
import { AXIS_BOTTOM, AXIS_RIGHT, type ChartStyle, type Frame, type Theme } from '../render/renderer';
import { createAgentPanel, createTrustPanel, PANEL_CSS } from '../ui/panels';
import { getContext, viewWindow, type ChartContext } from '../view/context';
import { follow, latestView, pan, zoom, type DataBounds, type View } from '../view/viewport';

export interface ChartOptions {
  /** Size of the incoming candles. */
  baseIntervalMs?: number;
  /** Candles visible at the start. */
  visibleCandles?: number;
  /** Shown in getContext(). */
  symbol?: string;
  /** Show the Trust and Agent View panels beside the chart (default true). */
  panels?: boolean;
  /** Put the panels in this element instead of beside the chart (they are still removed by destroy()). */
  panelHost?: HTMLElement;
  /** 'candles' (default) or 'area'. */
  style?: ChartStyle;
  /** 'dark' (default) or 'light'. */
  theme?: Theme;
  /** Receives the result of every ingested item. */
  onOutcome?: (outcome: Outcome) => void;
}

export interface Chart {
  setHistory(candles: readonly Candle[]): void;
  pushUpdate(update: Update): Outcome;
  /** A price and when it reached our server (epoch ms): feeds the separate 1s view, setTimeframe(1000). */
  pushArrival(price: number, atMs: number): void;
  /** Merges re-fetched history without resetting the view. */
  backfill(candles: readonly Candle[]): void;
  /** Start time of the newest base candle. */
  latestTime(): number | undefined;
  setTimeframe(intervalMs: number): void;
  /**
   * The provider's own history for a bigger timeframe (1h, 1D), sorted oldest first; null removes it.
   * Its newest bar keeps updating from live prices. Cleared by setHistory().
   */
  setTimeframeHistory(intervalMs: number, candles: readonly Candle[] | null): void;
  /** For getContext(): for example "live", "offline" or "replay". */
  setConnectionState(state: string): void;
  /** Feed-quality events, oldest first (at most 200). */
  getTrustTrace(): TrustEvent[];
  /** The Viewport Contract for exactly what is visible now. */
  getContext(): ChartContext;
  /** Candlesticks or an Area line through the closes. */
  setStyle(style: ChartStyle): void;
  /** Redraws in the other palette; keeps view, timeframe and data. */
  setTheme(theme: Theme): void;
  /** Open at this time window (epoch ms) once data is there, for example from a view link. */
  showWindow(from: number, to: number): void;
  /** The price 24 hours ago: a dotted line on 1m to 1h timeframes; null removes it. */
  setReference(price: number | null): void;
  resize(): void;
  destroy(): void;
}

/** Names used by the server API, so browser and server JSON match. */
const INTERVAL_NAMES: Record<number, string> = {
  [ARRIVAL_MS]: '1s-arrival',
  60_000: '1min',
  300_000: '5min',
  900_000: '15min',
  3_600_000: '1h',
  86_400_000: '1day',
};
const AGENT_UPDATE_MS = 250; // at most 4 updates a second

export function createChart(container: HTMLElement, options: ChartOptions = {}): Chart {
  const baseIntervalMs = options.baseIntervalMs ?? MINUTE;
  const visibleCandles = options.visibleCandles ?? 200;
  const symbol = options.symbol ?? 'BTC/USD';

  const root = document.createElement('div');
  root.className = 'tc-root';
  const style = document.createElement('style');
  style.textContent = PANEL_CSS;
  const plot = document.createElement('div');
  plot.className = 'tc-plot';
  const canvas = document.createElement('canvas');
  canvas.style.display = 'block';
  canvas.style.cursor = 'crosshair';
  plot.appendChild(canvas);
  root.append(style, plot);
  const trustPanel = options.panels === false ? null : createTrustPanel();
  const agentPanel = options.panels === false ? null : createAgentPanel();
  let side: HTMLElement | null = null;
  if (trustPanel && agentPanel) {
    side = document.createElement('aside');
    side.className = 'tc-side';
    side.append(trustPanel.element, agentPanel.element);
    (options.panelHost ?? root).appendChild(side);
  }
  container.appendChild(root);
  const renderer = createCanvasRenderer(canvas);

  let base = createSeries(baseIntervalMs);
  const trust = createTrustTrace(baseIntervalMs);
  // Its own series and no Trust Trace: arrival time is not feed time.
  const arrival = createArrivalSeries();
  let intervalMs = baseIntervalMs;
  let candles: Candle[] = [];
  let chartStyle: ChartStyle = options.style === 'area' ? 'area' : 'candles';
  let reference: number | null = null;
  let theme: Theme = options.theme === 'light' ? 'light' : 'dark';
  let pendingWindow: { from: number; to: number } | null = null; // from a view link, applied when data arrives
  let windowLocked = false; // a link's window survives the 1h/1D history arriving
  const provided = new Map<number, Candle[]>(); // provider history per bigger timeframe
  let view: View | null = null;
  let pointer: Frame['pointer'] = null;
  let hovered: TrustEvent | null = null;
  let tapped: TrustEvent | null = null;
  let connection = 'offline';
  let dataVersion = 0;
  let width = 0;
  let height = 0;
  let ratio = 0;
  let frame = 0;
  let destroyed = false;
  let shownTrust = -1;
  let agentTimer: ReturnType<typeof setTimeout> | undefined;
  let agentAt = 0;
  let cached: { key: string; context: ChartContext } | null = null;

  const bounds = (): DataBounds | null =>
    candles.length ? { first: candles[0].time, last: candles[candles.length - 1].time, intervalMs } : null;
  const plotWidth = () => Math.max(1, width - AXIS_RIGHT);
  const plotHeight = () => Math.max(1, height - AXIS_BOTTOM);
  const currentView = (): View => view ?? { from: 0, to: intervalMs, pinned: true };

  const buildContext = (): ChartContext => {
    const window = view ? viewWindow(view) : null;
    const key = `${dataVersion}|${trust.version()}|${intervalMs}|${connection}|${window?.from}|${window?.to}`;
    if (cached?.key === key) return cached.context;
    const quality = window ? trustQuality(trust.events(), window.from, window.to) : { duplicatesIgnored: 0, outOfOrderIgnored: 0, gaps: 0, disconnects: 0 };
    const context = getContext(candles, window, {
      symbol,
      interval: INTERVAL_NAMES[intervalMs] ?? `${intervalMs}ms`,
      intervalMs,
      connectionState: connection,
      // The time of the newest data, not the clock: the same view and data give the same JSON.
      generatedAt: candles.length ? candles[candles.length - 1].time + intervalMs : 0,
      quality,
      note: intervalMs === ARRIVAL_MS ? ARRIVAL_NOTE : undefined,
    });
    cached = { key, context };
    return context;
  };

  // Both panels follow the chart, but at most 4 times a second.
  const scheduleAgent = () => {
    if (!agentPanel || agentTimer !== undefined || destroyed) return;
    agentTimer = setTimeout(
      () => {
        agentTimer = undefined;
        agentAt = performance.now();
        agentPanel.update(buildContext());
        if (trustPanel && shownTrust !== trust.version()) {
          shownTrust = trust.version();
          trustPanel.update(trust.counts(), trust.events());
        }
      },
      Math.max(0, agentAt + AGENT_UPDATE_MS - performance.now()),
    );
  };

  // At most one redraw per screen refresh, and only when something changed.
  const invalidate = () => {
    scheduleAgent();
    if (frame || destroyed) return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      const events = trust.events();
      if (tapped && !events.includes(tapped)) tapped = null;
      renderer.draw({ candles, view: currentView(), intervalMs, pointer, events, highlight: hovered ?? tapped, style: chartStyle, reference, theme });
    });
  };

  /** Every ingest goes through here, so every decision reaches Trust Trace and onOutcome. */
  const note = (result: Outcome) => {
    trust.record(result);
    options.onOutcome?.(result);
    return result;
  };

  const resize = () => {
    if (destroyed) return;
    const nextWidth = plot.clientWidth;
    const nextHeight = plot.clientHeight;
    const nextRatio = window.devicePixelRatio || 1;
    if (nextWidth === width && nextHeight === height && nextRatio === ratio) return;
    [width, height, ratio] = [nextWidth, nextHeight, nextRatio];
    renderer.resize(width, height, ratio);
    invalidate();
  };

  const markerUnder = (point: { x: number; y: number }) =>
    view ? markerAt(trust.events(), view, plotWidth(), plotHeight(), point) : null;

  const detachInput = attachInput(canvas, {
    pan(deltaX) {
      const data = bounds();
      if (!data || !view) return;
      view = pan(view, deltaX / plotWidth(), data);
      invalidate();
    },
    zoom(factor, x) {
      const data = bounds();
      if (!data || !view) return;
      view = zoom(view, factor, Math.min(1, Math.max(0, x / plotWidth())), data);
      invalidate();
    },
    pointer(position) {
      pointer = position;
      hovered = position ? markerUnder(position) : null;
      invalidate();
    },
    tap(position) {
      tapped = markerUnder(position);
      invalidate();
    },
  });

  const observer = new ResizeObserver(resize);
  observer.observe(plot);
  // Fires on browser zoom or when the window moves to a screen with another pixel density.
  const listeners = new AbortController();
  window.addEventListener('resize', resize, { signal: listeners.signal });
  resize();
  invalidate();

  // The latest candle time before the data changed, so a pinned view can scroll by the difference.
  let lastSeen: number | undefined;
  const combineAll = () => {
    if (intervalMs === baseIntervalMs) return base.candles;
    const own = provided.get(intervalMs);
    return own ? joinProvider(own, base.candles, intervalMs) : combineComplete(base.candles, intervalMs);
  };

  // A live price only changes the newest bucket, so only that one is rebuilt.
  const combineLatest = () => {
    const newest = base.candles[base.candles.length - 1];
    const start = lowerBound(base.candles, bucketStart(newest.time, intervalMs));
    const own = provided.get(intervalMs);
    const [combined] = combineCandles(base.candles.slice(start), intervalMs);
    const bucket = own?.length ? mergeBar(own[own.length - 1], combined) : combined;
    const shown = candles[candles.length - 1];
    if (shown && bucket.time < shown.time) return; // never append an older bar
    if (shown?.time === bucket.time) candles[candles.length - 1] = bucket;
    else candles.push(bucket);
  };

  const changed = (latestOnly = false) => {
    dataVersion++;
    if (intervalMs === ARRIVAL_MS) candles = arrival.candles as Candle[];
    else if (latestOnly && intervalMs !== baseIntervalMs && candles.length) combineLatest();
    else candles = combineAll();
    const data = bounds();
    if (!data) view = null;
    else if (!view || lastSeen === undefined) {
      const count = intervalMs === ARRIVAL_MS ? arrivalVisible(plotWidth()) : Math.min(visibleCandles, Math.max(30, candles.length));
      if (pendingWindow) {
        view = { ...pendingWindow, pinned: pendingWindow.to > data.last };
        pendingWindow = null;
        windowLocked = true;
      } else view = latestView(data, count);
    } else view = follow(view, lastSeen, data);
    lastSeen = data?.last;
    invalidate();
  };

  return {
    setHistory(history) {
      if (destroyed) return;
      base = createSeries(baseIntervalMs);
      provided.clear(); // new data (live or replay) must not mix with old provider history
      trust.clear();
      view = null;
      lastSeen = undefined;
      // A snapshot may arrive newest-first; sorting it is not an out-of-order event.
      for (const candle of [...history].sort((a, b) => a.time - b.time)) note(ingest(base, { kind: 'candle', candle }));
      changed();
    },
    pushUpdate(update) {
      const before = trust.version();
      const result = note(ingest(base, update));
      if (destroyed) return result;
      if (intervalMs === ARRIVAL_MS) {
        // The 1s view does not show the 1-minute data; only new markers need a redraw.
        if (trust.version() !== before) invalidate();
        return result;
      }
      if (result.kind === 'accepted' || result.kind === 'revised' || result.kind === 'discontinuity') changed(true);
      else if (result.kind === 'backfilled') changed();
      else if (trust.version() !== before) invalidate(); // a new marker to draw
      return result;
    },
    pushArrival(price, atMs) {
      if (destroyed) return;
      if (arrival.push(price, atMs) && intervalMs === ARRIVAL_MS) changed(true);
    },
    backfill(history) {
      if (destroyed) return;
      for (const candle of [...history].sort((a, b) => a.time - b.time)) note(ingest(base, { kind: 'backfill', candle }));
      changed();
    },
    latestTime: () => base.candles[base.candles.length - 1]?.time,
    setTimeframe(nextIntervalMs) {
      const valid = nextIntervalMs === ARRIVAL_MS || (nextIntervalMs > 0 && nextIntervalMs % baseIntervalMs === 0);
      if (destroyed || !valid) return;
      intervalMs = nextIntervalMs;
      windowLocked = false;
      view = null;
      lastSeen = undefined;
      changed();
    },
    setTimeframeHistory(timeframeMs, history) {
      if (destroyed || timeframeMs <= baseIntervalMs || timeframeMs % baseIntervalMs !== 0) return;
      if (history?.length) {
        const sorted = [...history].filter((c) => [c.open, c.high, c.low, c.close].every(Number.isFinite)).sort((a, b) => a.time - b.time);
        provided.set(timeframeMs, sorted);
      } else provided.delete(timeframeMs);
      if (timeframeMs !== intervalMs || windowLocked) {
        if (timeframeMs === intervalMs) changed();
        return;
      }
      view = null;
      lastSeen = undefined;
      changed();
    },
    showWindow(from, to) {
      if (destroyed || !Number.isFinite(from) || !Number.isFinite(to) || from >= to) return;
      pendingWindow = { from, to };
      view = null;
      lastSeen = undefined;
      changed();
    },
    setTheme(next) {
      if (destroyed || (next !== 'dark' && next !== 'light') || next === theme) return;
      theme = next;
      invalidate();
    },
    setStyle(next) {
      if (destroyed || (next !== 'candles' && next !== 'area') || next === chartStyle) return;
      chartStyle = next;
      invalidate();
    },
    setReference(price) {
      if (destroyed) return;
      reference = price !== null && Number.isFinite(price) ? price : null;
      invalidate();
    },
    setConnectionState(state) {
      if (state === connection) return;
      connection = state;
      scheduleAgent();
    },
    getTrustTrace: () => trust.events().map((event) => ({ ...event })),
    getContext: () => structuredClone(buildContext()),
    resize,
    destroy() {
      if (destroyed) return;
      destroyed = true;
      cancelAnimationFrame(frame);
      clearTimeout(agentTimer);
      observer.disconnect();
      listeners.abort();
      detachInput();
      agentPanel?.destroy();
      root.remove();
      if (options.panelHost) side?.remove(); // panels mounted elsewhere
      base = createSeries(baseIntervalMs);
      trust.clear();
      candles = [];
      provided.clear();
      cached = null;
    },
  };
}

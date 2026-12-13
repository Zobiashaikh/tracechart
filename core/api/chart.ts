import { attachInput } from '../input/pointer';
import { combineCandles, MINUTE } from '../model/combine';
import { bucketStart, createSeries, ingest, lowerBound } from '../model/series';
import type { Candle, Outcome, Update } from '../model/types';
import { createCanvasRenderer } from '../render/canvas';
import { AXIS_RIGHT, type Frame } from '../render/renderer';
import { follow, latestView, pan, zoom, type DataBounds, type View } from '../view/viewport';

export interface ChartOptions {
  /** Size of the incoming candles. */
  baseIntervalMs?: number;
  /** Candles visible at the start. */
  visibleCandles?: number;
  /** Receives the result of every ingested item (used by Trust Trace later). */
  onOutcome?: (outcome: Outcome) => void;
}

export interface Chart {
  setHistory(candles: readonly Candle[]): void;
  pushUpdate(update: Update): Outcome;
  /** Merges re-fetched history without resetting the view. */
  backfill(candles: readonly Candle[]): void;
  /** Start time of the newest base candle. */
  latestTime(): number | undefined;
  setTimeframe(intervalMs: number): void;
  resize(): void;
  destroy(): void;
}

export function createChart(container: HTMLElement, options: ChartOptions = {}): Chart {
  const baseIntervalMs = options.baseIntervalMs ?? MINUTE;
  const visibleCandles = options.visibleCandles ?? 200;

  const canvas = document.createElement('canvas');
  canvas.style.display = 'block';
  canvas.style.cursor = 'crosshair';
  container.appendChild(canvas);
  const renderer = createCanvasRenderer(canvas);

  let base = createSeries(baseIntervalMs);
  let intervalMs = baseIntervalMs;
  let candles: Candle[] = [];
  let view: View | null = null;
  let pointer: Frame['pointer'] = null;
  let width = 0;
  let height = 0;
  let ratio = 0;
  let frame = 0;
  let destroyed = false;

  const bounds = (): DataBounds | null =>
    candles.length ? { first: candles[0].time, last: candles[candles.length - 1].time, intervalMs } : null;

  // At most one redraw per screen refresh, and only when something changed.
  const invalidate = () => {
    if (frame || destroyed) return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      renderer.draw({ candles, view: view ?? { from: 0, to: intervalMs, pinned: true }, intervalMs, pointer });
    });
  };

  const resize = () => {
    if (destroyed) return;
    const nextWidth = container.clientWidth;
    const nextHeight = container.clientHeight;
    const nextRatio = window.devicePixelRatio || 1;
    if (nextWidth === width && nextHeight === height && nextRatio === ratio) return;
    [width, height, ratio] = [nextWidth, nextHeight, nextRatio];
    renderer.resize(width, height, ratio);
    invalidate();
  };

  const detachInput = attachInput(canvas, {
    pan(deltaX) {
      const data = bounds();
      if (!data || !view) return;
      view = pan(view, deltaX / Math.max(1, width - AXIS_RIGHT), data);
      invalidate();
    },
    zoom(factor, x) {
      const data = bounds();
      if (!data || !view) return;
      view = zoom(view, factor, Math.min(1, Math.max(0, x / Math.max(1, width - AXIS_RIGHT))), data);
      invalidate();
    },
    pointer(position) {
      pointer = position;
      invalidate();
    },
  });

  const observer = new ResizeObserver(resize);
  observer.observe(container);
  // Fires on browser zoom or when the window moves to a screen with another pixel density.
  const listeners = new AbortController();
  window.addEventListener('resize', resize, { signal: listeners.signal });
  resize();
  invalidate();

  // The latest candle time before the data changed, so a pinned view can scroll by the difference.
  let lastSeen: number | undefined;
  const combineAll = () => {
    if (intervalMs === baseIntervalMs) return base.candles;
    const combined = combineCandles(base.candles, intervalMs);
    // If the data starts part-way through the first bucket, that candle would be misleading.
    const startsMidBucket = base.candles[0]?.time !== combined[0]?.time;
    return combined.length > 1 && startsMidBucket ? combined.slice(1) : combined;
  };

  // A live price only changes the newest bucket, so only that one is rebuilt.
  const combineLatest = () => {
    const newest = base.candles[base.candles.length - 1];
    const start = lowerBound(base.candles, bucketStart(newest.time, intervalMs));
    const [bucket] = combineCandles(base.candles.slice(start), intervalMs);
    if (candles[candles.length - 1]?.time === bucket.time) candles[candles.length - 1] = bucket;
    else candles.push(bucket);
  };

  const changed = (latestOnly = false) => {
    if (latestOnly && intervalMs !== baseIntervalMs && candles.length) combineLatest();
    else candles = combineAll();
    const data = bounds();
    if (!data) view = null;
    else if (!view || lastSeen === undefined) {
      view = latestView(data, Math.min(visibleCandles, Math.max(30, candles.length)));
    }
    else view = follow(view, lastSeen, data);
    lastSeen = data?.last;
    invalidate();
  };

  return {
    setHistory(history) {
      if (destroyed) return;
      base = createSeries(baseIntervalMs);
      view = null;
      lastSeen = undefined;
      // A snapshot may arrive newest-first; sorting it is not an out-of-order event.
      for (const candle of [...history].sort((a, b) => a.time - b.time)) {
        const result = ingest(base, { kind: 'candle', candle });
        options.onOutcome?.(result);
      }
      changed();
    },
    pushUpdate(update) {
      const result = ingest(base, update);
      options.onOutcome?.(result);
      if (!destroyed && (result.kind === 'accepted' || result.kind === 'revised' || result.kind === 'discontinuity')) {
        changed(true);
      } else if (!destroyed && result.kind === 'backfilled') {
        changed();
      }
      return result;
    },
    backfill(history) {
      if (destroyed) return;
      for (const candle of [...history].sort((a, b) => a.time - b.time)) {
        // Not inside `onOutcome?.(...)`: without a listener that would skip the ingest itself.
        const result = ingest(base, { kind: 'backfill', candle });
        options.onOutcome?.(result);
      }
      changed();
    },
    latestTime: () => base.candles[base.candles.length - 1]?.time,
    setTimeframe(nextIntervalMs) {
      if (destroyed || nextIntervalMs % baseIntervalMs !== 0 || nextIntervalMs <= 0) return;
      intervalMs = nextIntervalMs;
      view = null;
      lastSeen = undefined;
      changed();
    },
    resize,
    destroy() {
      if (destroyed) return;
      destroyed = true;
      cancelAnimationFrame(frame);
      observer.disconnect();
      listeners.abort();
      detachInput();
      canvas.remove();
      base = createSeries(baseIntervalMs);
      candles = [];
    },
  };
}

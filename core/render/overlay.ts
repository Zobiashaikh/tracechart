// Pure geometry for Area mode, the 24h reference line and the hover card (no DOM: testable, portable).
import type { Candle } from '../model/types';

/** Points of the Area line through the closes of candles[start, end). Non-finite points are skipped. */
export function areaPoints(
  candles: readonly Candle[],
  start: number,
  end: number,
  toX: (time: number) => number,
  toY: (price: number) => number,
): [number, number][] {
  const points: [number, number][] = [];
  for (let i = Math.max(0, start); i < Math.min(end, candles.length); i++) {
    const x = toX(candles[i].time);
    const y = toY(candles[i].close);
    if (Number.isFinite(x) && Number.isFinite(y)) points.push([x, y]);
  }
  return points;
}

export const REFERENCE_MIN_MS = 60_000;
export const REFERENCE_MAX_MS = 3_600_000;

const money = (n: number) => n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/**
 * The dotted "24h ago" line: only on 1m to 1h timeframes, and only when that price is inside the
 * visible price range (nothing is drawn at a misleading edge position).
 */
export function referenceLine(
  price: number | null,
  intervalMs: number,
  toY: (price: number) => number,
  plotHeight: number,
): { y: number; text: string } | null {
  if (price === null || !Number.isFinite(price) || intervalMs < REFERENCE_MIN_MS || intervalMs > REFERENCE_MAX_MS) return null;
  const y = toY(price);
  if (!Number.isFinite(y) || y < 0 || y > plotHeight) return null;
  return { y, text: `24h ago ${money(price)}` };
}

/** Where to put a w×h card near the pointer: right and below, flipped and clamped to stay inside the plot. */
export function tooltipPosition(px: number, py: number, w: number, h: number, plotWidth: number, plotHeight: number, gap = 14) {
  let x = px + gap;
  if (x + w > plotWidth) x = px - gap - w;
  let y = py + gap;
  if (y + h > plotHeight) y = py - gap - h;
  return { x: Math.max(4, Math.min(x, plotWidth - w - 4)), y: Math.max(4, Math.min(y, plotHeight - h - 4)) };
}

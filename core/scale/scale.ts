import type { Candle } from '../model/types';

export interface TimeScale {
  toX(time: number): number;
  toTime(x: number): number;
}

export function createTimeScale(from: number, to: number, left: number, width: number): TimeScale {
  const span = to - from > 0 ? to - from : 1;
  const size = width > 0 ? width : 1;
  return {
    toX: (time) => left + ((time - from) / span) * size,
    toTime: (x) => from + ((x - left) / size) * span,
  };
}

export interface PriceScale {
  min: number;
  max: number;
  toY(price: number): number;
  toPrice(y: number): number;
}

/** `range` is the raw low/high of the visible candles, or null when there are none. */
export function createPriceScale(
  range: { min: number; max: number } | null,
  top: number,
  height: number,
  padding = 0.08,
): PriceScale {
  let low = range && Number.isFinite(range.min) ? range.min : 0;
  let high = range && Number.isFinite(range.max) ? range.max : 1;
  if (high <= low) {
    // Flat price: open up a small band around it so it sits in the middle.
    const band = Math.abs(low) * 0.001 || 1;
    low -= band;
    high += band;
  }
  const extra = (high - low) * padding;
  const min = low - extra;
  const max = high + extra;
  const size = height > 0 ? height : 1;
  return {
    min,
    max,
    toY: (price) => top + ((max - price) / (max - min)) * size,
    toPrice: (y) => max - ((y - top) / size) * (max - min),
  };
}

export function priceRange(candles: readonly Candle[], start = 0, end = candles.length): { min: number; max: number } | null {
  let min = Infinity;
  let max = -Infinity;
  for (let i = start; i < end; i++) {
    min = Math.min(min, candles[i].low);
    max = Math.max(max, candles[i].high);
  }
  return min <= max ? { min, max } : null;
}

/** Round price labels: steps of 1, 2 or 5 times a power of ten. */
export function priceTicks(min: number, max: number, count: number): { ticks: number[]; step: number } {
  const rough = (max - min) / Math.max(1, count);
  if (!(rough > 0) || !Number.isFinite(rough)) return { ticks: [], step: 1 };
  const power = 10 ** Math.floor(Math.log10(rough));
  const step = [1, 2, 5, 10].map((n) => n * power).find((n) => n >= rough) ?? 10 * power;
  const ticks: number[] = [];
  for (let i = Math.ceil(min / step); i * step <= max; i++) ticks.push(i * step);
  return { ticks, step };
}

const M = 60_000;
const H = 60 * M;
const D = 24 * H;
const S = 1000;
const TIME_STEPS = [S, 2 * S, 5 * S, 10 * S, 15 * S, 30 * S, M, 2 * M, 5 * M, 10 * M, 15 * M, 30 * M, H, 2 * H, 4 * H, 6 * H, 12 * H, D, 2 * D, 7 * D, 14 * D, 30 * D, 90 * D, 365 * D];

export function timeTicks(from: number, to: number, count: number): { ticks: number[]; step: number } {
  const rough = (to - from) / Math.max(1, count);
  if (!(rough > 0) || !Number.isFinite(rough)) return { ticks: [], step: M };
  const step = TIME_STEPS.find((n) => n >= rough) ?? Math.ceil(rough / D) * D;
  const ticks: number[] = [];
  for (let time = Math.ceil(from / step) * step; time <= to; time += step) ticks.push(time);
  return { ticks, step };
}

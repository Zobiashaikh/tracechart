// The Viewport Contract: plain, deterministic facts about the candles in one time window.
import { lowerBound } from '../model/series';
import type { Candle } from '../model/types';

export interface ContextMeta {
  symbol: string;
  interval: string;
  intervalMs: number;
  connectionState: string;
  generatedAt: number;
  /** A caveat to add as a "note" field. */
  note?: string;
  /** Bars used when no window is given. */
  defaultBars?: number;
  quality?: {
    duplicatesIgnored?: number;
    outOfOrderIgnored?: number;
    /** Overrides the gaps found in the bars (the browser counts them from Trust Trace). */
    gaps?: number;
    /** Overrides counting disconnectTimes. */
    disconnects?: number;
    /** Times (epoch ms) when the feed dropped; only those inside the window are counted. */
    disconnectTimes?: readonly number[];
  };
}

export interface ChartContext {
  symbol: string;
  interval: string;
  window: { from: number; to: number; barCount: number };
  firstClose: number | null;
  lastClose: number | null;
  change: number | null;
  changePct: number | null;
  high: number | null;
  low: number | null;
  range: number | null;
  upBars: number;
  downBars: number;
  flatBars: number;
  quality: { gaps: number; duplicatesIgnored: number; outOfOrderIgnored: number; disconnects: number };
  connection: { state: string };
  generatedAt: number;
  summary: string;
  /** Only for views that need a caveat, such as the 1s arrival-time view. */
  note?: string;
}

/** Rounds away floating-point noise so the same data always gives the same JSON. */
const round = (value: number, places: number) => {
  const factor = 10 ** places;
  return Math.round(value * factor) / factor || 0;
};

const when = (time: number) => new Date(time).toISOString().slice(0, 16).replace('T', ' ');
const signed = (value: number) => (value > 0 ? `+${value}` : String(value));

/**
 * Describes the sorted `candles` whose start time is in [from, to).
 * Without a window it uses the latest `defaultBars` (60) bars.
 */
export function getContext(
  candles: readonly Candle[],
  window: { from: number; to: number } | null,
  meta: ContextMeta,
): ChartContext {
  const { symbol, interval, intervalMs } = meta;
  const defaultBars = meta.defaultBars ?? 60;
  let from: number;
  let to: number;
  if (window) {
    ({ from, to } = window);
  } else if (candles.length) {
    from = candles[Math.max(0, candles.length - defaultBars)].time;
    to = candles[candles.length - 1].time + intervalMs;
  } else {
    to = Math.floor(meta.generatedAt / intervalMs) * intervalMs + intervalMs;
    from = to - defaultBars * intervalMs;
  }

  const bars = candles.slice(lowerBound(candles, from), lowerBound(candles, to));
  let upBars = 0;
  let downBars = 0;
  let flatBars = 0;
  let gaps = 0;
  let high = -Infinity;
  let low = Infinity;
  bars.forEach((bar, i) => {
    if (bar.close > bar.open) upBars++;
    else if (bar.close < bar.open) downBars++;
    else flatBars++;
    if (i > 0 && bar.time - bars[i - 1].time > intervalMs) gaps++;
    high = Math.max(high, bar.high);
    low = Math.min(low, bar.low);
  });

  const disconnects = (meta.quality?.disconnectTimes ?? []).filter((time) => time >= from && time < to).length;
  const quality = {
    gaps: meta.quality?.gaps ?? gaps,
    duplicatesIgnored: meta.quality?.duplicatesIgnored ?? 0,
    outOfOrderIgnored: meta.quality?.outOfOrderIgnored ?? 0,
    disconnects: meta.quality?.disconnects ?? disconnects,
  };

  const first = bars[0];
  const last = bars[bars.length - 1];
  const change = first ? round(last.close - first.close, 8) : null;
  const changePct = first && first.close !== 0 ? round(((last.close - first.close) / first.close) * 100, 4) : null;

  let summary: string;
  if (!first) {
    summary = `${symbol} ${interval}: no bars between ${when(from)} and ${when(to)} UTC.`;
  } else {
    const count = bars.length === 1 ? '1 bar' : `${bars.length} bars`;
    const move =
      change === 0
        ? `close unchanged at ${last.close}`
        : `close moved from ${first.close} to ${last.close} (${signed(change!)}${changePct === null ? '' : `, ${signed(changePct)}%`})`;
    const gapCount = quality.gaps;
    const gapText = gapCount === 0 ? 'no gaps' : gapCount === 1 ? '1 gap' : `${gapCount} gaps`;
    summary =
      `${symbol} ${interval}: ${count} from ${when(first.time)} to ${when(last.time)} UTC; ${move}; ` +
      `low ${low}, high ${high}; ${upBars} up, ${downBars} down, ${flatBars} flat; ${gapText} in the data.`;
  }

  return {
    symbol,
    interval,
    window: { from, to, barCount: bars.length },
    firstClose: first ? first.close : null,
    lastClose: last ? last.close : null,
    change,
    changePct,
    high: first ? high : null,
    low: first ? low : null,
    range: first ? round(high - low, 8) : null,
    upBars,
    downBars,
    flatBars,
    quality,
    connection: { state: meta.connectionState },
    generatedAt: meta.generatedAt,
    summary,
    ...(meta.note ? { note: meta.note } : {}),
  };
}

/** The visible window as whole milliseconds, so the same view always gives the same JSON. */
export const viewWindow = (view: { from: number; to: number }) => ({ from: Math.round(view.from), to: Math.round(view.to) });

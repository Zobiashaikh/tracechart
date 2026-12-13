/** The visible time window. All functions return a new view. */
export interface View {
  from: number;
  to: number;
  /** True while the latest candle is in view: new candles then scroll the window. */
  pinned: boolean;
}

export interface DataBounds {
  first: number; // time of the first candle
  last: number; // time of the latest candle
  intervalMs: number;
}

const MIN_CANDLES = 10;
const MAX_CANDLES = 5000;
const RIGHT_MARGIN = 3; // empty candles of space after the latest one
const KEEP_VISIBLE = 5; // you cannot drag the data completely off screen

/** The newest `count` candle slots, pinned to the latest candle. */
export function latestView({ last, intervalMs }: DataBounds, count = 200): View {
  const to = last + intervalMs * (1 + RIGHT_MARGIN);
  return { from: to - intervalMs * (count + RIGHT_MARGIN), to, pinned: true };
}

function settle(from: number, span: number, { first, last, intervalMs }: DataBounds): View {
  const keep = Math.min(KEEP_VISIBLE * intervalMs, span / 2);
  const lowest = first + keep - span;
  const highest = last + intervalMs - keep;
  const clamped = Math.min(Math.max(from, lowest), Math.max(lowest, highest));
  const to = clamped + span;
  return { from: clamped, to, pinned: to >= last + intervalMs };
}

/** factor > 1 zooms out. `anchor` is where the mouse is: 0 = left edge, 1 = right edge. */
export function zoom(view: View, factor: number, anchor: number, data: DataBounds): View {
  if (!Number.isFinite(factor) || factor <= 0) return view;
  const span = view.to - view.from;
  const next = Math.min(Math.max(span * factor, MIN_CANDLES * data.intervalMs), MAX_CANDLES * data.intervalMs);
  return settle(view.from + anchor * (span - next), next, data);
}

/** `fraction` is the drag distance divided by the chart width. Dragging right shows older data. */
export function pan(view: View, fraction: number, data: DataBounds): View {
  if (!Number.isFinite(fraction)) return view;
  const span = view.to - view.from;
  return settle(view.from - fraction * span, span, data);
}

/** Call when the latest candle time changes. */
export function follow(view: View, previousLast: number, data: DataBounds): View {
  const shift = data.last - previousLast;
  return view.pinned && shift > 0 ? { from: view.from + shift, to: view.to + shift, pinned: true } : view;
}

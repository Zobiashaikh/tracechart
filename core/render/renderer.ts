import type { Candle } from '../model/types';
import type { TrustEvent } from '../model/trust';
import type { View } from '../view/viewport';

export interface Frame {
  candles: readonly Candle[];
  view: View;
  intervalMs: number;
  /** Mouse position in CSS pixels, or null. */
  pointer: { x: number; y: number } | null;
  /** Trust Trace events to mark on the time axis. */
  events: readonly TrustEvent[];
  /** The marker to explain in a tooltip (hovered or tapped), or null. */
  highlight: TrustEvent | null;
  /** Candlesticks (default) or an Area line through the closes. */
  style?: ChartStyle;
  /** The price 24 hours ago, drawn as a dotted line on 1m to 1h; null for none. */
  reference?: number | null;
  /** Colour palette: 'dark' (default) or 'light'. */
  theme?: Theme;
}

import type { Theme } from './palette';
export type { Theme };
export type ChartStyle = 'candles' | 'area';

/** Anything that can draw a chart (Canvas here, something else in a port). */
export interface Renderer {
  resize(width: number, height: number, pixelRatio: number): void;
  draw(frame: Frame): void;
}

export const AXIS_RIGHT = 74;
/** Time labels on top, the Trust Trace marker lane below them. */
export const AXIS_BOTTOM = 48;

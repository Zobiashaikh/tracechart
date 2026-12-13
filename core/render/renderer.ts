import type { Candle } from '../model/types';
import type { View } from '../view/viewport';

export interface Frame {
  candles: readonly Candle[];
  view: View;
  intervalMs: number;
  /** Mouse position in CSS pixels, or null. */
  pointer: { x: number; y: number } | null;
}

/** Anything that can draw a chart (Canvas here, something else in a port). */
export interface Renderer {
  resize(width: number, height: number, pixelRatio: number): void;
  draw(frame: Frame): void;
}

export const AXIS_RIGHT = 74;
export const AXIS_BOTTOM = 26;

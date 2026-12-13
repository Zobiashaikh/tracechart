// Where Trust Trace markers sit on the time axis. Pure geometry, shared by drawing and hit-testing.
import type { TrustEvent } from '../model/trust';
import { createTimeScale } from '../scale/scale';
import type { View } from '../view/viewport';

/** Distance from the bottom of the plot to the centre of the marker lane (CSS px). */
export const LANE_OFFSET = 33;
/** Half the marker size: markers are 16 px, big enough to tap on a phone. */
export const MARKER_HALF = 8;

export interface MarkerPlace {
  event: TrustEvent;
  x: number;
  x1: number;
  x2: number;
}

export function placeMarkers(events: readonly TrustEvent[], view: View, plotWidth: number): MarkerPlace[] {
  const scale = createTimeScale(view.from, view.to, 0, plotWidth);
  const places: MarkerPlace[] = [];
  for (const event of events) {
    if (event.end < view.from || event.time > view.to) continue;
    const x1 = scale.toX(event.time);
    const x2 = scale.toX(event.end);
    const x = event.kind === 'discontinuity' ? (x1 + x2) / 2 : scale.toX((event.time + event.end) / 2);
    places.push({ event, x, x1: event.kind === 'discontinuity' ? x1 : x, x2: event.kind === 'discontinuity' ? x2 : x });
  }
  return places;
}

/** The marker under a point, preferring the newest when they overlap; null when none. */
export function markerAt(
  events: readonly TrustEvent[],
  view: View,
  plotWidth: number,
  plotHeight: number,
  point: { x: number; y: number },
): TrustEvent | null {
  const reach = MARKER_HALF + 4;
  if (Math.abs(point.y - (plotHeight + LANE_OFFSET)) > reach || point.x > plotWidth) return null;
  let best: TrustEvent | null = null;
  let bestDistance = reach;
  for (const { event, x1, x2 } of placeMarkers(events, view, plotWidth)) {
    const distance = point.x < x1 ? x1 - point.x : point.x > x2 ? point.x - x2 : 0;
    if (distance <= bestDistance) {
      best = event;
      bestDistance = distance;
    }
  }
  return best;
}

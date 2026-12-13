import { bucketStart, lowerBound } from '../model/series';
import { areaPoints, referenceLine, tooltipPosition } from './overlay';
import { createPriceScale, createTimeScale, priceRange, priceTicks, timeTicks } from '../scale/scale';
import type { TrustEvent } from '../model/trust';
import { lastPriceLine } from './lastPrice';
import { LANE_OFFSET, MARKER_HALF, placeMarkers } from './markers';
import { AXIS_BOTTOM, AXIS_RIGHT, type Frame, type Renderer } from './renderer';

const COLORS = {
  background: 'transparent', // the page's card shows through
  grid: 'rgba(255, 255, 255, 0.06)',
  border: 'rgba(255, 255, 255, 0.12)',
  text: '#9aa4b5',
  bright: '#e6eaf2',
  up: '#26a69a',
  down: '#ef5350',
  cross: '#6b7486',
  label: '#2c3340',
  accent: '#d7a6e8',
};
const FONT = '12px system-ui, sans-serif';

const two = (n: number) => String(n).padStart(2, '0');
const clock = (time: number, seconds = false) => {
  const date = new Date(time);
  const minutes = `${two(date.getUTCHours())}:${two(date.getUTCMinutes())}`;
  return seconds ? `${minutes}:${two(date.getUTCSeconds())}` : minutes;
};
const day = (time: number) => new Date(time).toISOString().slice(0, 10);

export function createCanvasRenderer(canvas: HTMLCanvasElement): Renderer {
  const context = canvas.getContext('2d');
  if (!context) throw new Error('Canvas 2D is not available');
  let width = 0;
  let height = 0;
  let ratio = 1;

  return {
    resize(nextWidth, nextHeight, pixelRatio) {
      width = nextWidth;
      height = nextHeight;
      ratio = pixelRatio || 1;
      canvas.width = Math.round(width * ratio);
      canvas.height = Math.round(height * ratio);
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
    },

    draw({ candles, view, intervalMs, pointer, events, highlight, style = 'candles', reference = null }: Frame) {
      const c = context;
      c.setTransform(ratio, 0, 0, ratio, 0, 0);
      c.clearRect(0, 0, width, height);
      c.font = FONT;
      c.textBaseline = 'middle';

      const plotWidth = width - AXIS_RIGHT;
      const plotHeight = height - AXIS_BOTTOM;
      if (plotWidth <= 0 || plotHeight <= 0) return;

      // Only the candles inside the window are looked at or drawn.
      const start = lowerBound(candles, view.from - intervalMs);
      const end = lowerBound(candles, view.to);
      const time = createTimeScale(view.from, view.to, 0, plotWidth);
      const price = createPriceScale(priceRange(candles, start, end), 0, plotHeight);

      // Snap to whole device pixels so lines stay sharp on high-DPI screens.
      const snap = (value: number) => Math.round(value * ratio) / ratio;
      const pixel = 1 / ratio;
      const vertical = (x: number, top: number, bottom: number) => c.fillRect(snap(x), top, pixel, bottom - top);
      const horizontal = (y: number, left: number, right: number) => c.fillRect(left, snap(y), right - left, pixel);

      const { ticks: prices, step: priceStep } = priceTicks(price.min, price.max, Math.floor(plotHeight / 50));
      const { ticks: times, step: timeStep } = timeTicks(view.from, view.to, Math.floor(plotWidth / 90));
      const decimals = Math.min(8, Math.max(2, Math.ceil(-Math.log10(priceStep))));

      if (candles.length > 0) {
        c.fillStyle = COLORS.grid;
        for (const value of prices) horizontal(price.toY(value), 0, plotWidth);
        for (const value of times) vertical(time.toX(value), 0, plotHeight);

        c.fillStyle = COLORS.text;
        c.textAlign = 'left';
        for (const value of prices) c.fillText(value.toFixed(decimals), plotWidth + 6, price.toY(value));
        c.textAlign = 'center';
        for (const value of times) {
          const midnight = value % 86_400_000 === 0;
          const label = timeStep >= 86_400_000 || midnight ? day(value).slice(5) : clock(value, timeStep < 60_000);
          c.fillText(label, time.toX(value), plotHeight + 13);
        }
      }

      c.fillStyle = COLORS.border;
      horizontal(plotHeight, 0, width);
      vertical(plotWidth, 0, plotHeight);

      c.save();
      c.beginPath();
      c.rect(0, 0, plotWidth, plotHeight);
      c.clip();
      const slot = (intervalMs / (view.to - view.from)) * plotWidth;
      // The 1s view: bodies at least 4 px wide and 2 px tall, so quiet, flat seconds stay visible.
      const fine = intervalMs < 60_000;
      const minHeight = fine ? 2 : pixel;
      const body = fine ? Math.max(4, snap(slot * 0.8)) : Math.max(pixel, snap(slot * 0.7));
      if (style === 'area') {
        const points = areaPoints(candles, start, end, (t) => time.toX(t + intervalMs / 2), price.toY);
        if (points.length) {
          const topY = Math.min(...points.map(([, y]) => y));
          const fill = c.createLinearGradient(0, topY, 0, plotHeight);
          fill.addColorStop(0, 'rgba(215, 166, 232, 0.35)');
          fill.addColorStop(1, 'rgba(215, 166, 232, 0)');
          c.beginPath();
          points.forEach(([x, y], k) => (k ? c.lineTo(x, y) : c.moveTo(x, y)));
          c.lineTo(points[points.length - 1][0], plotHeight);
          c.lineTo(points[0][0], plotHeight);
          c.closePath();
          c.fillStyle = fill;
          c.fill();
          c.beginPath();
          points.forEach(([x, y], k) => (k ? c.lineTo(x, y) : c.moveTo(x, y)));
          c.strokeStyle = COLORS.accent;
          c.lineWidth = 2;
          c.lineJoin = 'round';
          c.lineCap = 'round';
          c.stroke();
        }
      }
      for (let i = style === 'area' ? end : start; i < end; i++) {
        const candle = candles[i];
        const x = time.toX(candle.time + intervalMs / 2);
        c.fillStyle = candle.close >= candle.open ? COLORS.up : COLORS.down;
        const high = price.toY(candle.high);
        vertical(x, high, Math.max(price.toY(candle.low), high + pixel));
        const top = price.toY(Math.max(candle.open, candle.close));
        const bottom = price.toY(Math.min(candle.open, candle.close));
        const height = Math.max(minHeight, snap(bottom - top));
        c.fillRect(snap(x - body / 2), snap((top + bottom) / 2 - height / 2), body, height);
      }
      c.restore();

      if (candles.length === 0) {
        c.fillStyle = COLORS.text;
        c.textAlign = 'center';
        c.fillText('No data', plotWidth / 2, plotHeight / 2);
        return;
      }

      const label = (text: string, x: number, y: number, background: string = COLORS.label, color: string = COLORS.bright) => {
        const boxWidth = c.measureText(text).width + 12;
        c.fillStyle = background;
        c.fillRect(x, y - 10, boxWidth, 20);
        c.fillStyle = color;
        c.textAlign = 'left';
        c.fillText(text, x + 6, y);
      };

      // 24h reference: dotted, with its tag inside the plot on the right.
      const ref = referenceLine(reference, intervalMs, price.toY, plotHeight);
      if (ref) {
        c.save();
        c.strokeStyle = 'rgba(236, 228, 240, 0.45)';
        c.setLineDash([1, 4]);
        c.lineWidth = 1;
        c.beginPath();
        c.moveTo(0, snap(ref.y) + 0.5 / ratio);
        c.lineTo(plotWidth, snap(ref.y) + 0.5 / ratio);
        c.stroke();
        c.restore();
        // Tag just under its line, never over the readout row at the top.
        label(ref.text, plotWidth - c.measureText(ref.text).width - 18, Math.min(Math.max(ref.y + 12, 40), plotHeight - 10), 'rgba(40, 30, 46, 0.9)');
      }

      // Last-price line: dashed across the plot, with an arrow in the tag so colour is not the only clue.
      const last = lastPriceLine(candles, price.toY, plotHeight, decimals);
      if (last) {
        const color = last.up ? COLORS.up : COLORS.down;
        c.save();
        c.strokeStyle = color;
        c.lineWidth = 1;
        c.setLineDash([4, 4]);
        c.beginPath();
        c.moveTo(0, snap(last.y) + 0.5 / ratio);
        c.lineTo(plotWidth, snap(last.y) + 0.5 / ratio);
        c.stroke();
        c.restore();
        label(last.text, plotWidth + 1, Math.min(Math.max(last.y, 10), plotHeight - 10), color, '#120d14');
      }

      // The OHLC readout follows the mouse, or shows the latest candle.
      let shownTime = candles[candles.length - 1].time;
      if (pointer && pointer.x >= 0 && pointer.x < plotWidth && pointer.y >= 0 && pointer.y < plotHeight) {
        shownTime = bucketStart(time.toTime(pointer.x), intervalMs);
        const x = time.toX(shownTime + intervalMs / 2);
        c.fillStyle = COLORS.cross;
        vertical(x, 0, plotHeight);
        horizontal(pointer.y, 0, plotWidth);
        label(price.toPrice(pointer.y).toFixed(2), plotWidth + 1, pointer.y);
        const text = `${day(shownTime)} ${clock(shownTime, intervalMs < 60_000)} UTC`;
        const half = (c.measureText(text).width + 12) / 2;
        label(text, Math.min(Math.max(0, x - half), plotWidth - half * 2), plotHeight + 13);
      }

      const shown = candles[lowerBound(candles, shownTime)];
      if (pointer && shown && shown.time === shownTime && pointer.x >= 0 && pointer.x < plotWidth && pointer.y >= 0 && pointer.y < plotHeight) {
        // A glowing dot on the close and a small card with the bar's numbers, kept inside the plot.
        const dotX = time.toX(shown.time + intervalMs / 2);
        const dotY = price.toY(shown.close);
        c.save();
        c.shadowColor = COLORS.accent;
        c.shadowBlur = 12;
        c.fillStyle = COLORS.accent;
        c.beginPath();
        c.arc(dotX, dotY, 4, 0, Math.PI * 2);
        c.fill();
        c.restore();
        const f = (n: number) => n.toFixed(2);
        const change = shown.close - shown.open;
        const pct = shown.open ? (change / shown.open) * 100 : 0;
        const lines = [
          `${day(shown.time)} ${clock(shown.time, intervalMs < 60_000)} UTC`,
          `O ${f(shown.open)}   H ${f(shown.high)}`,
          `L ${f(shown.low)}   C ${f(shown.close)}`,
          `${change >= 0 ? '▲' : '▼'} ${change >= 0 ? '+' : ''}${f(change)} (${change >= 0 ? '+' : ''}${pct.toFixed(2)}%)`,
        ];
        const boxW = Math.max(...lines.map((line) => c.measureText(line).width)) + 20;
        const boxH = lines.length * 17 + 12;
        const at = tooltipPosition(pointer.x, pointer.y, boxW, boxH, plotWidth, plotHeight);
        c.fillStyle = 'rgba(28, 20, 32, 0.92)';
        c.strokeStyle = 'rgba(215, 166, 232, 0.35)';
        c.beginPath();
        if (c.roundRect) c.roundRect(at.x, at.y, boxW, boxH, 10);
        else c.rect(at.x, at.y, boxW, boxH);
        c.fill();
        c.stroke();
        c.textAlign = 'left';
        lines.forEach((line, k) => {
          c.fillStyle = k === 3 ? (change >= 0 ? COLORS.up : COLORS.down) : k === 0 ? COLORS.text : COLORS.bright;
          c.fillText(line, at.x + 10, at.y + 14 + k * 17);
        });
      }
      c.textAlign = 'left';
      c.fillStyle = COLORS.bright;
      const stamp = `${clock(shownTime, intervalMs < 60_000)} UTC`;
      if (shown && shown.time === shownTime) {
        const f = (n: number) => n.toFixed(2);
        c.fillText(`${stamp}   O ${f(shown.open)}   H ${f(shown.high)}   L ${f(shown.low)}   C ${f(shown.close)}`, 10, 16);
      } else {
        c.fillText(`${stamp}   no data`, 10, 16);
      }

      drawTrust(c, events, highlight, view, plotWidth, plotHeight, snap);
    },
  };
}

const MARKER_COLORS = { warning: '#f5a524', info: '#8c9cff' };

/** One shape per kind, plus its letter: colour is never the only clue. */
function drawShape(c: CanvasRenderingContext2D, event: TrustEvent, x: number, y: number) {
  const s = MARKER_HALF;
  c.beginPath();
  switch (event.kind) {
    case 'duplicate': // square
      c.rect(x - s + 1, y - s + 1, 2 * s - 2, 2 * s - 2);
      break;
    case 'out_of_order': // triangle pointing up
      c.moveTo(x, y - s - 1);
      c.lineTo(x + s + 1, y + s);
      c.lineTo(x - s - 1, y + s);
      c.closePath();
      break;
    case 'discontinuity': // wide pill
      c.roundRect(x - s - 3, y - s + 2, 2 * s + 6, 2 * s - 4, s);
      break;
    case 'disconnect': // diamond
      c.moveTo(x, y - s - 1);
      c.lineTo(x + s + 1, y);
      c.lineTo(x, y + s + 1);
      c.lineTo(x - s - 1, y);
      c.closePath();
      break;
    case 'reconnect': // circle
      c.arc(x, y, s, 0, Math.PI * 2);
      break;
    case 'backfilled': // triangle pointing down
      c.moveTo(x - s - 1, y - s);
      c.lineTo(x + s + 1, y - s);
      c.lineTo(x, y + s + 1);
      c.closePath();
      break;
  }
}

function wrap(c: CanvasRenderingContext2D, text: string, maxWidth: number): string[] {
  const lines: string[] = [];
  let line = '';
  for (const word of text.split(' ')) {
    const next = line ? `${line} ${word}` : word;
    if (line && c.measureText(next).width > maxWidth) {
      lines.push(line);
      line = word;
    } else line = next;
  }
  if (line) lines.push(line);
  return lines;
}

function drawTrust(
  c: CanvasRenderingContext2D,
  events: readonly TrustEvent[],
  highlight: TrustEvent | null,
  view: Frame['view'],
  plotWidth: number,
  plotHeight: number,
  snap: (value: number) => number,
) {
  const y = plotHeight + LANE_OFFSET;
  c.save();
  c.beginPath();
  c.rect(0, plotHeight + 1, plotWidth, AXIS_BOTTOM);
  c.clip();
  let shown: { x: number } | null = null;
  for (const { event, x, x1, x2 } of placeMarkers(events, view, plotWidth)) {
    const color = MARKER_COLORS[event.severity];
    if (event.kind === 'discontinuity') {
      // The span of missing candles, with end caps.
      c.fillStyle = color;
      c.fillRect(snap(x1), y - 1, Math.max(1, snap(x2 - x1)), 2);
      c.fillRect(snap(x1), y - 5, 1.5, 10);
      c.fillRect(snap(x2) - 1.5, y - 5, 1.5, 10);
    }
    drawShape(c, event, x, y);
    c.fillStyle = color;
    c.fill();
    if (event === highlight) {
      c.lineWidth = 2;
      c.strokeStyle = '#ffffff';
      c.stroke();
      shown = { x };
    }
    c.fillStyle = '#0f1218';
    c.font = 'bold 10px system-ui, sans-serif';
    c.textAlign = 'center';
    const nudge = event.kind === 'out_of_order' ? 3 : event.kind === 'backfilled' ? -2 : 0;
    c.fillText(event.letter, x, y + nudge + 0.5);
  }
  c.restore();

  if (!highlight || !shown) return;
  // Tooltip just above the axis, with the same sentence as the Trust panel.
  c.font = '12px system-ui, sans-serif';
  const lines = wrap(c, highlight.message, Math.min(360, plotWidth - 24));
  const boxWidth = Math.max(...lines.map((line) => c.measureText(line).width)) + 16;
  const boxHeight = lines.length * 16 + 10;
  const left = Math.min(Math.max(4, shown.x - boxWidth / 2), plotWidth - boxWidth - 4);
  const top = plotHeight - boxHeight - 6;
  c.fillStyle = '#1d222c';
  c.strokeStyle = MARKER_COLORS[highlight.severity];
  c.lineWidth = 1;
  c.beginPath();
  c.roundRect(left, top, boxWidth, boxHeight, 4);
  c.fill();
  c.stroke();
  c.fillStyle = '#e6eaf2';
  c.textAlign = 'left';
  lines.forEach((line, i) => c.fillText(line, left + 8, top + 13 + i * 16));
}

import { bucketStart, lowerBound } from '../model/series';
import { createPriceScale, createTimeScale, priceRange, priceTicks, timeTicks } from '../scale/scale';
import { AXIS_BOTTOM, AXIS_RIGHT, type Frame, type Renderer } from './renderer';

const COLORS = {
  background: '#0f1218',
  grid: '#1d222c',
  border: '#2c3340',
  text: '#9aa4b5',
  bright: '#e6eaf2',
  up: '#26a69a',
  down: '#ef5350',
  cross: '#6b7486',
  label: '#2c3340',
};
const FONT = '12px system-ui, sans-serif';

const two = (n: number) => String(n).padStart(2, '0');
const clock = (time: number) => {
  const date = new Date(time);
  return `${two(date.getUTCHours())}:${two(date.getUTCMinutes())}`;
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

    draw({ candles, view, intervalMs, pointer }: Frame) {
      const c = context;
      c.setTransform(ratio, 0, 0, ratio, 0, 0);
      c.fillStyle = COLORS.background;
      c.fillRect(0, 0, width, height);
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
          const label = timeStep >= 86_400_000 || midnight ? day(value).slice(5) : clock(value);
          c.fillText(label, time.toX(value), plotHeight + AXIS_BOTTOM / 2);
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
      const body = Math.max(pixel, snap(slot * 0.7));
      for (let i = start; i < end; i++) {
        const candle = candles[i];
        const x = time.toX(candle.time + intervalMs / 2);
        c.fillStyle = candle.close >= candle.open ? COLORS.up : COLORS.down;
        const high = price.toY(candle.high);
        vertical(x, high, Math.max(price.toY(candle.low), high + pixel));
        const top = price.toY(Math.max(candle.open, candle.close));
        const bottom = price.toY(Math.min(candle.open, candle.close));
        c.fillRect(snap(x - body / 2), snap(top), body, Math.max(pixel, snap(bottom - top)));
      }
      c.restore();

      if (candles.length === 0) {
        c.fillStyle = COLORS.text;
        c.textAlign = 'center';
        c.fillText('No data', plotWidth / 2, plotHeight / 2);
        return;
      }

      const label = (text: string, x: number, y: number) => {
        const boxWidth = c.measureText(text).width + 12;
        c.fillStyle = COLORS.label;
        c.fillRect(x, y - 10, boxWidth, 20);
        c.fillStyle = COLORS.bright;
        c.textAlign = 'left';
        c.fillText(text, x + 6, y);
      };

      // The OHLC readout follows the mouse, or shows the latest candle.
      let shownTime = candles[candles.length - 1].time;
      if (pointer && pointer.x >= 0 && pointer.x < plotWidth && pointer.y >= 0 && pointer.y < plotHeight) {
        shownTime = bucketStart(time.toTime(pointer.x), intervalMs);
        const x = time.toX(shownTime + intervalMs / 2);
        c.fillStyle = COLORS.cross;
        vertical(x, 0, plotHeight);
        horizontal(pointer.y, 0, plotWidth);
        label(price.toPrice(pointer.y).toFixed(2), plotWidth + 1, pointer.y);
        const text = `${day(shownTime)} ${clock(shownTime)} UTC`;
        const half = (c.measureText(text).width + 12) / 2;
        label(text, Math.min(Math.max(0, x - half), plotWidth - half * 2), plotHeight + AXIS_BOTTOM / 2);
      }

      const shown = candles[lowerBound(candles, shownTime)];
      c.textAlign = 'left';
      c.fillStyle = COLORS.bright;
      const stamp = `${clock(shownTime)} UTC`;
      if (shown && shown.time === shownTime) {
        const f = (n: number) => n.toFixed(2);
        c.fillText(`${stamp}   O ${f(shown.open)}   H ${f(shown.high)}   L ${f(shown.low)}   C ${f(shown.close)}`, 10, 16);
      } else {
        c.fillText(`${stamp}   no data`, 10, 16);
      }
    },
  };
}

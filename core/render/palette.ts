// Two colour palettes for the canvas. Pure: picked by name, testable and portable.
export type Theme = 'dark' | 'light';

export interface Palette {
  grid: string; border: string; text: string; bright: string; up: string; down: string; cross: string; label: string;
  accent: string; areaTop: string; areaBottom: string; tagText: string; reference: string; referenceTag: string;
  card: string; cardBorder: string; tooltipBg: string; tooltipText: string;
}

const DARK: Palette = {
  grid: 'rgba(255, 255, 255, 0.06)', border: 'rgba(255, 255, 255, 0.12)', text: '#9aa4b5', bright: '#e6eaf2',
  up: '#26a69a', down: '#ef5350', cross: '#6b7486', label: '#2c3340', accent: '#d7a6e8',
  areaTop: 'rgba(215, 166, 232, 0.35)', areaBottom: 'rgba(215, 166, 232, 0)', tagText: '#120d14',
  reference: 'rgba(236, 228, 240, 0.45)', referenceTag: 'rgba(40, 30, 46, 0.9)',
  card: 'rgba(28, 20, 32, 0.92)', cardBorder: 'rgba(215, 166, 232, 0.35)', tooltipBg: '#1d222c', tooltipText: '#e6eaf2',
};

// No purple in light mode: blue accent, dark text on white.
const LIGHT: Palette = {
  grid: 'rgba(27, 34, 48, 0.07)', border: '#d5dae3', text: '#5b6578', bright: '#1b2230',
  up: '#0f9d7a', down: '#d6403c', cross: '#8a93a6', label: '#e3e6ec', accent: '#2563eb',
  areaTop: 'rgba(37, 99, 235, 0.28)', areaBottom: 'rgba(37, 99, 235, 0)', tagText: '#ffffff',
  reference: 'rgba(27, 34, 48, 0.45)', referenceTag: 'rgba(255, 255, 255, 0.95)',
  card: 'rgba(255, 255, 255, 0.97)', cardBorder: '#c9d3e6', tooltipBg: '#ffffff', tooltipText: '#1b2230',
};

export function palette(theme: Theme): Palette {
  return theme === 'light' ? LIGHT : DARK;
}

// The Trust and Agent View panels beside the chart. They hold only what they show, never the series.
import { TRUST_KINDS, TRUST_LETTERS, TRUST_NAMES, type TrustCounts, type TrustEvent } from '../model/trust';
import type { ChartContext } from '../view/context';
import { LINK_INTERVALS, windowQuery } from '../view/link';

export const PANEL_CSS = `
.tc-root { display: flex; width: 100%; height: 100%; min-height: 0; }
.tc-plot { flex: 1; min-width: 0; min-height: 0; position: relative; }
.tc-side { width: 330px; flex: none; overflow: auto; border-left: 1px solid var(--line, #2c3340); background: #12161d;
  color: var(--text, #c8cfdb); font: 12px/1.4 system-ui, sans-serif; }
.tc-side details { border-bottom: 1px solid var(--line, #2c3340); padding: 6px 10px; }
.tc-side summary { cursor: pointer; font-weight: 600; color: var(--text, #e6eaf2); padding: 2px 0; }
.tc-counts { display: grid; grid-template-columns: repeat(3, 1fr); gap: 4px; margin: 6px 0; padding: 0; list-style: none; }
.tc-counts li { display: flex; gap: 6px; align-items: center; }
.tc-letter { display: inline-grid; place-items: center; width: 16px; height: 16px; border-radius: 3px;
  background: #f5a524; color: #0f1218; font-weight: 700; font-size: 10px; flex: none; }
.tc-letter.info { background: #8c9cff; }
.tc-events { margin: 4px 0; padding: 0; list-style: none; }
.tc-events li { display: flex; gap: 6px; padding: 3px 0; border-top: 1px solid var(--line, #1d222c); }
.tc-empty { color: var(--muted, #7d8799); }
.tc-summary { margin: 6px 0; color: var(--text, #e6eaf2); }
.tc-json { margin: 6px 0 2px; padding: 6px; background: var(--code-bg, #0b0e13); border: 1px solid var(--line, #1d222c); border-radius: 4px;
  max-height: 320px; overflow: auto; font: 11px/1.35 ui-monospace, Consolas, monospace; white-space: pre; }
.tc-tiles { display: grid; grid-template-columns: repeat(auto-fill, minmax(92px, 1fr)); gap: 6px; margin: 6px 0 8px; }
.tc-tile { border: 1px solid var(--line, #2c3340); border-radius: 10px; padding: 5px 8px; display: flex; flex-direction: column; min-width: 0; }
.tc-tile-label { font-size: 11px; color: var(--muted, #9aa4b5); }
.tc-tile-value { font-variant-numeric: tabular-nums; font-weight: 600; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.tc-up { color: var(--up, #26a69a); }
.tc-down { color: var(--down, #ef5350); }
.tc-caption { margin: 4px 0 6px; color: var(--muted, #9aa4b5); font-size: 12px; }
.tc-raw { border: 0 !important; padding: 0 !important; }
.tc-raw > summary { font-weight: 500; font-size: 12px; }
.tc-raw .tc-json { max-height: none; overflow: visible; white-space: pre-wrap; word-break: break-word; }
.tc-side button:disabled { opacity: 0.45; cursor: not-allowed; }
.tc-side button { background: var(--pill, #1d222c); color: var(--text, #e6eaf2); border: 1px solid var(--line, #2c3340); border-radius: 4px; padding: 3px 10px; cursor: pointer; }
@media (max-width: 760px) {
  .tc-root { flex-direction: column; }
  .tc-side { width: auto; max-height: 42%; border-left: 0; border-top: 1px solid var(--line, #2c3340); }
  .tc-side button { min-height: 40px; }
  .tc-side summary { min-height: 40px; display: flex; align-items: center; }
}`;

const element = <K extends keyof HTMLElementTagNameMap>(tag: K, className = '', text = '') => {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
};

const badge = (kind: (typeof TRUST_KINDS)[number], severity: 'info' | 'warning') =>
  element('span', `tc-letter${severity === 'info' ? ' info' : ''}`, TRUST_LETTERS[kind]);

const INFO_KINDS = new Set(['reconnect', 'backfilled']);

export function createTrustPanel() {
  const root = element('details');
  root.open = true;
  const summary = element('summary', '', 'Trust');
  const counts = element('ul', 'tc-counts');
  const heading = element('div', 'tc-empty', 'Last 10 events');
  const list = element('ol', 'tc-events');
  root.append(summary, counts, heading, list);

  return {
    element: root,
    update(total: TrustCounts, events: readonly TrustEvent[]) {
      const all = TRUST_KINDS.reduce((sum, kind) => sum + total[kind], 0);
      summary.textContent = `Trust: ${all === 0 ? 'no feed problems' : `${all} event${all === 1 ? '' : 's'}`}`;
      counts.replaceChildren(
        ...TRUST_KINDS.map((kind) => {
          const item = element('li');
          item.append(badge(kind, INFO_KINDS.has(kind) ? 'info' : 'warning'), `${TRUST_NAMES[kind]}: ${total[kind]}`);
          return item;
        }),
      );
      const latest = events.slice(-10).reverse();
      list.replaceChildren(
        ...(latest.length
          ? latest.map((event) => {
              const item = element('li');
              item.append(badge(event.kind, event.severity), element('span', '', event.message));
              return item;
            })
          : [element('li', 'tc-empty', 'Nothing yet.')]),
      );
    },
  };
}

/** The text "Copy for AI" puts on the clipboard: the facts, plus links to verify and reopen them. */
export function aiText(context: ChartContext, origin: string, pathname: string): string {
  const json = JSON.stringify(context, null, 2);
  const head = `This is a live chart view from TraceChart (${context.symbol}, ${context.interval}).\nFacts about exactly what is on screen (JSON):\n${json}`;
  if (!Object.hasOwn(LINK_INTERVALS, context.interval)) return `${head}\nThe 1s view is built in this browser only and has no server link.`;
  const query = windowQuery(context.symbol, context.interval, context.window.from, context.window.to);
  return `${head}\nVerify these facts from the server: ${origin}/api/chart-context?${query}\nOpen this exact view in a browser: ${origin}${pathname}?${query}`;
}

export function createAgentPanel() {
  const root = element('details');
  root.open = true;
  const summary = element('summary', '', 'Agent View');
  const sentence = element('p', 'tc-summary');
  const tiles = element('div', 'tc-tiles');
  const copy = element('button', 'tc-copy', 'Copy for AI');
  const caption = element('p', 'tc-caption', 'Copies the facts about this exact chart view, plus links to verify and reopen it. Paste it into any AI.');
  const raw = element('details', 'tc-raw');
  const code = element('pre', 'tc-json');
  raw.append(element('summary', '', 'Show raw JSON'), code); // closed by default
  root.append(summary, sentence, tiles, copy, caption, raw);
  const listeners = new AbortController();
  let shown = '';
  let clipboardText = '';
  let reset: ReturnType<typeof setTimeout> | undefined;

  copy.addEventListener(
    'click',
    () => {
      const done = (result: string) => {
        // The clipboard can answer after destroy(); start no timer then.
        if (listeners.signal.aborted) return;
        copy.textContent = result;
        clearTimeout(reset);
        reset = setTimeout(() => (copy.textContent = 'Copy for AI'), 1500);
      };
      navigator.clipboard?.writeText(clipboardText).then(
        () => done('Copied'),
        () => done('Copy failed'),
      ) ?? done('Copy failed');
    },
    { signal: listeners.signal },
  );

  return {
    element: root,
    /** Only the context object is kept, as text. */
    update(context: ChartContext) {
      const text = JSON.stringify(context, null, 2);
      if (text === shown) return;
      shown = text;
      sentence.textContent = context.summary;
      code.textContent = text;
      // The same facts as small tiles, read from the context only.
      const n = (v: number | null) => (v === null ? '–' : v.toLocaleString('en-US', { maximumFractionDigits: 2 }));
      const hm = (t: number) => new Date(t).toISOString().slice(11, 16);
      const up = (context.change ?? 0) >= 0;
      const q = context.quality;
      const facts: [string, string, string?][] = [
        ['Window', `${hm(context.window.from)}–${hm(context.window.to)} UTC`],
        ['Bars', String(context.window.barCount)],
        ['Open', n(context.firstClose)],
        ['High', n(context.high)],
        ['Low', n(context.low)],
        ['Close', n(context.lastClose)],
        ['Change', context.change === null ? '–' : `${up ? '▲' : '▼'} ${n(context.change)}`, up ? 'tc-up' : 'tc-down'],
        ['Feed quality', `${q.gaps} gaps · ${q.duplicatesIgnored} dup · ${q.outOfOrderIgnored} late`],
      ];
      tiles.replaceChildren(
        ...facts.map(([label, value, tone]) => {
          const tile = element('div', 'tc-tile');
          tile.append(element('span', 'tc-tile-label', label), element('span', `tc-tile-value${tone ? ` ${tone}` : ''}`, value));
          return tile;
        }),
      );
      const here = typeof location === 'undefined' ? { origin: '', pathname: '/' } : location;
      clipboardText = aiText(context, here.origin, here.pathname);
    },
    destroy() {
      listeners.abort();
      clearTimeout(reset);
    },
  };
}

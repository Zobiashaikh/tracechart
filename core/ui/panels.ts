// The Trust and Agent View panels beside the chart. They hold only what they show, never the series.
import { TRUST_KINDS, TRUST_LETTERS, TRUST_NAMES, type TrustCounts, type TrustEvent } from '../model/trust';
import type { ChartContext } from '../view/context';
import { LINK_INTERVALS, windowQuery } from '../view/link';

export const PANEL_CSS = `
.tc-root { display: flex; width: 100%; height: 100%; min-height: 0; }
.tc-plot { flex: 1; min-width: 0; min-height: 0; position: relative; }
.tc-side { width: 330px; flex: none; overflow: auto; border-left: 1px solid #2c3340; background: #12161d;
  color: #c8cfdb; font: 12px/1.4 system-ui, sans-serif; }
.tc-side details { border-bottom: 1px solid #2c3340; padding: 6px 10px; }
.tc-side summary { cursor: pointer; font-weight: 600; color: #e6eaf2; padding: 2px 0; }
.tc-counts { display: grid; grid-template-columns: repeat(3, 1fr); gap: 4px; margin: 6px 0; padding: 0; list-style: none; }
.tc-counts li { display: flex; gap: 6px; align-items: center; }
.tc-letter { display: inline-grid; place-items: center; width: 16px; height: 16px; border-radius: 3px;
  background: #f5a524; color: #0f1218; font-weight: 700; font-size: 10px; flex: none; }
.tc-letter.info { background: #8c9cff; }
.tc-events { margin: 4px 0; padding: 0; list-style: none; }
.tc-events li { display: flex; gap: 6px; padding: 3px 0; border-top: 1px solid #1d222c; }
.tc-empty { color: #7d8799; }
.tc-summary { margin: 6px 0; color: #e6eaf2; }
.tc-json { margin: 6px 0 2px; padding: 6px; background: #0b0e13; border: 1px solid #1d222c; border-radius: 4px;
  max-height: 320px; overflow: auto; font: 11px/1.35 ui-monospace, Consolas, monospace; white-space: pre; }
.tc-actions { display: flex; flex-wrap: wrap; gap: 6px; }
.tc-side button:disabled { opacity: 0.45; cursor: not-allowed; }
.tc-side button { background: #1d222c; color: #e6eaf2; border: 1px solid #2c3340; border-radius: 4px; padding: 3px 10px; cursor: pointer; }
@media (max-width: 760px) {
  .tc-root { flex-direction: column; }
  .tc-side { width: auto; max-height: 42%; border-left: 0; border-top: 1px solid #2c3340; }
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

const ONLY_HERE = '1s arrival view exists only in this browser';

export function createAgentPanel() {
  const root = element('details');
  root.open = true;
  const summary = element('summary', '', 'Agent View');
  const sentence = element('p', 'tc-summary');
  const copy = element('button', '', 'Copy JSON');
  const agentLink = element('button', '', 'Copy agent link');
  agentLink.title = 'The /api/chart-context address for exactly this window';
  const viewLink = element('button', '', 'Copy view link');
  viewLink.title = 'A link that opens this page at exactly this window';
  const code = element('pre', 'tc-json');
  const actions = element('div', 'tc-actions');
  actions.append(copy, agentLink, viewLink);
  root.append(summary, sentence, actions, code);
  const listeners = new AbortController();
  let shown = '';
  let agentUrl = '';
  let viewUrl = '';
  const resets = new Set<ReturnType<typeof setTimeout>>();

  // Each button copies text and says so for 1.5 s.
  const copier = (button: HTMLButtonElement, label: string, text: () => string) =>
    button.addEventListener(
      'click',
      () => {
        const done = (result: string) => {
          // The clipboard can answer after destroy(); start no timer then.
          if (listeners.signal.aborted) return;
          button.textContent = result;
          const reset = setTimeout(() => {
            resets.delete(reset);
            button.textContent = label;
          }, 1500);
          resets.add(reset);
        };
        navigator.clipboard?.writeText(text()).then(
          () => done('Copied'),
          () => done('Copy failed'),
        ) ?? done('Copy failed');
      },
      { signal: listeners.signal },
    );
  copier(copy, 'Copy JSON', () => shown);
  copier(agentLink, 'Copy agent link', () => agentUrl);
  copier(viewLink, 'Copy view link', () => viewUrl);

  return {
    element: root,
    /** Only the context object is kept, as text. */
    update(context: ChartContext) {
      const text = JSON.stringify(context, null, 2);
      if (text === shown) return;
      shown = text;
      sentence.textContent = context.summary;
      code.textContent = text;
      const linkable = Object.hasOwn(LINK_INTERVALS, context.interval);
      const query = windowQuery(context.symbol, context.interval, context.window.from, context.window.to);
      const origin = typeof location === "undefined" ? "" : location.origin;
      agentUrl = linkable ? `${origin}/api/chart-context?${query}` : "";
      viewUrl = linkable ? `${origin}${typeof location === "undefined" ? "/" : location.pathname}?${query}` : "";
      for (const button of [agentLink, viewLink]) {
        button.disabled = !linkable;
        button.title = linkable ? (button === agentLink ? 'The /api/chart-context address for exactly this window' : 'A link that opens this page at exactly this window') : ONLY_HERE;
      }
    },
    destroy() {
      listeners.abort();
      for (const reset of resets) clearTimeout(reset);
      resets.clear();
    },
  };
}

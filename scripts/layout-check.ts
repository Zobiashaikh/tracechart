// npm run check:layout
// Builds the page, starts the real server (live BTC/USD), and checks it in headless Edge/Chrome
// at 390x844 (phone, touch) and 1280x800: no sideways scroll, touch targets, panels, layout shift
// over 30 s of live data plus a timeframe switch, touch pinch + drag, and the Destroy proof button.
// Screenshots go to captures/layout/ (gitignored). Needs the key in .env, like npm start.
import { mkdirSync, writeFileSync } from 'node:fs';
import { build } from 'vite';
import { startServer } from '../server/app';
import { readKey } from '../server/key';
import { launchBrowser, type Browser } from './cdp';

const rows: [string, string, boolean][] = [];
const check = (name: string, detail: string, ok: boolean) => rows.push([name, detail, ok]);
const progress = (text: string) => console.log(`... ${text}`);
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const SHOTS = 'captures/layout';

await build({ logLevel: 'silent' });
const running = await startServer({ getKey: readKey, port: 0, log: () => {} });
const url = `http://localhost:${running.port}/`;
mkdirSync(SHOTS, { recursive: true });

// Layout-shift total, ignoring shifts right after user input (that is how CLS is defined).
const CLS_OBSERVER = `window.__cls = 0; new PerformanceObserver((list) => { for (const e of list.getEntries()) if (!e.hadRecentInput) window.__cls += e.value; }).observe({ type: 'layout-shift', buffered: true });`;

async function screenshot(browser: Browser, name: string) {
  const shot = await browser.send<{ data: string }>('Page.captureScreenshot', { format: 'png' });
  writeFileSync(`${SHOTS}/${name}.png`, Buffer.from(shot.data, 'base64'));
}

async function waitFor(browser: Browser, expression: string, ms: number) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await browser.evaluate<boolean>(expression)) return true;
    await sleep(250);
  }
  return false;
}

/** The visible time window, read from the Agent View JSON (what the user sees in the panel). */
const visibleWindow = `(() => { const c = JSON.parse(document.querySelector('.tc-json').textContent); return c.window.from + '-' + c.window.to; })()`;

/** Touch gestures as pointer events (pointerType "touch") inside the page: the chart's input listens to these.
 * (CDP Input.dispatchTouchEvent never answered in headless Edge here.) */
async function touch(browser: Browser, type: 'touchStart' | 'touchMove' | 'touchEnd', points: [number, number][]) {
  const kind = type === 'touchStart' ? 'pointerdown' : type === 'touchMove' ? 'pointermove' : 'pointerup';
  await browser.evaluate(`(() => {
    const canvas = document.querySelector('.tc-plot canvas');
    const points = ${JSON.stringify(points)};
    const ids = points.length ? points.map((_, i) => i + 1) : (window.__touchIds || []);
    if ('${kind}' !== 'pointerup') window.__touchIds = ids;
    ids.forEach((id, i) => {
      const [x, y] = points[i] || window.__lastTouch?.[id] || [0, 0];
      window.__lastTouch = { ...(window.__lastTouch || {}), [id]: [x, y] };
      canvas.dispatchEvent(new PointerEvent('${kind}', { pointerId: id, pointerType: 'touch', isPrimary: i === 0, clientX: x, clientY: y, button: 0, bubbles: true, cancelable: true }));
    });
  })()`);
}

async function viewport(name: string, width: number, height: number, phone: boolean) {
  const browser = await launchBrowser();
  try {
    await browser.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: phone ? 3 : 1, mobile: phone });
    if (phone) await browser.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
    await browser.send('Page.addScriptToEvaluateOnNewDocument', { source: CLS_OBSERVER });
    progress(`${name}: opening the page`);
    await browser.send('Page.navigate', { url });
    const live = await waitFor(browser, `document.querySelector('#badge')?.textContent === 'LIVE'`, 40_000);
    check(`${name}: live data arrives`, live ? 'badge LIVE' : 'badge never LIVE (feed quiet?)', live);
    await sleep(1500);

    const layout = await browser.evaluate<{ scroll: number; inner: number; smallest: number; small: string[]; side: { top: number; bottom: number; width: number; font: number } }>(`(() => {
      const buttons = [...document.querySelectorAll('button, summary')].filter((b) => b.offsetParent);
      const heights = buttons.map((b) => b.getBoundingClientRect().height);
      const side = document.querySelector('.tc-side');
      const box = side.getBoundingClientRect();
      return {
        scroll: document.documentElement.scrollWidth, inner: innerWidth,
        smallest: Math.round(Math.min(...heights)),
        small: buttons.filter((b) => b.getBoundingClientRect().height < 40).map((b) => b.textContent.trim().slice(0, 20)),
        side: { top: Math.round(box.top), bottom: Math.round(box.bottom), width: Math.round(box.width), font: parseFloat(getComputedStyle(side).fontSize) },
      };
    })()`);
    check(`${name}: no sideways page scroll`, `page ${layout.scroll}px wide, window ${layout.inner}px`, layout.scroll <= layout.inner);
    if (phone) check(`${name}: buttons at least 40px tall`, layout.small.length ? `too small: ${layout.small.join(', ')}` : `smallest ${layout.smallest}px`, layout.small.length === 0);
    check(
      `${name}: panels readable`,
      `panel ${layout.side.width}px wide, y ${layout.side.top}-${layout.side.bottom}, text ${layout.side.font}px`,
      // On the phone the panels are cards further down the page (scroll down); on desktop they fit on screen.
      layout.side.width >= Math.min(300, width - 40) && (phone || layout.side.bottom <= height + 1) && layout.side.font >= 11,
    );
    await screenshot(browser, `${name}-live`);

    progress(`${name}: 30 s of live updates with a timeframe switch`);
    // 30 s of live updates with one timeframe switch in the middle.
    await browser.evaluate('window.__cls = 0');
    await sleep(15_000);
    await browser.evaluate(`[...document.querySelectorAll('#timeframes button')].find((b) => b.textContent === '5m').click()`);
    await sleep(15_000);
    const cls = await browser.evaluate<number>('window.__cls');
    check(`${name}: layout shift (CLS) over 30 s + switch`, cls.toFixed(4), cls < 0.01);
    await browser.evaluate(`[...document.querySelectorAll('#timeframes button')].find((b) => b.textContent === '1m').click()`);
    await sleep(600);

    if (phone) {
      progress(`${name}: pinch and drag`);
      const plot = await browser.evaluate<{ x: number; y: number; w: number; h: number }>(
        `(() => { const r = document.querySelector('.tc-plot').getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height }; })()`,
      );
      const cx = plot.x + plot.w / 2;
      const cy = plot.y + plot.h / 2;
      let before = await browser.evaluate<string>(visibleWindow);
      await touch(browser, 'touchStart', [[cx - 30, cy], [cx + 30, cy]]);
      for (let k = 1; k <= 8; k++) await touch(browser, 'touchMove', [[cx - 30 - k * 12, cy], [cx + 30 + k * 12, cy]]);
      await touch(browser, 'touchEnd', []);
      await sleep(1500); // the Agent View text refreshes on its own timer
      let after = await browser.evaluate<string>(visibleWindow);
      check(`${name}: two-finger pinch zooms`, `window ${before} -> ${after}`, before !== after);

      before = after;
      await touch(browser, 'touchStart', [[cx - 60, cy]]);
      for (let k = 1; k <= 8; k++) await touch(browser, 'touchMove', [[cx - 60 + k * 15, cy]]);
      await touch(browser, 'touchEnd', []);
      await sleep(1500); // the Agent View text refreshes on its own timer
      after = await browser.evaluate<string>(visibleWindow);
      check(`${name}: one-finger drag pans`, `window ${before} -> ${after}`, before !== after);
      await screenshot(browser, `${name}-after-touch`);
    } else {
      progress(`${name}: full screen and back`);
      const cardHeight = () => browser.evaluate<number>(`Math.round(document.querySelector('#chart-card').getBoundingClientRect().height)`);
      const before = await cardHeight();
      await browser.evaluate(`document.querySelector('#fullscreen').click()`);
      await sleep(800);
      const full = await cardHeight();
      await browser.evaluate(`document.querySelector('#fullscreen').click()`);
      await sleep(800);
      const after = await cardHeight();
      check(`${name}: chart card same size after full screen`, `${before}px -> ${full}px -> ${after}px`, after === before && full > before);
      progress(`${name}: Destroy proof button x3`);
      // Destroy proof button, clicked three times in a row.
      const readouts: string[] = [];
      for (let k = 0; k < 3; k++) {
        await browser.evaluate(`document.querySelector('#destroy-proof').click()`);
        readouts.push(await browser.evaluate<string>(`document.querySelector('#proof').dataset.ok + ' | ' + document.querySelector('#proof').textContent`));
        await sleep(2500);
      }
      const back = await waitFor(browser, `document.querySelector('#badge')?.textContent === 'LIVE' && !!document.querySelector('.tc-plot canvas')`, 40_000);
      const firstBad = readouts.find((r) => !r.startsWith('true'));
      check(`${name}: Destroy proof x3`, (firstBad ?? readouts[2]).split(' | ')[1], !firstBad);
      check(`${name}: live again after the proof`, back ? 'chart rebuilt, badge LIVE' : 'did not come back', back);
      await screenshot(browser, `${name}-after-destroy-proof`);
    }
    check(`${name}: no page errors`, browser.errors.join(' | ') || 'none', browser.errors.length === 0);
  } finally {
    browser.close();
  }
}

try {
  await viewport('phone 390x844', 390, 844, true);
  await viewport('desktop 1280x800', 1280, 800, false);
} catch (error) {
  check('run', error instanceof Error ? error.message : String(error), false);
} finally {
  await running.close();
}

const width = Math.max(...rows.map(([name]) => name.length));
console.log('\nLayout and touch check (headless)\n');
for (const [name, detail, ok] of rows) console.log(`${ok ? 'PASS' : 'FAIL'}  ${name.padEnd(width)}  ${detail}`);
const failed = rows.some(([, , ok]) => !ok);
console.log(`\n${failed ? 'FAILED' : 'ALL PASSED'} (${rows.filter(([, , ok]) => ok).length}/${rows.length}); screenshots in ${SHOTS}/`);
process.exit(failed ? 1 : 0);

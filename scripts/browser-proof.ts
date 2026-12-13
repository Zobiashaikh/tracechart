// npm run test:browser            destroy() proof + data hygiene in a real headless browser
// npm run test:browser -- --soak  also about 2 minutes of fast fake ticks, with heap size before and after
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { build } from 'vite';
import { createStaticHandler } from '../server/static';
import { launchBrowser } from './cdp';

const soak = process.argv.includes('--soak');
const rows: [string, string, boolean][] = [];
const check = (name: string, detail: string, ok: boolean) => rows.push([name, detail, ok]);
const show = (counts: Record<string, number>) => Object.entries(counts).map(([k, v]) => `${k} ${v}`).join(', ');

const out = mkdtempSync(join(tmpdir(), 'tracechart-harness-'));
await build({
  configFile: false,
  logLevel: 'silent',
  root: resolve('tests/browser'),
  base: './',
  build: { outDir: out, emptyOutDir: true, rollupOptions: { input: resolve('tests/browser/harness.html') } },
});
const files = createStaticHandler(out);
const server = createServer((request, response) => void files(request, response)).listen(0);
await new Promise((done) => server.once('listening', done));
const url = `http://localhost:${(server.address() as AddressInfo).port}/harness.html`;

const browser = await launchBrowser();
let failed = false;
try {
  await browser.send('Page.navigate', { url });
  for (let i = 0; i < 100; i++) {
    if (await browser.evaluate<boolean>('typeof window.__proof === "object"')) break;
    await new Promise((done) => setTimeout(done, 100));
  }

  type Counts = Record<'listeners' | 'timers' | 'intervals' | 'frames' | 'observers', number>;
  const run = await browser.evaluate<{
    baseline: Counts;
    during: Counts;
    duringNodes: number;
    after: Counts;
    later: Counts;
    leftInHost: number;
    baseNodes: number;
    cyclesFlat: boolean;
    firstBadCycle: unknown;
    end: { counts: Counts; nodes: number };
  }>('window.__proof.run()');

  const delta = (counts: Counts) =>
    Object.fromEntries(Object.entries(counts).map(([k, v]) => [k, v - run.baseline[k as keyof Counts]])) as Counts;
  const after = delta(run.after);
  for (const key of Object.keys(after) as (keyof Counts)[]) {
    check(`after destroy: ${key}`, `while running ${run.during[key] - run.baseline[key]}, after ${after[key]}`, after[key] === 0);
  }
  check('after destroy: chart DOM nodes', `while running ${run.duringNodes}, left in container ${run.leftInHost}`, run.leftInHost === 0);
  const later = delta(run.later);
  check('2 s after destroy (late work)', show(later), Object.values(later).every((v) => v === 0));
  check('50 create/destroy cycles', run.cyclesFlat ? 'all counts and page node count flat' : `changed: ${JSON.stringify(run.firstBadCycle)}`, run.cyclesFlat);
  const end = delta(run.end.counts);
  check('after the 50 cycles', `${show(end)}, page nodes ${run.end.nodes} (start ${run.baseNodes})`, Object.values(end).every((v) => v === 0) && run.end.nodes === run.baseNodes);

  const hygiene = await browser.evaluate<{ newGlobals: string[]; attributeHits: string[]; globalHits: string[]; storage: number }>('window.__proof.hygiene()');
  check('no new globals on window', hygiene.newGlobals.join(', ') || 'none (allowed: __before, __proof)', hygiene.newGlobals.length === 0);
  check('no prices in DOM attributes', hygiene.attributeHits.join(', ') || 'none', hygiene.attributeHits.length === 0);
  check('no global holds candles', hygiene.globalHits.join(', ') || 'none', hygiene.globalHits.length === 0);
  check('no localStorage/sessionStorage', `${hygiene.storage} keys`, hygiene.storage === 0);
  check('no page errors', browser.errors.join(' | ') || 'none', browser.errors.length === 0);

  if (soak) {
    const heap = async () => {
      await browser.send('HeapProfiler.collectGarbage');
      return (await browser.send<{ usedSize: number }>('Runtime.getHeapUsage')).usedSize / 1e6;
    };
    const soakMs = Number(process.env.SOAK_MS) || 120_000;
    console.log(`soak: warming up (5 s), then ${soakMs / 1000} s of fast fake ticks...`);
    // Warm up first, so code compiled on first use is not counted as growth.
    await browser.evaluate('window.__proof.soak(5000)');
    await browser.send('HeapProfiler.enable');
    const start = await heap();
    const result = await browser.evaluate<{ ticks: number; trustEvents: number; barCount: number }>(`window.__proof.soak(${soakMs})`);
    const endHeap = await heap();
    check(
      'soak: heap before / after',
      `${start.toFixed(1)} MB -> ${endHeap.toFixed(1)} MB after ${result.ticks} ticks (Trust list ${result.trustEvents})`,
      endHeap < start * 1.5 + 2,
    );
  }
} catch (error) {
  failed = true;
  console.log(`FAIL: ${error instanceof Error ? error.message : error}`);
} finally {
  browser.close();
  server.close();
  rmSync(out, { recursive: true, force: true });
}

const width = Math.max(...rows.map(([name]) => name.length));
console.log(`\ndestroy() proof and data hygiene (${browser.name}, headless)\n`);
for (const [name, detail, ok] of rows) console.log(`${ok ? 'PASS' : 'FAIL'}  ${name.padEnd(width)}  ${detail}`);
failed ||= rows.some(([, , ok]) => !ok);
console.log(`\n${failed ? 'FAILED' : 'ALL PASSED'} (${rows.filter(([, , ok]) => ok).length}/${rows.length})`);
process.exit(failed ? 1 : 0);

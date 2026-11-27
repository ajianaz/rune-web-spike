// Spike smoke + measurement script (E1–E3, E6 partial).
// Usage: node spike.mjs [--scene N] [--ws URL] [--out results.json]
// Serves ./web on a port, opens Chromium, waits for the Rune canvas, measures frames.
import { createRequire } from 'node:module';
import { createServer } from 'node:http';
import { readFileSync, existsSync, writeFileSync } from 'node:fs';
import { join, extname } from 'node:path';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');

const args = process.argv.slice(2);
const get = (name, def) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && args[i + 1] ? args[i + 1] : def;
};
const scene = get('scene', '2000');
const wsUrl = get('ws', '');
const outFile = get('out', '');

const root = new URL('./web/', import.meta.url).pathname;
const mimes = { '.html': 'text/html', '.js': 'text/javascript', '.wasm': 'application/wasm', '.d.ts': 'text/plain' };
const server = createServer((req, res) => {
  const p = req.url.split('?')[0];
  const f = p === '/' ? 'index.html' : p.slice(1);
  const file = join(root, f);
  if (!existsSync(file)) { res.writeHead(404); res.end('no'); return; }
  res.writeHead(200, { 'content-type': mimes[extname(file)] || 'application/octet-stream' });
  res.end(readFileSync(file));
});
await new Promise(r => server.listen(0, '127.0.0.1', r));
const port = server.address().port;
const url = `http://127.0.0.1:${port}/` + (wsUrl ? `?scene=${scene}&ws=${encodeURIComponent(wsUrl)}` : `?scene=${scene}`);
console.log('serving', url);

const browser = await chromium.launch({ args: ['--enable-unsafe-webgpu', '--use-webgpu-adapter=default'] });
const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
const errors = [];
page.on('pageerror', e => errors.push(String(e)));
page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });

await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 60000 });

// wait for the Rune canvas
const canvasSel = 'canvas[data-rune-canvas]';
let canvasFound = false;
try {
  await page.waitForSelector(canvasSel, { timeout: 45000 });
  canvasFound = true;
} catch { /* recorded below */ }

const result = {
  url, canvasFound,
  readyMs: null, frames: 0, elements: null, zoom: null,
  perfSamples: 0, p50FrameMs: null, p95FrameMs: null,
  a11yMirror: null, status: null, errors: errors.slice(0, 10),
};

if (canvasFound) {
  result.readyMs = await page.evaluate(() => (window.__spikeReady ?? 0) - (window.__spikeBoot ?? 0));
  await page.waitForTimeout(3000);
  const perf = await page.evaluate(() => {
    const w = window.__spikePerf;
    if (!w) return null;
    const ts = w.frames.map(f => f.t);
    const deltas = ts.slice(1).map((t, i) => t - ts[i]).filter(d => d > 0 && d < 1000);
    deltas.sort((a, b) => a - b);
    const q = p => deltas.length ? deltas[Math.floor(p * (deltas.length - 1))] : null;
    return {
      frames: w.frames.length,
      last: w.frames[w.frames.length - 1],
      p50: q(0.5), p95: q(0.95),
    };
  });
  if (perf) {
    result.frames = perf.frames;
    result.perfSamples = perf.frames;
    result.p50FrameMs = perf.p50;
    result.p95FrameMs = perf.p95;
    result.elements = perf.last?.elements ?? null;
    result.zoom = perf.last?.zoom ?? null;
  }
  // a11y mirror inspection (E6 partial)
  result.a11yMirror = await page.evaluate(() => {
    const rootEl = document.querySelector('[data-rune-a11y]');
    if (!rootEl) return null;
    const roles = {};
    for (const el of rootEl.querySelectorAll('[role]')) {
      const r = el.getAttribute('role');
      roles[r] = (roles[r] || 0) + 1;
    }
    return { root: true, roles };
  });
  result.status = await page.evaluate(() => document.querySelector('[data-rune-a11y] [data-rune-role-label]')?.textContent ?? null);
}

console.log(JSON.stringify(result, null, 2));
if (outFile) writeFileSync(outFile, JSON.stringify(result, null, 2));
await browser.close();
server.close();
process.exit(canvasFound ? 0 : 1);

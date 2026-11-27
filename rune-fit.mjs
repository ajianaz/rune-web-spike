// Rune-side fit+pan+zoom parity with canvas-perf.mjs's Pixi measurements.
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
import { createServer } from 'node:http';
import { readFileSync, existsSync } from 'node:fs';
import { join, extname } from 'node:path';
const args = process.argv.slice(2);
const get = (n, d) => { const i = args.indexOf(`--${n}`); return i >= 0 && args[i + 1] !== undefined ? args[i + 1] : d; };
const scene = get('scene', '5000'); const mode = get('mode', 'shape');
const root = new URL('./web/', import.meta.url).pathname;
const mimes = { '.html': 'text/html', '.js': 'text/javascript', '.wasm': 'application/wasm', '.ttf': 'font/ttf' };
const server = createServer((req, res) => {
  const p = req.url.split('?')[0];
  const f = p === '/' ? 'index.html' : p.slice(1);
  const file = join(root, f);
  if (!existsSync(file)) { res.writeHead(404); res.end(); return; }
  res.writeHead(200, { 'content-type': mimes[extname(file)] || 'application/octet-stream' });
  res.end(readFileSync(file));
});
await new Promise(r => server.listen(0, '127.0.0.1', r));
const port = server.address().port;
const browser = await chromium.launch({ headless: false, args: ['--enable-unsafe-webgpu'] });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
await page.goto(`http://127.0.0.1:${port}/?scene=${scene}&mode=${mode}`, { waitUntil: 'domcontentloaded' });
await page.waitForSelector('canvas[data-rune-canvas]', { timeout: 45000 });
await page.evaluate(() => document.fonts.ready);
await page.waitForTimeout(800);

// zoom out so all nodes visible (fit), via ctrl+wheel (scene spans 40 cols * 116 + margins)
await page.mouse.move(720, 450);
await page.keyboard.down('Control');
const notches = Math.ceil(Math.log(1600 / (40 * 116)) / Math.log(0.85)) * -6 + 20;
for (let i = 0; i < 30; i++) { await page.mouse.wheel(0, 120); await page.waitForTimeout(25); }
await page.keyboard.up('Control');
await page.waitForTimeout(500);
const zoomPct = await page.evaluate(() => Math.round((window.__spikePerf.frames.at(-1)?.zoom ?? 0) * 100));

// pan at fit: wheel deltas (trackpad-style), saturated
await page.evaluate(() => { window.__spikePerf.frames.length = 0; });
await page.mouse.move(700, 450);
for (let i = 0; i < 100; i++) { await page.mouse.move(700 + i * 6, 450 + i * 3); await page.mouse.down(); }
// simpler: drag
await page.mouse.up();
await page.evaluate(() => { window.__spikePerf.frames.length = 0; });
await page.mouse.move(400, 450);
await page.mouse.down();
for (let i = 0; i < 100; i++) { await page.mouse.move(400 + i * 9, 450 + i * 4); }
await page.mouse.up();
await page.waitForTimeout(400);
const pan = await page.evaluate(() => {
  const fs = window.__spikePerf.frames;
  const deltas = fs.slice(1).map((f, i) => fs[i + 1].t - fs[i].t).filter(d => d > 0 && d < 1000).sort((a, b) => a - b);
  const q = p => deltas.length ? +deltas[Math.floor(p * (deltas.length - 1))].toFixed(1) : null;
  return { frames: fs.length, p50: q(0.5), p95: q(0.95), max: deltas[deltas.length - 1] ?? null };
});
// zoom in-out at fit
await page.mouse.move(720, 450);
await page.keyboard.down('Control');
for (let i = 0; i < 12; i++) { await page.mouse.wheel(0, -120); }
for (let i = 0; i < 12; i++) { await page.mouse.wheel(0, 120); }
await page.keyboard.up('Control');
await page.waitForTimeout(500);
const zoomRaw = await page.evaluate(() => {
  const fs = window.__spikePerf.frames;
  const deltas = fs.slice(1).map((f, i) => ({ d: +(fs[i + 1].t - fs[i].t).toFixed(1), els: fs[i + 1].elements, z: +fs[i + 1].zoom.toFixed(2) }));
  return deltas;
});
const sorted = zoomRaw.map(x => x.d).filter(d => d > 0 && d < 1000).sort((a, b) => a - b);
const q = p => sorted.length ? +sorted[Math.floor(p * (sorted.length - 1))].toFixed(1) : null;
const zoom = { frames: zoomRaw.length, p50: q(0.5), p95: q(0.95), max: sorted[sorted.length - 1] ?? null };
const worst = [...zoomRaw].sort((a, b) => b.d - a.d).slice(0, 4);
console.log(JSON.stringify({ side: 'rune', scene: Number(scene), mode, viewport: '1440x900', fitZoomPercent: zoomPct, panAtFit: pan, zoomInOut: zoom, worstZoomFrames: worst }));
await browser.close(); server.close();

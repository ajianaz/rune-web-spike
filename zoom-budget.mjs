import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
import { createServer } from 'node:http';
import { readFileSync, existsSync, writeFileSync } from 'node:fs';
import { join, extname } from 'node:path';
const args = process.argv.slice(2);
const get = (n, d) => { const i = args.indexOf(`--${n}`); return i >= 0 && args[i + 1] !== undefined ? args[i + 1] : d; };
const scene = get('scene', '20000'); const mode = get('mode', 'shape');
const outFile = get('out', '');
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
await page.waitForTimeout(1500);
// first-wheel hole happened on ctrl+wheel; do one throwaway zoom first
await page.mouse.move(720, 450);
await page.keyboard.down('Control');
await page.mouse.wheel(0, 120);
await page.keyboard.up('Control');
await page.waitForTimeout(3000);
const preZoom = await page.evaluate(() => ({ frames: window.__spikePerf.frames.length, zoom: window.__spikePerf.frames.at(-1)?.zoom }));
await page.evaluate(() => { window.__rafLog = []; window.__rafStop = false;
  const loop = (t) => { window.__rafLog.push(t); if (!window.__rafStop) requestAnimationFrame(loop); };
  requestAnimationFrame(loop);
  window.__spikePerf.frames.length = 0; });
// alternating zoom in/out, saturated
await page.keyboard.down('Control');
for (let i = 0; i < 30; i++) { await page.mouse.wheel(0, i < 15 ? -120 : 120); }
await page.keyboard.up('Control');
await page.waitForTimeout(600);
const r = await page.evaluate(() => {
  const log = window.__rafLog; window.__rafStop = true;
  const deltas = log.slice(1).map((t, i) => t - log[i]).filter(d => d > 0 && d < 1000).sort((a, b) => a - b);
  const q = p => deltas.length ? +deltas[Math.floor(p * (deltas.length - 1))].toFixed(1) : null;
  const fs = window.__spikePerf.frames;
  return { zoomEnd: +(fs.at(-1)?.zoom ?? 0).toFixed(2), rafTicks: log.length, p50: q(0.5), p95: q(0.95), p99: q(0.99), max: +deltas[deltas.length - 1].toFixed(1),
    runeFrames: fs.length };
});
const result = { scene: Number(scene), mode, preZoom, ...r };
console.log(JSON.stringify(result));
if (outFile) writeFileSync(outFile, JSON.stringify(result));
await browser.close(); server.close();
process.exit(0);

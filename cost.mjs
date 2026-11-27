// True per-frame render cost: saturate input, and measure rAF jitter inside the page.
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
import { createServer } from 'node:http';
import { readFileSync, existsSync } from 'node:fs';
import { join, extname } from 'node:path';
const args = process.argv.slice(2);
const get = (n, d) => { const i = args.indexOf(`--${n}`); return i >= 0 && args[i + 1] !== undefined ? args[i + 1] : d; };
const scene = get('scene', '5000'); const mode = get('mode', 'shape'); const zoomOut = args.includes('--zoomout');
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
const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
await page.goto(`http://127.0.0.1:${port}/?scene=${scene}&mode=${mode}`, { waitUntil: 'domcontentloaded' });
await page.waitForSelector('canvas[data-rune-canvas]', { timeout: 45000 });
await page.waitForTimeout(1500);
// in-page rAF monitor: records every rAF tick so we see render-induced jitter
await page.evaluate(() => {
  window.__rafLog = [];
  window.__rafStop = false;
  const loop = (t) => { window.__rafLog.push(t); if (!window.__rafStop) requestAnimationFrame(loop); };
  requestAnimationFrame(loop);
});
if (zoomOut) {
  await page.mouse.move(800, 500);
  await page.keyboard.down('Control');
  for (let i = 0; i < 40; i++) { await page.mouse.wheel(0, 120); await page.waitForTimeout(30); }
  await page.keyboard.up('Control');
  await page.waitForTimeout(400);
}
const logLen = await page.evaluate(() => { window.__rafLog.length = 0; return 0; });
await page.mouse.move(400, 500);
await page.mouse.down();
for (let i = 0; i < 100; i++) { await page.mouse.move(400 + i * 10, 500 + i * 4); }
await page.mouse.up();
await page.waitForTimeout(400);
const stats = await page.evaluate(() => {
  const log = window.__rafLog;
  window.__rafStop = true;
  const deltas = log.slice(1).map((t, i) => t - log[i]).filter(d => d > 0 && d < 1000).sort((a, b) => a - b);
  const q = p => deltas.length ? Math.round(10 * deltas[Math.floor(p * (deltas.length - 1))]) / 10 : null;
  const over = deltas.filter(d => d > 20).length;
  const worst = deltas.filter(d => d > 50).length;
  const frames = window.__spikePerf.frames;
  return { rafTicks: log.length, rafP50: q(0.5), rafP95: q(0.95), framesOver20ms: over, framesOver50ms: worst,
    runeFrames: frames.length, lastZoom: frames.at(-1)?.zoom };
});
const result = { scene: Number(scene), mode, zoomOut, ...stats };
console.log(JSON.stringify(result));
await browser.close(); server.close();

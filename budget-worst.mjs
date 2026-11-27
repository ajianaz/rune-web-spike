import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
import { createServer } from 'node:http';
import { readFileSync, existsSync, writeFileSync } from 'node:fs';
import { join, extname } from 'node:path';
const args = process.argv.slice(2);
const get = (n, d) => { const i = args.indexOf(`--${n}`); return i >= 0 && args[i + 1] !== undefined ? args[i + 1] : d; };
const scene = get('scene', '20000'); const mode = get('mode', 'shape'); const rate = get('cpu', '10');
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
const session = await page.context().newCDPSession(page);
await session.send('Emulation.setCPUThrottlingRate', { rate: Number(rate) });
await page.goto(`http://127.0.0.1:${port}/?scene=${scene}&mode=${mode}`, { waitUntil: 'domcontentloaded' });
await page.waitForSelector('canvas[data-rune-canvas]', { timeout: 45000 * Number(rate) });
await page.waitForTimeout(2500 * Number(rate));
// zoom out: everything drawn
await page.mouse.move(720, 450);
await page.keyboard.down('Control');
for (let i = 0; i < 24; i++) { await page.mouse.wheel(0, 120); await page.waitForTimeout(60 * Number(rate)); }
await page.keyboard.up('Control');
await page.waitForTimeout(3000 * Number(rate));
await page.evaluate(() => { window.__rafLog = []; window.__rafStop = false;
  const loop = (t) => { window.__rafLog.push(t); if (!window.__rafStop) requestAnimationFrame(loop); };
  requestAnimationFrame(loop);
  window.__spikePerf.frames.length = 0; });
const z = await page.evaluate(() => window.__spikePerf.frames.at(-1)?.zoom ?? -1);
await page.mouse.move(400, 450);
await page.mouse.down();
for (let i = 0; i < 270; i++) { await page.mouse.move(400 + (i % 300), 450 + (i % 200)); }
await page.mouse.up();
await page.waitForTimeout(1200 * Number(rate));
const r = await page.evaluate(() => {
  const log = window.__rafLog; window.__rafStop = true;
  const deltas = log.slice(1).map((t, i) => t - log[i]).filter(d => d > 0 && d < 5000).sort((a, b) => a - b);
  const q = p => deltas.length ? +deltas[Math.floor(p * (deltas.length - 1))].toFixed(1) : null;
  return { zoomAtStart: +(window.__spikePerf.frames.at(0)?.zoom ?? 0).toFixed(2), ticks: log.length, p50: q(0.5), p90: q(0.9), p95: q(0.95), p99: q(0.99), max: +deltas[deltas.length - 1].toFixed(1) };
});
const result = { scene: Number(scene), mode, cpuThrottle: Number(rate), ...r };
console.log(JSON.stringify(result));
if (outFile) writeFileSync(outFile, JSON.stringify(result));
await browser.close(); server.close();
process.exit(0);

// pan-only at zoom 1: measures per-frame cost of drag without zoom-out grid explosion
import { createRequire } from 'node:module';
import { createServer } from 'node:http';
import { readFileSync, existsSync, writeFileSync } from 'node:fs';
import { join, extname } from 'node:path';
const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const args = process.argv.slice(2);
const get = (n, d) => { const i = args.indexOf(`--${n}`); return i >= 0 && args[i + 1] !== undefined ? args[i + 1] : d; };
const scene = get('scene', '2000'); const mode = get('mode', 'shape'); const outFile = get('out', '');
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
const browser = await chromium.launch({ args: ['--enable-unsafe-webgpu'] });
const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
await page.goto(`http://127.0.0.1:${port}/?scene=${scene}&mode=${mode}`, { waitUntil: 'domcontentloaded' });
await page.waitForSelector('canvas[data-rune-canvas]', { timeout: 45000 });
await page.waitForTimeout(1500);
await page.evaluate(() => { window.__spikePerf.frames.length = 0; });
await page.mouse.move(400, 500);
await page.mouse.down();
for (let i = 0; i < 120; i++) { await page.mouse.move(400 + i * 8, 500 + i * 3); /* no wait: pump input as fast as CDP delivers */ }
await page.mouse.up();
await page.waitForTimeout(300);
const frames = await page.evaluate(() => {
  const fs = window.__spikePerf.frames;
  const deltas = fs.slice(1).map((f, i) => f.t - fs[i].t).filter(d => d > 0 && d < 1000).sort((a, b) => a - b);
  const q = p => deltas.length ? Math.round(10 * deltas[Math.floor(p * (deltas.length - 1))]) / 10 : null;
  return { n: fs.length, p50: q(0.5), p95: q(0.95), zoom: fs.at(-1)?.zoom };
});
const result = { scene: Number(scene), mode, panZoom1: frames };
console.log(JSON.stringify(result));
if (outFile) writeFileSync(outFile, JSON.stringify(result));
await browser.close(); server.close();

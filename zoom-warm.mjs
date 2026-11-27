import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
import { createServer } from 'node:http';
import { readFileSync, existsSync } from 'node:fs';
import { join, extname } from 'node:path';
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
await page.goto(`http://127.0.0.1:${port}/?scene=100&mode=shape`, { waitUntil: 'domcontentloaded' });
await page.waitForSelector('canvas[data-rune-canvas]', { timeout: 45000 });
await page.waitForTimeout(1200);
// warm: wiggle pointer + a plain wheel first (keeps the render loop hot)
await page.mouse.move(720, 450);
for (let i = 0; i < 6; i++) { await page.mouse.move(720 + i * 5, 450); await page.waitForTimeout(30); }
await page.mouse.wheel(0, 120);
await page.waitForTimeout(300);
await page.mouse.move(720, 450);
await page.keyboard.down('Control');
for (let i = 0; i < 12; i++) { await page.mouse.wheel(0, 120); await page.waitForTimeout(60); }
await page.keyboard.up('Control');
await page.waitForTimeout(500);
const frames = await page.evaluate(() => {
  const fs = window.__spikePerf.frames;
  return fs.slice(1).map((f, i) => ({ d: +(fs[i + 1].t - fs[i].t).toFixed(1), z: +fs[i + 1].zoom.toFixed(3) }));
});
const big = frames.filter(f => f.d > 20);
console.log(JSON.stringify({ frames: frames.length, over20ms: big.length, worst: big.sort((a, b) => b.d - a.d).slice(0, 4) }));
await browser.close(); server.close();

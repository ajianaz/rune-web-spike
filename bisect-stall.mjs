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
await page.waitForTimeout(2000);
const gaps = async (label) => {
  const r = await page.evaluate(() => {
    const fs = window.__spikePerf.frames;
    const out = [];
    for (let i = 1; i < fs.length; i++) out.push(+(fs[i].t - fs[i - 1].t).toFixed(1));
    return out;
  });
  console.log(label, JSON.stringify(r));
};
await page.evaluate(() => { window.__spikePerf.frames.length = 0; });
// A: moves only
await page.mouse.move(600, 450);
for (let i = 0; i < 5; i++) { await page.mouse.move(600 + i * 20, 450); await page.waitForTimeout(80); }
await gaps('A after moves:');
// B: tap
await page.mouse.click(700, 450);
await page.waitForTimeout(100);
await gaps('B after tap:');
// C: first wheel
await page.mouse.wheel(0, 120);
await page.waitForTimeout(100);
await gaps('C right after wheel:');
await page.waitForTimeout(4000);
await gaps('D 4s later:');
await browser.close(); server.close();

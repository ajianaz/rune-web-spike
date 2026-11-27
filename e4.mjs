// E4-lite: text measure vs drawn rects. Usage: node e4.mjs --out e4.json
import { createRequire } from 'node:module';
import { createServer } from 'node:http';
import { readFileSync, existsSync, writeFileSync } from 'node:fs';
import { join, extname } from 'node:path';
const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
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
const url = `http://127.0.0.1:${port}/?scene=200&mode=els&rects=1`;
const browser = await chromium.launch({ args: ['--enable-unsafe-webgpu'] });
const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
await page.goto(url, { waitUntil: 'domcontentloaded' });
await page.waitForSelector('canvas[data-rune-canvas]', { timeout: 45000 });
// wait for the dumps
let measure = null, rects = null;
for (let i = 0; i < 20 && (!measure || !rects); i++) {
  await page.waitForTimeout(500);
  measure = await page.evaluate(() => window.__spikeTextMeasure ?? null);
  rects = await page.evaluate(() => window.__spikeTextRects ?? null);
}
const result = { measure: JSON.parse(measure ?? 'null'), rects: JSON.parse(rects ?? 'null') };
// join by index and compute deltas
if (result.measure && result.rects) {
  result.rows = result.measure.map((m, i) => {
    const r = result.rects.find(x => x.key === `t${i}`);
    if (!r) return { i, measuredW: m.w, measuredH: m.h, drawnW: null, dW: null, dH: null, text: null };
    return { i, measuredW: m.w, measuredH: m.h, drawnW: r.w, drawnH: r.h, dW: Math.round((m.w - r.w) * 100) / 100, dH: Math.round((m.h - r.h) * 100) / 100, text: r.text };
  });
  const ds = result.rows.filter(r => r.dW != null).map(r => Math.abs(r.dW));
  result.absDW = { min: Math.min(...ds), max: Math.max(...ds) };
  const dhs = result.rows.filter(r => r.dH != null).map(r => Math.abs(r.dH));
  result.absDH = { min: Math.min(...dhs), max: Math.max(...dhs) };
}
console.log(JSON.stringify(result, null, 2));
if (process.argv.includes('--out')) writeFileSync(process.argv[process.argv.indexOf('--out') + 1], JSON.stringify(result, null, 2));
await browser.close(); server.close();

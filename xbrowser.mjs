// Cross-browser smoke + pan frame cost: node xbrowser.mjs <chromium|firefox|webkit> [scene] [mode]
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const pw = require('playwright');
import { createServer } from 'node:http';
import { readFileSync, existsSync } from 'node:fs';
import { join, extname } from 'node:path';
const [engine = 'webkit', scene = '2000', mode = 'shape'] = process.argv.slice(2);
const root = new URL('./web/', import.meta.url).pathname;
const mimes = { '.html': 'text/html', '.js': 'text/javascript', '.wasm': 'application/wasm', '.ttf': 'font/ttf' };
const server = createServer((req, res) => {
  const p = req.url.split('?')[0]; const file = join(root, p === '/' ? 'index.html' : p.slice(1));
  if (!existsSync(file)) { res.writeHead(404); res.end(); return; }
  res.writeHead(200, { 'content-type': mimes[extname(file)] || 'application/octet-stream' }); res.end(readFileSync(file));
});
await new Promise(r => server.listen(0, '127.0.0.1', r));
const port = server.address().port;
const browser = await pw[engine].launch({ headless: false });
const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
const errs = []; page.on('pageerror', e => errs.push(String(e).slice(0, 200)));
page.on('console', m => { if (m.type() === 'error') errs.push(m.text().slice(0, 200)); });
await page.goto(`http://127.0.0.1:${port}/?scene=${scene}&mode=${mode}`, { waitUntil: 'domcontentloaded' });
let ok = true;
try { await page.waitForSelector('canvas[data-rune-canvas]', { timeout: 45000 }); } catch { ok = false; }
const info = await page.evaluate(() => ({ ua: navigator.userAgent, gpu: !!navigator.gpu, canvases: document.querySelectorAll('canvas').length }));
let res = null;
if (ok) {
  await page.waitForTimeout(1500);
  await page.evaluate(() => { window.__t = []; const l = (t) => { window.__t.push(t); if (!window.__s) requestAnimationFrame(l); }; requestAnimationFrame(l); });
  await page.mouse.move(640, 400);
  const start = Date.now(); let x = 640;
  while (Date.now() - start < 4000) { await page.mouse.wheel(40, 0); await page.waitForTimeout(8); }
  await page.evaluate(() => { window.__s = true; });
  res = await page.evaluate(() => { const t = window.__t; const d = []; for (let i = 1; i < t.length; i++) d.push(t[i] - t[i - 1]); d.sort((a, b) => a - b);
    const q = p => d[Math.floor(d.length * p)] ?? 0; return { n: d.length, p50: q(.5), p95: q(.95), max: d[d.length - 1] }; });
}
console.log(JSON.stringify({ engine, ok, info, res, errs: errs.slice(0, 5) }, null, 1));
await browser.close(); server.close();

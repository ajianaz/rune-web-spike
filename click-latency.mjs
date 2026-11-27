import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
import { createServer } from 'node:http';
import { readFileSync, existsSync, writeFileSync } from 'node:fs';
import { join, extname } from 'node:path';
const args = process.argv.slice(2);
const get = (n, d) => { const i = args.indexOf(`--${n}`); return i >= 0 && args[i + 1] !== undefined ? args[i + 1] : d; };
const scene = get('scene', '5000');
const clicks = Number(get('clicks', '20'));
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
const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
await page.goto(`http://127.0.0.1:${port}/?scene=${scene}&mode=doc&cpu=1`, { waitUntil: 'domcontentloaded' });
await page.waitForSelector('canvas[data-rune-canvas]', { timeout: 45000 });
await page.waitForTimeout(2000);
// continuous rAF log with timestamps; read before & after each click
await page.evaluate(() => { window.__rafLog = []; window.__rafStop = false;
  const loop = (t) => { window.__rafLog.push(t); if (!window.__rafStop) requestAnimationFrame(loop); };
  requestAnimationFrame(loop); });
const results = [];
for (let k = 0; k < clicks; k++) {
  const gx = 40 + (k % 20) * 116 + 45;
  const gy = 40 + Math.floor(k / 20) * 116 + 27 + 72;
  const before = await page.evaluate(() => ({ n: window.__rafLog.length, t: window.__rafLog[window.__rafLog.length - 1] ?? 0 }));
  await page.mouse.click(gx, gy);
  await page.waitForTimeout(120);
  const after = await page.evaluate(() => ({ n: window.__rafLog.length, t: window.__rafLog[window.__rafLog.length - 1] ?? 0 }));
  // frame presenting the click = first tick after `before.t`; the last tick now is >= that.
  // True per-click latency needs in-page marker; approximate: frames arrived since click (should be ~7 at 60Hz if 120ms wait)
  results.push({ beforeN: before.n, afterN: after.n, newFrames: after.n - before.n });
}
const newFrames = results.map(r => r.newFrames);
const summary = { scene: Number(scene), clicks, framesPerClick: newFrames,
  clicksDelayed: newFrames.filter(n => n === 0).length,
  note: 'frames within 120ms of click; 7-8 = vsync-clean immediate' };
console.log(JSON.stringify(summary));
if (outFile) writeFileSync(outFile, JSON.stringify(summary));
await browser.close(); server.close();
process.exit(0);

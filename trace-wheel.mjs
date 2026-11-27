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
await page.waitForTimeout(2500);
const session = await page.context().newCDPSession(page);
await session.send('Tracing.start', { categories: '-*,devtools.timeline,v8.execute' });
await page.mouse.move(720, 450);
await page.mouse.wheel(0, 120);
await page.waitForTimeout(2500);
const { traceEvents } = await session.send('Tracing.end').then(() => session.send('Tracing.end').catch(() => ({})));
await new Promise(r => setTimeout(r, 1000));
const data = await new Promise((resolve) => {
  session.on('Tracing.tracingComplete', async ({ handle }) => {
    // read via stream
    const chunks = [];
    session.on('Tracing.dataCollected', () => {});
    resolve(null);
  });
  // simpler: use Tracing.end + dataCollected events
  let buf = [];
  session.on('Tracing.dataCollected', (e) => buf.push(...(e.value ?? [])));
  session.on('Tracing.tracingComplete', () => resolve(buf));
});
const long = (data ?? []).filter(e => e.ph === 'X' && (e.dur ?? 0) > 100000 && e.cat?.includes('devtools.timeline'))
  .sort((a, b) => (b.dur ?? 0) - (a.dur ?? 0)).slice(0, 10)
  .map(e => ({ name: e.name, durMs: +((e.dur ?? 0) / 1000).toFixed(1), cat: e.cat }));
console.log(JSON.stringify(long, null, 1));
await browser.close(); server.close();
process.exit(0);

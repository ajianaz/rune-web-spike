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
const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
const [page1, page2] = await Promise.all([
  (async () => { await page.goto(`http://127.0.0.1:${port}/?scene=500&mode=shape`, { waitUntil: 'domcontentloaded' }); await page.waitForTimeout(4000); return page.evaluate(() => ({ cpu: !!document.querySelector('canvas[data-rune-cpu]'), canvases: [...document.querySelectorAll('canvas')].map(c => ({ attrs: [...c.attributes].map(a => a.name).join(',') })) })); })(),
]);
console.log(JSON.stringify(page1));
await browser.close(); server.close();

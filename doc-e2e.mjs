// meldframe-app on Rune: click-to-select, Action::MoveBy, Undo, all through the real app layer.
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
import { createServer } from 'node:http';
import { readFileSync, existsSync, writeFileSync } from 'node:fs';
import { join, extname } from 'node:path';
const args = process.argv.slice(2);
const get = (n, d) => { const i = args.indexOf(`--${n}`); return i >= 0 && args[i + 1] !== undefined ? args[i + 1] : d; };
const scene = get('scene', '2000');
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
const url = `http://127.0.0.1:${port}/?scene=${scene}&mode=doc&cpu=1`;
console.log('doc e2e', url);
const browser = await chromium.launch({ headless: false, args: ['--enable-unsafe-webgpu'] });
const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
const errors = [];
page.on('pageerror', e => errors.push(String(e).slice(0, 200)));
await page.goto(url, { waitUntil: 'domcontentloaded' });
await page.waitForSelector('canvas[data-rune-canvas]', { timeout: 45000 });
await page.waitForTimeout(2000);

const status = () => page.evaluate(() => {
  const rootEl = document.querySelector('[data-rune-a11y]');
  const ps = rootEl ? [...rootEl.querySelectorAll('p')] : [];
  const s = ps.map(p => p.textContent).join(' | ');
  const m = s.match(/(doc ready[^\n]*|selected[^|]*|empty[^|]*|moved[^|]*|undo[^|]*)/);
  return m ? m[0].trim() : s.slice(0, 120);
});
const result = { steps: {}, errors: [] };

// node-0 sits at world (40,40) at zoom 1 with pan 0 → screen (40,40). Click it.
await page.mouse.click(80, 140);
await page.waitForTimeout(400);
result.steps.afterClick = await status();

// Move+10 via Action::MoveBy
await page.getByText?.('Move+10');
const buttons = await page.evaluate(() => {
  const rootEl = document.querySelector('[data-rune-a11y]');
  const btns = {};
  for (const b of rootEl?.querySelectorAll('button') ?? []) {
    const name = b.getAttribute('aria-label') || b.textContent?.trim();
    const r = b.getBoundingClientRect();
    btns[name] = { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) };
  }
  return btns;
});
const moveBtn = buttons['Move+10'];
const undoBtn = buttons['Undo'];
if (moveBtn) {
  await page.mouse.click(moveBtn.x, moveBtn.y);
  await page.waitForTimeout(400);
  result.steps.afterMove = await status();
}
if (undoBtn) {
  await page.mouse.click(undoBtn.x, undoBtn.y);
  await page.waitForTimeout(400);
  result.steps.afterUndo = await status();
}
// click empty space deselects
await page.mouse.click(1500, 500);
await page.waitForTimeout(400);
result.steps.afterEmpty = await status();
result.errors = errors.slice(0, 5);
console.log(JSON.stringify(result, null, 2));
if (outFile) writeFileSync(outFile, JSON.stringify(result, null, 2));
await browser.close(); server.close();
process.exit(0);

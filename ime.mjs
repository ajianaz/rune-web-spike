// Session 3: IME composition + typing through Rune's hidden textarea bridge.
// Usage: node ime.mjs [--mode shape] [--out ime.json]
import { createRequire } from 'node:module';
import { createServer } from 'node:http';
import { readFileSync, existsSync, writeFileSync } from 'node:fs';
import { join, extname } from 'node:path';
const require = createRequire(import.meta.url);
const { chromium } = require('playwright');

const args = process.argv.slice(2);
const get = (n, d) => { const i = args.indexOf(`--${n}`); return i >= 0 && args[i + 1] !== undefined ? args[i + 1] : d; };
const mode = get('mode', 'shape');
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
const url = `http://127.0.0.1:${port}/?scene=500&mode=${mode}`;
console.log('ime test', url);

const browser = await chromium.launch({ args: ['--enable-unsafe-webgpu'] });
const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
const errors = [];
page.on('pageerror', e => errors.push(String(e).slice(0, 150)));
await page.goto(url, { waitUntil: 'domcontentloaded' });
await page.waitForSelector('canvas[data-rune-canvas]', { timeout: 45000 });
await page.waitForTimeout(1500);

const result = { mode, steps: {}, errors: [] };
const readStatus = () => page.evaluate(() => {
  const rootEl = document.querySelector('[data-rune-a11y]');
  const ps = rootEl ? [...rootEl.querySelectorAll('p')] : [];
  return ps.map(p => p.textContent?.trim()).filter(Boolean).join(' | ');
});

// 1. plain latin typing into the note field: click the composer area, type, commit
//    the composer sits above the status bar; find it through the mirror (textbox)
// Rune's hidden textarea exists from startup; clicking the composer focuses it, but for the
// transport test we click where the composer should be, then verify the textarea took focus.
await page.mouse.click(300, 945);
await page.waitForTimeout(400);
result.steps.afterClick = await page.evaluate(() => ({
  activeTag: document.activeElement?.tagName,
  activeLabel: document.activeElement?.getAttribute?.('aria-label'),
  textareas: [...document.querySelectorAll('textarea')].map(t => ({ label: t.getAttribute('aria-label'), focused: document.activeElement === t })),
}));
// if the click missed, focus the textarea directly (what the field would do)
await page.evaluate(() => {
  const ta = document.querySelector('textarea[aria-label="Text input"]');
  if (ta && document.activeElement !== ta) ta.focus();
});
await page.waitForTimeout(200);
result.steps.textareas = await page.evaluate(() => [...document.querySelectorAll('textarea')].map(t => ({ label: t.getAttribute('aria-label'), focused: document.activeElement === t })));

// typing — goes through Rune's hidden textarea once the field is focused
await page.keyboard.type('hello editor', { delay: 30 });
await page.waitForTimeout(300);
result.steps.latinTyped = true;
// commit via Enter (on_submit) or the Add button
await page.mouse.click(1572, 945); // Add button
await page.waitForTimeout(400);
result.steps.statusAfterLatin = await readStatus();

// 2. CJK IME composition: insertCompositionText path (what a real IME sends)
await page.mouse.click(300, 945);
await page.waitForTimeout(200);
await page.keyboard.insertText('こんにちは世界');
await page.waitForTimeout(300);
result.steps.cjkInserted = true;
await page.mouse.click(1572, 945);
await page.waitForTimeout(400);
result.steps.statusAfterCjk = await readStatus();

// 3. emoji (outside BMP) + Arabic RTL
await page.mouse.click(300, 945);
await page.waitForTimeout(200);
await page.keyboard.insertText('🎨 مرحبا');
await page.waitForTimeout(200);
await page.mouse.click(1572, 945);
await page.waitForTimeout(400);
result.steps.statusAfterEmojiRtl = await readStatus();

// 4. Escape cancels composition without commit? (Rune's TextEdit semantics)
await page.mouse.click(300, 945);
await page.waitForTimeout(200);
await page.keyboard.type('draft-not-committed', { delay: 15 });
await page.keyboard.press('Escape');
await page.waitForTimeout(300);
result.steps.statusAfterEscape = await readStatus();
// real IME composition events (what a CJK IME dispatches): compositionstart/update/end
await page.evaluate(() => {
  const ta = [...document.querySelectorAll('textarea')].find(x => x.getAttribute('aria-label') === 'Note');
  if (!ta) return;
  ta.focus();
  ta.dispatchEvent(new CompositionEvent('compositionstart', { data: '' }));
  ta.dispatchEvent(new CompositionEvent('compositionupdate', { data: 'ni' }));
  ta.dispatchEvent(new CompositionEvent('compositionupdate', { data: 'ni hao' }));
  ta.value = 'ni hao';
  ta.dispatchEvent(new CompositionEvent('compositionend', { data: 'ni hao' }));
  ta.dispatchEvent(new InputEvent('input', { data: 'ni hao', inputType: 'insertCompositionText', bubbles: true }));
});
await page.waitForTimeout(300);
await page.mouse.click(1572, 945);
await page.waitForTimeout(400);
result.steps.statusAfterCompositionEvents = await readStatus();

result.errors = errors.slice(0, 5);
console.log(JSON.stringify(result, null, 2));
if (outFile) writeFileSync(outFile, JSON.stringify(result, null, 2));
await browser.close(); server.close();

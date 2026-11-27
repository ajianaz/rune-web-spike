// E2/E3 probe: interaction frames (wheel zoom + drag pan), 404 URLs, ws echo, a11y dump.
// Usage: node probe.mjs [--scene N] [--ws 1] [--out results.json]
import { createRequire } from 'node:module';
import { createServer } from 'node:http';
import { readFileSync, existsSync, writeFileSync } from 'node:fs';
import { join, extname } from 'node:path';
import { WebSocketServer } from 'ws';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');

const args = process.argv.slice(2);
const get = (name, def) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && args[i + 1] !== undefined ? args[i + 1] : def;
};
const scene = get('scene', '2000');
const mode = get('mode', 'els');
const useWs = get('ws', '1') === '1';
const pollMode = get('poll', '') !== '';
const outFile = get('out', '');

const root = new URL('./web/', import.meta.url).pathname;
const mimes = { '.html': 'text/html', '.js': 'text/javascript', '.wasm': 'application/wasm', '.ttf': 'font/ttf' };
const missing = [];
const server = createServer((req, res) => {
  const p = req.url.split('?')[0];
  const f = p === '/' ? 'index.html' : p.slice(1);
  const file = join(root, f);
  if (p === '/poll-data') { res.writeHead(200, {'content-type':'application/json'}); res.end(JSON.stringify({tick: Date.now()})); return; }
  if (!existsSync(file)) { missing.push(p); res.writeHead(404); res.end('no'); return; }
  res.writeHead(200, { 'content-type': mimes[extname(file)] || 'application/octet-stream' });
  res.end(readFileSync(file));
});

// ws echo server on the same http server
const wss = new WebSocketServer({ noServer: true });
let wsConnections = 0;
wss.on('connection', (sock) => {
  wsConnections++;
  sock.on('message', (data) => {
    // echo with a marker so the app proves receipt came over the socket
    sock.send(`echo:${data}`);
  });
  // server push: the Rust socket must receive these without any page-side send
  ['push-1', 'push-2', 'push-3'].forEach((m, i) => setTimeout(() => sock.send(m), 300 + i * 200));
});
server.on('upgrade', (req, sock, head) => {
  if (req.url.startsWith('/echo')) wss.handleUpgrade(req, sock, head, s => wss.emit('connection', s, req));
});

await new Promise(r => server.listen(0, '127.0.0.1', r));
const port = server.address().port;
let q = `?scene=${scene}&mode=${mode}`;
if (useWs) q += `&ws=${encodeURIComponent(`ws://127.0.0.1:${port}/echo`)}`;
if (pollMode) q += `&poll=300`;
const url = `http://127.0.0.1:${port}/${q}`;
console.log('serving', url);

const browser = await chromium.launch({ args: ['--enable-unsafe-webgpu'] });
const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
const errors = [];
page.on('pageerror', e => errors.push('pageerror: ' + String(e).slice(0, 200)));
page.on('console', m => { if (m.type() === 'error') errors.push('console: ' + m.text().slice(0, 200)); });

await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 60000 });
const result = { url, missing404: [], wsConnections: 0, wsMsgs: -1, wsLast: null, zoom: null,
  idle: null, duringZoom: null, duringPan: null, elementsZoomed: null,
  roles: {}, errors: [] };

await page.waitForSelector('canvas[data-rune-canvas]', { timeout: 45000 });
await page.waitForTimeout(2500);

// collect ws state readouts from the app's own status text
const readState = () => page.evaluate(() => {
  const w = window.__spikePerf;
  const frames = w?.frames ?? [];
  const deltas = frames.slice(1).map((f, i) => f.t - frames[i].t).filter(d => d > 0 && d < 1000).sort((a, b) => a - b);
  const q = p => deltas.length ? Math.round(10 * deltas[Math.floor(p * (deltas.length - 1))]) / 10 : null;
  return { n: frames.length, last: frames[frames.length - 1] ?? null, p50: q(0.5), p95: q(0.95) };
});

result.idle = await readState();

// mark a boundary in the frame log, then wheel-zoom for ~2s and drag-pan for ~2s
await page.evaluate(() => { window.__spikePerf.frames.length = 0; });
await page.mouse.move(800, 500);
for (let i = 0; i < 24; i++) { await page.mouse.wheel(0, -120); await page.waitForTimeout(60); }
await page.mouse.move(700, 450);
await page.mouse.down();
for (let i = 0; i < 24; i++) { await page.mouse.move(700 + i * 18, 450 + i * 8); await page.waitForTimeout(50); }
await page.mouse.up();
await page.waitForTimeout(800);

const after = await readState();
result.duringZoom = { n: after.n, p50: after.p50, p95: after.p95 };
result.elementsZoomed = after.last?.elements ?? null;
result.zoom = after.last?.zoom ?? null;

// a11y dump (E6)
result.roles = await page.evaluate(() => {
  const rootEl = document.querySelector('[data-rune-a11y]');
  if (!rootEl) return { mirror: false };
  const roles = {};
  const named = [];
  for (const el of rootEl.querySelectorAll('[role]')) {
    const r = el.getAttribute('role');
    roles[r] = (roles[r] || 0) + 1;
    const name = el.getAttribute('aria-label') || el.textContent?.trim().slice(0, 24);
    if (name && named.length < 12) named.push(`${r}="${name}"`);
  }
  return { mirror: true, roles, named };
});

// ws results (E2): the app pushes every received message into state; status shows count
result.wsConnections = wsConnections;
result.wsMsgs = await page.evaluate(() => window.__spikePerf?.frames?.at(-1)?.msgs ?? -1);
result.missing404 = missing.slice(0, 8);
result.errors = errors.slice(0, 10);

console.log(JSON.stringify(result, null, 2));
if (outFile) writeFileSync(outFile, JSON.stringify(result, null, 2));
await browser.close();
server.close();
const ok = result.idle.n > 0 && result.wsConnections === ((useWs || pollMode) ? 1 : 0) && ((!useWs && !pollMode) || result.wsMsgs > 0);
process.exit(ok ? 0 : 1);

// Run the budget/worst probes on the PHONE over CDP (no Playwright connect needed:
// raw CDP WebSocket). Assumes adb forward tcp:9222 and the spike tab already open.
// Usage: node phone-probe.mjs [--scene N] [--mode shape|doc|els] [--seconds 20]
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { WebSocket } = require('ws');

const args = process.argv.slice(2);
const get = (n, d) => { const i = args.indexOf(`--${n}`); return i >= 0 && args[i + 1] !== undefined ? args[i + 1] : d; };
const scene = get('scene', '2000');
const mode = get('mode', 'shape');
const seconds = Number(get('seconds', '15'));

const tabs = await (await fetch('http://localhost:9222/json')).json();
const tab = tabs.find(t => t.url.includes('8123'));
if (!tab) { console.error('spike tab not open on phone'); process.exit(1); }

const ws = new WebSocket(tab.webSocketDebuggerUrl);
let id = 0;
const pending = new Map();
const send = (method, params = {}) => new Promise((resolve, reject) => {
  const mid = ++id;
  pending.set(mid, { resolve, reject });
  const msg = { id: mid, method, params: params && typeof params === 'object' ? params : {} };
  ws.send(JSON.stringify(msg));
  if (process.env.DBG) console.error('->', method);
});
ws.on('message', (data) => {
  const msg = JSON.parse(data);
  if (msg.id && pending.has(msg.id)) {
    const { resolve, reject } = pending.get(msg.id);
    pending.delete(msg.id);
    msg.error ? reject(new Error(JSON.stringify(msg.error))) : resolve(msg.result);
  }
});
await new Promise(r => ws.on('open', r));

const evalJs = async (expr) => {
  await new Promise(rr => setTimeout(rr, 150));
  for (let attempt = 0; attempt < 4; attempt++) {
    const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true });
    if (!r.exceptionDetails) return r.result?.value;
    const m = JSON.stringify(r.exceptionDetails);
    if (m.includes('position') && attempt < 3) { await new Promise(rr => setTimeout(rr, 500)); continue; }
    throw new Error('page eval: ' + m.slice(0, 200));
  }
};

// reload with the wanted params
const url = `http://localhost:8123/?scene=${scene}&mode=${mode}&cpu=1`;
await send('Page.enable');
await send('Page.navigate', { url });
await new Promise(r => setTimeout(r, 9000)); // load + fonts over usb reverse

const caps = await evalJs(`({ w: screen.width, h: screen.height, dpr: devicePixelRatio, ua: navigator.userAgent.slice(0, 90), webgl: (() => { const c = document.createElement('canvas'); const g = c.getContext('webgl2'); return !!g; })() })`);
console.log('device:', JSON.stringify(caps));

const canvas = await evalJs(`!!document.querySelector('canvas[data-rune-canvas]')`);
if (!canvas) { console.error('no rune canvas — page failed to start'); process.exit(1); }

// measure: pump real WheelEvents into the page (Android chrome dispatches them like touches would produce wheel? pointer = touch; wheel events from CDP Input.dispatchMouseEvent type mouseWheel works)
await send('Runtime.evaluate', `window.__rafLog = []; window.__rafStop = false;
  const loop = (t) => { window.__rafLog.push(t); if (!window.__rafStop) requestAnimationFrame(loop); };
  requestAnimationFrame(loop);
  window.__spikePerf.frames.length = 0;`);

const x = caps.w / 2, y = caps.h / 2;
// warm (first wheel hole)
await send('Input.dispatchMouseEvent', { type: 'mouseWheel', x, y, deltaX: 0, deltaY: 120 });
await new Promise(r => setTimeout(r, 3000));

await send('Runtime.evaluate', `window.__rafLog.length = 0; window.__spikePerf.frames.length = 0;`);
// pan via mouseWheel (plain), saturated
for (let i = 0; i < 60; i++) {
  await send('Input.dispatchMouseEvent', { type: 'mouseWheel', x, y, deltaX: (i % 2 ? -8 : 8), deltaY: 6 });
}
await new Promise(r => setTimeout(r, 1200));

const pan = await evalJs(`(() => {
  const log = window.__rafLog; window.__rafStop = true;
  const deltas = log.slice(1).map((t, i) => t - log[i]).filter(d => d > 0 && d < 2000).sort((a, b) => a - b);
  const q = p => deltas.length ? +deltas[Math.floor(p * (deltas.length - 1))].toFixed(1) : null;
  const fs = window.__spikePerf.frames;
  const fd = fs.slice(1).map((f, i) => fs[i + 1].t - fs[i].t).filter(d => d > 0 && d < 2000).sort((a, b) => a - b);
  const fq = p => fd.length ? +fd[Math.floor(p * (fd.length - 1))].toFixed(1) : null;
  return { rafTicks: log.length, rafP50: q(0.5), rafP95: q(0.95), rafMax: deltas[deltas.length - 1] ?? null,
    runeFrames: fs.length, frameP50: fq(0.5), frameP95: fq(0.95), frameMax: fd[fd.length - 1] ?? null,
    zoom: fs.at(-1)?.zoom ?? null };
})()`);
console.log(JSON.stringify({ side: 'phone', device: 'Xiaomi M2101K6G (Redmi Note 10 Pro)', android: '13', browser: 'Brave/Chrome 158', scene: Number(scene), mode, panAtZoom1: pan }, null, 1));
ws.close();
process.exit(0);

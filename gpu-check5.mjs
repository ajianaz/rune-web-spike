import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
try {
  const browser = await chromium.launch({ headless: false, channel: 'chrome', args: ['--enable-unsafe-webgpu'] });
  const page = await browser.newPage();
  await page.goto('about:blank');
  const info = await page.evaluate(async () => {
    if (!navigator.gpu) return { webgpu: false, ua: navigator.userAgent.slice(0, 80) };
    const adapter = await navigator.gpu.requestAdapter();
    if (!adapter) return { webgpu: true, adapter: null };
    const di = adapter.info || {};
    return { webgpu: true, vendor: di.vendor, arch: di.architecture, fallback: adapter.isFallbackAdapter };
  });
  console.log('chrome:', JSON.stringify(info));
  await browser.close();
} catch (e) { console.log('no system chrome:', String(e).slice(0, 100)); }

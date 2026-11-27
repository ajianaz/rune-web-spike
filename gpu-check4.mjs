import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const exe = '/Users/mis-puragroup/Library/Caches/ms-playwright/chromium-1187/chrome-mac/Chromium.app/Contents/MacOS/Chromium';
const browser = await chromium.launch({ headless: false, executablePath: exe, args: ['--enable-unsafe-webgpu', '--use-webgpu-adapter=default'] });
const page = await browser.newPage();
await page.goto('about:blank');
const info = await page.evaluate(async () => {
  if (!navigator.gpu) return { webgpu: false, ua: navigator.userAgent.slice(0, 80) };
  const adapter = await navigator.gpu.requestAdapter();
  if (!adapter) return { webgpu: true, adapter: null, ua: navigator.userAgent.slice(0, 80) };
  const di = adapter.info || {};
  return { webgpu: true, vendor: di.vendor, arch: di.architecture, fallback: adapter.isFallbackAdapter };
});
console.log(JSON.stringify(info));
await browser.close();

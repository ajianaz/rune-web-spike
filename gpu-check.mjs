import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
// headed (headless: false) so macOS gives a real Metal-backed WebGPU adapter
const browser = await chromium.launch({ headless: false, args: ['--enable-unsafe-webgpu'] });
const page = await browser.newPage();
await page.goto('about:blank');
const info = await page.evaluate(async () => {
  if (!navigator.gpu) return { webgpu: false };
  const adapter = await navigator.gpu.requestAdapter();
  if (!adapter) return { webgpu: false };
  const di = adapter.info || {};
  return { webgpu: true, vendor: di.vendor, architecture: di.architecture, device: di.device, description: di.description, isFallback: adapter.isFallbackAdapter };
});
console.log(JSON.stringify(info));
await browser.close();

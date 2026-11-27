import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
for (const flags of [
  ['--enable-unsafe-webgpu', '--enable-features=Vulkan'],
  ['--enable-unsafe-webgpu', '--use-webgpu-adapter=default'],
  ['--enable-features=Vulkan,DefaultANGLEVulkanVulkan'],
]) {
  const browser = await chromium.launch({ headless: false, args: [...flags, '--no-sandbox'] });
  const page = await browser.newPage();
  await page.goto('about:blank');
  const info = await page.evaluate(async () => {
    if (!navigator.gpu) return { webgpu: false };
    const adapter = await navigator.gpu.requestAdapter();
    if (!adapter) return { webgpu: true, adapter: null };
    const di = adapter.info || {};
    return { webgpu: true, vendor: di.vendor, arch: di.architecture, fallback: adapter.isFallbackAdapter };
  });
  console.log(flags.join(' '), '->', JSON.stringify(info));
  await browser.close();
}

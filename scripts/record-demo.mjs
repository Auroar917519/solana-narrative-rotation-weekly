// Demo video recorder for Solana Narrative Rotation (Playwright screencast).
// Produces video/raw.webm; captions/title are added afterwards with ffmpeg.
import { chromium } from 'playwright-core';
import { mkdir } from 'node:fs/promises';

const CHROME = process.env.CHROME_PATH || '/home/hatch/workspace/coingecko-long-tail/chrome-headless-shell/linux-158.0.8127.107/chrome-headless-shell-linux64/chrome-headless-shell';
const BASE = process.env.BASE_URL || 'http://localhost:4173';

await mkdir('video', { recursive: true });
const browser = await chromium.launch({ executablePath: CHROME, args: ['--no-sandbox'] });
const context = await browser.newContext({
  viewport: { width: 1280, height: 720 },
  recordVideo: { dir: 'video', size: { width: 1280, height: 720 } },
});
const page = await context.newPage();

// Route external API/RPC through Node fetch (VM headless Chrome cannot tunnel).
for (const pattern of ['**://api.mainnet-beta.solana.com/**', '**://solana-rpc.publicnode.com/**', '**://api.coingecko.com/**']) {
  await page.route(pattern, async route => {
    const req = route.request();
    try {
      const res = await fetch(req.url(), {
        method: req.method(),
        headers: { 'Content-Type': 'application/json', accept: 'application/json' },
        body: req.method() === 'POST' ? req.postData() : undefined,
      });
      await route.fulfill({ status: res.status, contentType: 'application/json', body: await res.text() });
    } catch (e) {
      await route.fulfill({ status: 502, contentType: 'text/plain', body: String(e) });
    }
  });
}

const wait = ms => page.waitForTimeout(ms);
await page.goto(BASE, { waitUntil: 'networkidle' });
await page.waitForSelector('#rotation-table tbody tr');
await wait(2500);

// Hover across the share chart
const chart = await page.locator('#share-chart svg').boundingBox();
for (let i = 0; i <= 10; i++) {
  await page.mouse.move(chart.x + chart.width * (0.15 + 0.07 * i), chart.y + chart.height * 0.45, { steps: 4 });
  await wait(260);
}
await wait(800);

// Toggle a basket chip (AI on)
await page.click('#chart-toggles .chip[data-key="ai"]');
await wait(1400);
await page.click('#chart-toggles .chip[data-key="ai"]');
await wait(900);

// Open RWA detail
await page.evaluate(() => document.querySelector('#rotation-table').scrollIntoView({ block: 'center' }));
await wait(700);
await page.click('#rotation-table tbody tr[data-key="rwa"]');
await page.waitForSelector('#basket-detail:not(.hidden)');
await wait(2600);

// Scroll to weekly brief and read
await page.evaluate(() => document.querySelector('.grid-2').scrollIntoView({ block: 'start' }));
await wait(2200);
await page.mouse.wheel(0, 420);
await wait(2200);

// Wallet lens: run example
await page.evaluate(() => document.querySelector('#wallet-form').scrollIntoView({ block: 'center' }));
await wait(600);
await page.click('#wallet-example');
await page.waitForSelector('#wallet-result .exposure-row', { timeout: 90000 });
await wait(2400);
await page.mouse.wheel(0, 380);
await wait(2400);

// Methodology
await page.evaluate(() => document.querySelector('#methodology').scrollIntoView({ block: 'center' }));
await wait(2200);

await context.close();
await browser.close();
console.log('recorded');

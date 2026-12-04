// Screenshot helper: uses system Chrome via playwright-core (no download).
import { chromium } from 'playwright-core';

const CHROME = '/home/hatch/workspace/coingecko-long-tail/chrome-headless-shell/linux-158.0.8127.107/chrome-headless-shell-linux64/chrome-headless-shell';
const BASE = process.env.BASE_URL || 'http://localhost:4173';

const browser = await chromium.launch({ executablePath: CHROME, args: ['--no-sandbox'] });

function parseProxy(raw) { /* retained for reference; route interception below is used instead */ }
const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1.5 });

// Headless Chrome in this VM cannot tunnel to external hosts, while Node can.
// Intercept external API/RPC calls and fulfill them via Node fetch so the
// screenshot exercises the real UI logic with real data. (Real browsers
// fetch these directly; CORS is open on both APIs.)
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
const errors = [];
page.on('pageerror', e => errors.push(String(e)));
page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });

await page.goto(BASE, { waitUntil: 'networkidle' });
await page.waitForSelector('#rotation-table tbody tr', { timeout: 15000 });
await page.waitForTimeout(600);
await page.screenshot({ path: 'screenshots/1-dashboard.png' });
console.log('shot 1: dashboard');

// Basket detail: click RWA row
await page.click('#rotation-table tbody tr[data-key="rwa"]');
await page.waitForSelector('#basket-detail:not(.hidden)', { timeout: 8000 });
await page.waitForTimeout(500);
await page.evaluate(() => document.querySelector('#basket-detail').scrollIntoView({ block: 'center' }));
await page.waitForTimeout(400);
await page.screenshot({ path: 'screenshots/2-basket-detail.png' });
console.log('shot 2: basket detail');

// Brief + wallet: run example wallet, wait for result
await page.click('#wallet-example');
await page.waitForSelector('#wallet-result .exposure-row, #wallet-result .err', { timeout: 90000 }).catch(() => {});
await page.waitForTimeout(800);
await page.evaluate(() => document.querySelector('.grid-2').scrollIntoView({ block: 'start' }));
await page.waitForTimeout(400);
await page.screenshot({ path: 'screenshots/3-brief-wallet.png' });
console.log('shot 3: brief + wallet');

const walletText = await page.textContent('#wallet-result');
console.log('wallet result preview:', walletText.slice(0, 300).replace(/\s+/g, ' '));
console.log('page errors:', errors.length ? errors : 'none');
await browser.close();

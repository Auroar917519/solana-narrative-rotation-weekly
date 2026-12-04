#!/usr/bin/env node
/**
 * Solana Narrative Rotation — snapshot fetcher.
 *
 * Builds data/snapshot.json (everything the static frontend needs) and a
 * weekly research report in reports/, from REAL CoinGecko API data.
 *
 * Key handling:
 *   - No key: public endpoints (rate-limited, paced below).
 *   - COINGECKO_API_KEY set: sent as x-cg-demo-api-key to api.coingecko.com,
 *     or as x-cg-pro-api-key to pro-api.coingecko.com when COINGECKO_PLAN=pro
 *     (the hackathon Analyst plan is a Pro-tier plan).
 *
 * Every raw response is cached under scripts/.cache/ so re-runs are cheap and
 * the snapshot records exactly which endpoint produced each figure.
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CACHE_DIR = path.join(ROOT, 'scripts', '.cache');
const DATA_DIR = path.join(ROOT, 'data');
const REPORTS_DIR = path.join(ROOT, 'reports');

const API_KEY = process.env.COINGECKO_API_KEY || loadDotEnv()?.COINGECKO_API_KEY || '';
const PLAN = (process.env.COINGECKO_PLAN || loadDotEnv()?.COINGECKO_PLAN || (API_KEY ? 'demo' : 'public')).toLowerCase();

/** Load ../.env or ./.env (never committed; see .gitignore) when env vars are absent. */
function loadDotEnv() {
  if (loadDotEnv._cache !== undefined) return loadDotEnv._cache;
  loadDotEnv._cache = null;
  for (const p of [path.join(ROOT, '.env'), path.join(ROOT, '..', '.env')]) {
    try {
      const txt = require_fs_read(p);
      if (txt) {
        loadDotEnv._cache = Object.fromEntries(
          txt.split('\n').filter(l => l.includes('=')).map(l => {
            const i = l.indexOf('='); return [l.slice(0, i).trim(), l.slice(i + 1).trim()];
          })
        );
        break;
      }
    } catch { /* no .env here */ }
  }
  return loadDotEnv._cache;
}
function require_fs_read(p) {
  try { return existsSync(p) ? readFileSync(p, 'utf8') : null; } catch { return null; }
}
const HOST = PLAN === 'pro' ? 'https://pro-api.coingecko.com/api/v3' : 'https://api.coingecko.com/api/v3';
// Pacing: public tier is tight (~5-15/min). Stay well under it.
const MIN_INTERVAL_MS = API_KEY ? 1200 : 6500;

let lastCallAt = 0;
const provenance = []; // {endpoint, url, fetched_at, status}

function cacheKey(url) {
  return url.replace(/^https?:\/\//, '').replace(/[^a-zA-Z0-9]+/g, '_').slice(0, 180) + '.json';
}

async function cg(pathname, { ttlMs = 6 * 3600e3 } = {}) {
  const url = HOST + pathname;
  const cacheFile = path.join(CACHE_DIR, cacheKey(url));
  if (existsSync(cacheFile)) {
    try {
      const cached = JSON.parse(await readFile(cacheFile, 'utf8'));
      if (Date.now() - cached.fetched_at_ms < ttlMs) {
        provenance.push({ endpoint: pathname, fetched_at: cached.fetched_at, from_cache: true });
        return cached.body;
      }
    } catch { /* fall through to refetch */ }
  }
  const wait = Math.max(0, lastCallAt + MIN_INTERVAL_MS - Date.now());
  if (wait) await new Promise(r => setTimeout(r, wait));
  lastCallAt = Date.now();
  const headers = { accept: 'application/json' };
  if (API_KEY) headers[PLAN === 'pro' ? 'x-cg-pro-api-key' : 'x-cg-demo-api-key'] = API_KEY;
  let res, body, attempt = 0;
  while (true) {
    attempt++;
    res = await fetch(url, { headers });
    body = await res.json().catch(() => null);
    if (res.status !== 429 || attempt >= 4) break;
    const backoff = 15000 * attempt;
    console.log(`  429 on ${pathname}; backing off ${backoff / 1000}s (attempt ${attempt})`);
    await new Promise(r => setTimeout(r, backoff));
    lastCallAt = Date.now();
  }
  if (!res.ok) throw new Error(`CoinGecko ${res.status} for ${pathname}: ${JSON.stringify(body).slice(0, 200)}`);
  const fetched_at = new Date().toISOString();
  await writeFile(cacheFile, JSON.stringify({ fetched_at, fetched_at_ms: Date.now(), url, body }));
  provenance.push({ endpoint: pathname, fetched_at, from_cache: false });
  return body;
}

// Narrative baskets: display name -> candidate CoinGecko category IDs (first existing wins).
const BASKET_DEFS = [
  { key: 'ai', name: 'AI', categories: ['artificial-intelligence'] },
  { key: 'depin', name: 'DePIN', categories: ['depin'] },
  { key: 'meme', name: 'Memecoins', categories: ['solana-meme-coins', 'meme-token'] },
  { key: 'rwa', name: 'RWA', categories: ['real-world-assets-rwa'] },
  { key: 'defi', name: 'DeFi', categories: ['decentralized-finance-defi'] },
  { key: 'dex', name: 'DEX', categories: ['decentralized-exchange'] },
  { key: 'lst', name: 'Liquid Staking', categories: ['liquid-staking'] },
  { key: 'gaming', name: 'Gaming', categories: ['gaming'] },
  { key: 'payments', name: 'Payments', categories: ['payment-solutions', 'payments'] },
  { key: 'oracle', name: 'Oracles', categories: ['oracle'] },
  { key: 'nft', name: 'NFT', categories: ['non-fungible-tokens-nft'] },
  { key: 'lending', name: 'Lending', categories: ['lending-borrowing'] },
];

const pct = (a, b) => (b ? ((a - b) / b) * 100 : null);
const sum = arr => arr.reduce((s, x) => s + (x || 0), 0);

async function main() {
  await mkdir(CACHE_DIR, { recursive: true });
  await mkdir(DATA_DIR, { recursive: true });
  await mkdir(REPORTS_DIR, { recursive: true });
  const startedAt = new Date().toISOString();
  console.log(`Plan: ${PLAN} host: ${HOST} key: ${API_KEY ? 'yes' : 'no'}`);

  // 1) Categories (verify basket category IDs exist)
  console.log('Fetching categories…');
  const categories = await cg('/coins/categories?order=market_cap_desc');
  const catIds = new Set(categories.map(c => c.id));

  // 2) Solana ecosystem universe (top 500 by market cap)
  console.log('Fetching solana-ecosystem markets…');
  const ecoPages = [];
  for (const page of [1, 2]) {
    const rows = await cg(`/coins/markets?vs_currency=usd&category=solana-ecosystem&order=market_cap_desc&per_page=250&page=${page}&price_change_percentage=24h,7d,30d`);
    ecoPages.push(...rows);
    if (rows.length < 250) break;
  }
  const eco = new Map(ecoPages.filter(c => c.market_cap > 0).map(c => [c.id, c]));
  console.log(`  ecosystem universe: ${eco.size} coins with market cap`);

  // 2b) Stablecoin exclusion set: stablecoins (USDT/USDC ≈ $250B combined in
  // this universe) are cash, not a narrative; leaving them in would swamp
  // every rotation share. They stay in the mint map for wallet cash display.
  console.log('Fetching stablecoin exclusion set…');
  const stableRows = await cg('/coins/markets?vs_currency=usd&category=stablecoins&order=market_cap_desc&per_page=250&page=1');
  const stableIds = new Set(stableRows.map(c => c.id));
  console.log(`  stablecoins excluded from indices: ${stableIds.size}`);

  // 3) Basket constituents = category ∩ ecosystem (stablecoins excluded)
  const baskets = [];
  for (const def of BASKET_DEFS) {
    const catId = def.categories.find(id => catIds.has(id));
    if (!catId) { console.log(`  basket ${def.key}: no matching category, skipped`); continue; }
    const rows = await cg(`/coins/markets?vs_currency=usd&category=${catId}&order=market_cap_desc&per_page=250&page=1&price_change_percentage=24h,7d,30d`);
    const members = rows.filter(c => eco.has(c.id) && c.market_cap > 0 && !stableIds.has(c.id));
    console.log(`  basket ${def.key} (${catId}): ${members.length} Solana constituents`);
    if (members.length >= 3) baskets.push({ ...def, category_id: catId, members });
  }

  // 4) Solana mint map (for wallet lookup): /coins/list?include_platform=true
  console.log('Fetching coin list for mint map…');
  const coinList = await cg('/coins/list?include_platform=true', { ttlMs: 24 * 3600e3 });
  const mintMap = {};
  for (const c of coinList) {
    const mint = c.platforms?.solana;
    if (mint && eco.has(c.id)) mintMap[mint] = c.id;
  }
  console.log(`  mint map: ${Object.keys(mintMap).length} Solana mints for ecosystem coins`);

  // 5) Market-cap history (90d daily) for index constituents
  const chartIds = new Set(['solana']);
  const ecoSorted = [...eco.values()].sort((a, b) => b.market_cap - a.market_cap);
  ecoSorted.filter(c => !stableIds.has(c.id)).slice(0, 40).forEach(c => chartIds.add(c.id));
  for (const b of baskets) b.members.slice(0, 8).forEach(c => chartIds.add(c.id));
  console.log(`Fetching 90d market charts for ${chartIds.size} coins…`);
  const charts = {};
  let i = 0;
  for (const id of chartIds) {
    i++;
    try {
      const mc = await cg(`/coins/${id}/market_chart?vs_currency=usd&days=90`);
      charts[id] = mc.market_caps; // [[ts, mcap], ...] daily
      if (i % 10 === 0) console.log(`  ${i}/${chartIds.size}`);
    } catch (e) {
      console.log(`  chart failed for ${id}: ${e.message}`);
    }
  }

  // 6) Build daily index series (last 35 days), shares, rotation signals
  const DAY = 86400e3;
  const today = Math.floor(Date.now() / DAY) * DAY;
  const days = Array.from({ length: 35 }, (_, k) => today - (34 - k) * DAY);
  const mcapOn = (id, dayTs) => {
    const s = charts[id]; if (!s?.length) return null;
    let best = null;
    for (const [ts, v] of s) { if (ts <= dayTs + DAY - 1) best = v; else break; }
    return best;
  };
  const indexSeries = ids => days.map(d => {
    let total = 0, n = 0;
    for (const id of ids) { const v = mcapOn(id, d); if (v != null) { total += v; n++; } }
    return n ? total : null;
  });

  // Ecosystem index EXCLUDES SOL: narrative rotation is about where capital
  // moves among alts, and SOL alone is ~85% of the tracked universe, which
  // would drown every basket share. SOL is kept as the benchmark instead.
  const ecoIndexIds = ecoSorted.filter(c => c.id !== 'solana' && !stableIds.has(c.id)).slice(0, 40).map(c => c.id).filter(id => charts[id]);
  const ecoSeries = indexSeries(ecoIndexIds);
  const exSolTotal = sum(ecoSorted.filter(c => c.id !== 'solana' && !stableIds.has(c.id)).map(c => c.market_cap));
  const ecoCoverage = sum(ecoIndexIds.map(id => eco.get(id).market_cap)) / exSolTotal;
  const solSeries = indexSeries(['solana']);
  const solRet7 = pct(solSeries[solSeries.length - 1], solSeries[solSeries.length - 8]);
  const solRet30 = pct(solSeries[solSeries.length - 1], solSeries[solSeries.length - 31]);

  const basketOut = baskets.map(b => {
    const tracked = b.members.slice(0, 8).filter(c => charts[c.id]);
    const series = indexSeries(tracked.map(c => c.id));
    const basketMcap = sum(b.members.map(c => c.market_cap));
    const trackedMcap = sum(tracked.map(c => c.market_cap));
    const shares = series.map((v, k) => (v != null && ecoSeries[k] ? (v / ecoSeries[k]) * 100 : null));
    const last = shares.length - 1;
    const shareNow = shares[last], share7 = shares[last - 7], share30 = shares[last - 30];
    const breadth7 = b.members.filter(c => (c.price_change_percentage_7d_in_currency ?? 0) > 0).length / b.members.length;
    const movers = [...b.members]
      .sort((a, b2) => (b2.price_change_percentage_7d_in_currency ?? -1e9) - (a.price_change_percentage_7d_in_currency ?? -1e9))
      .slice(0, 5)
      .map(c => ({ id: c.id, symbol: c.symbol.toUpperCase(), name: c.name, price: c.current_price, mcap: c.market_cap, chg7d: c.price_change_percentage_7d_in_currency, chg30d: c.price_change_percentage_30d_in_currency }));
    return {
      key: b.key, name: b.name, category_id: b.category_id,
      constituents: b.members.length,
      tracked_constituents: tracked.length,
      tracked_coverage_pct: basketMcap ? (trackedMcap / basketMcap) * 100 : null,
      market_cap_tracked: trackedMcap,
      market_cap_members_global: basketMcap,
      volume_24h: sum(b.members.map(c => c.total_volume)),
      share_now_pct: shareNow,
      share_change_7d_pp: shareNow != null && share7 != null ? shareNow - share7 : null,
      share_change_30d_pp: shareNow != null && share30 != null ? shareNow - share30 : null,
      index_change_7d_pct: pct(series[last], series[last - 7]),
      index_change_30d_pct: pct(series[last], series[last - 30]),
      rs_vs_sol_7d_pct: pct(series[last], series[last - 7]) != null && solRet7 != null ? pct(series[last], series[last - 7]) - solRet7 : null,
      rs_vs_sol_30d_pct: pct(series[last], series[last - 30]) != null && solRet30 != null ? pct(series[last], series[last - 30]) - solRet30 : null,
      breadth_7d_pct: breadth7 * 100,
      series: days.map((d, k) => ({ t: d, mcap: series[k], share_pct: shares[k] })),
      movers,
      top_constituents: b.members.slice(0, 10).map(c => ({ id: c.id, symbol: c.symbol.toUpperCase(), name: c.name, mcap: c.market_cap, chg7d: c.price_change_percentage_7d_in_currency })),
    };
  }).sort((a, b) => (b.share_change_7d_pp ?? -1e9) - (a.share_change_7d_pp ?? -1e9));

  const ecoNow = ecoSeries[ecoSeries.length - 1];
  const sol = eco.get('solana');
  const topMovers = ecoSorted
    .filter(c => c.market_cap > 5e7 && !stableIds.has(c.id))
    .sort((a, b) => (b.price_change_percentage_7d_in_currency ?? -1e9) - (a.price_change_percentage_7d_in_currency ?? -1e9))
    .slice(0, 8)
    .map(c => ({ id: c.id, symbol: c.symbol.toUpperCase(), name: c.name, price: c.current_price, mcap: c.market_cap, chg7d: c.price_change_percentage_7d_in_currency, chg30d: c.price_change_percentage_30d_in_currency }));

  const snapshot = {
    generated_at: new Date().toISOString(),
    started_at: startedAt,
    plan: PLAN,
    host: HOST,
    provenance,
    ecosystem: {
      coin_count: eco.size,
      total_market_cap_tracked: sum(ecoSorted.map(c => c.market_cap)),
      ex_sol_market_cap_tracked: exSolTotal,
      index_constituents: ecoIndexIds.length,
      index_coverage_pct: ecoCoverage * 100,
      index_change_7d_pct: pct(ecoNow, ecoSeries[ecoSeries.length - 8]),
      index_change_30d_pct: pct(ecoNow, ecoSeries[ecoSeries.length - 31]),
      series: days.map((d, k) => ({ t: d, mcap: ecoSeries[k] })),
      sol_series: days.map((d, k) => ({ t: d, mcap: solSeries[k] })),
      sol: sol ? { price: sol.current_price, mcap: sol.market_cap, chg24h: sol.price_change_percentage_24h_in_currency, chg7d: sol.price_change_percentage_7d_in_currency, chg30d: sol.price_change_percentage_30d_in_currency } : null,
      top_movers_7d: topMovers,
    },
    baskets: basketOut,
    coin_baskets: Object.fromEntries(
      [...eco.keys()].map(id => [id, baskets.filter(b => b.members.some(m => m.id === id)).map(b => b.key)])
    ),
    mint_map: mintMap,
    coins: Object.fromEntries(ecoSorted.slice(0, 150).map(c => [c.id, {
      symbol: c.symbol.toUpperCase(), name: c.name, price: c.current_price, mcap: c.market_cap,
      chg24h: c.price_change_percentage_24h_in_currency, chg7d: c.price_change_percentage_7d_in_currency, chg30d: c.price_change_percentage_30d_in_currency,
      image: c.image, is_stable: stableIds.has(c.id),
    }])),
    methodology: {
      universe: 'CoinGecko category "solana-ecosystem", top 500 by market cap; coins with zero/null market cap excluded. CoinGecko market caps are global per coin — a coin listed in the Solana ecosystem category may also trade on other chains, so figures track narrative exposure of Solana-ecosystem-listed coins, not Solana-only liquidity.',
      baskets: 'Each narrative basket = CoinGecko category ∩ Solana ecosystem. Basket index tracks the top 8 constituents by market cap; coverage % is reported per basket. Baskets may overlap (a coin can sit in several CoinGecko categories).',
      share: 'Basket share = basket index market cap ÷ ex-SOL, ex-stablecoin ecosystem index market cap (top 40 ecosystem coins excluding SOL and stablecoins). SOL is excluded from the denominator because it alone is ~85% of the tracked non-stable universe and would drown narrative rotation; stablecoins are excluded because they are cash, not a narrative. SOL is reported separately as the benchmark, and each basket also reports relative strength vs SOL.',
      history: 'Daily market-cap history from /coins/{id}/market_chart?days=90 (daily granularity).',
    },
  };

  await writeFile(path.join(DATA_DIR, 'snapshot.json'), JSON.stringify(snapshot, null, 1));
  console.log(`Wrote data/snapshot.json (${basketOut.length} baskets)`);

  // 7) Weekly report (markdown, every figure sourced)
  const report = buildReport(snapshot);
  const dateStr = new Date().toISOString().slice(0, 10);
  await writeFile(path.join(REPORTS_DIR, `${dateStr}-weekly.md`), report);
  // refresh archive index
  const { readdir } = await import('node:fs/promises');
  const files = (await readdir(REPORTS_DIR)).filter(f => f.endsWith('-weekly.md')).sort().reverse();
  await writeFile(path.join(REPORTS_DIR, 'index.json'), JSON.stringify(files.map(f => ({ file: f, date: f.slice(0, 10) })), null, 1));
  console.log(`Wrote reports/${dateStr}-weekly.md`);
}

function fmtUsd(v) {
  if (v == null) return 'n/a';
  if (Math.abs(v) >= 1e12) return `$${(v / 1e12).toFixed(2)}T`;
  if (Math.abs(v) >= 1e9) return `$${(v / 1e9).toFixed(2)}B`;
  if (Math.abs(v) >= 1e6) return `$${(v / 1e6).toFixed(1)}M`;
  return `$${v.toFixed(0)}`;
}
const fmtPct = (v, d = 1) => (v == null ? 'n/a' : `${v >= 0 ? '+' : ''}${v.toFixed(d)}%`);
const fmtPp = v => (v == null ? 'n/a' : `${v >= 0 ? '+' : ''}${v.toFixed(2)}pp`);

function buildReport(s) {
  const date = s.generated_at.slice(0, 10);
  const gainer = s.baskets[0];
  const loser = s.baskets[s.baskets.length - 1];
  const lines = [];
  lines.push(`# Solana Narrative Rotation — Weekly Brief (${date})`);
  lines.push('');
  lines.push(`*Generated ${s.generated_at} from CoinGecko API data. Every figure below is computed from the endpoints listed in Sources; basket shares are index shares (see Methodology).*`);
  lines.push('');
  lines.push('## Headline');
  lines.push('');
  lines.push(`Capital rotated **into ${gainer.name}** this week: its share of the ex-SOL, ex-stablecoin Solana ecosystem index rose ${fmtPp(gainer.share_change_7d_pp)} to ${gainer.share_now_pct?.toFixed(2)}%, outperforming SOL by ${fmtPct(gainer.rs_vs_sol_7d_pct)} over 7 days, with ${gainer.breadth_7d_pct.toFixed(0)}% of its ${gainer.constituents} constituents up. **${loser.name}** gave back the most share (${fmtPp(loser.share_change_7d_pp)}). The ex-SOL ecosystem index moved ${fmtPct(s.ecosystem.index_change_7d_pct)} over 7 days (${fmtPct(s.ecosystem.index_change_30d_pct)} over 30 days); SOL trades at $${s.ecosystem.sol?.price?.toFixed(2)} (${fmtPct(s.ecosystem.sol?.chg7d)} 7d).`);
  lines.push('');
  lines.push('## Rotation table (share of ex-SOL ecosystem index)');
  lines.push('');
  lines.push('| Narrative | Share now | Δ share 7d | Δ share 30d | Index 7d | RS vs SOL 7d | Breadth 7d | Tracked mcap |');
  lines.push('|---|---:|---:|---:|---:|---:|---:|---:|');
  for (const b of s.baskets) {
    lines.push(`| ${b.name} | ${b.share_now_pct?.toFixed(2)}% | ${fmtPp(b.share_change_7d_pp)} | ${fmtPp(b.share_change_30d_pp)} | ${fmtPct(b.index_change_7d_pct)} | ${fmtPct(b.rs_vs_sol_7d_pct)} | ${b.breadth_7d_pct.toFixed(0)}% | ${fmtUsd(b.market_cap_tracked)} |`);
  }
  lines.push('');
  lines.push('## What moved inside the leaders');
  lines.push('');
  for (const b of s.baskets.slice(0, 3)) {
    const m = b.movers[0];
    lines.push(`- **${b.name}** (${fmtPp(b.share_change_7d_pp)} share): led by ${m.name} (${m.symbol}) at ${fmtPct(m.chg7d)} 7d on ${fmtUsd(m.mcap)} market cap. Tracked index covers ${b.tracked_coverage_pct?.toFixed(0)}% of basket market cap (${b.tracked_constituents} of ${b.constituents} constituents).`);
  }
  lines.push('');
  lines.push('## Ecosystem top movers (7d, mcap > $50M)');
  lines.push('');
  for (const c of s.ecosystem.top_movers_7d) {
    lines.push(`- ${c.name} (${c.symbol}): ${fmtPct(c.chg7d)} 7d, ${fmtPct(c.chg30d)} 30d, mcap ${fmtUsd(c.mcap)}`);
  }
  lines.push('');
  lines.push('## Watch next week');
  lines.push('');
  const momentum = s.baskets.filter(b => (b.rs_vs_sol_7d_pct ?? 0) > 0 && (b.rs_vs_sol_30d_pct ?? 0) > 0 && b.breadth_7d_pct >= 40).map(b => b.name);
  const fading = s.baskets.filter(b => (b.share_change_7d_pp ?? 0) > 0 && (b.share_change_30d_pp ?? 0) < 0).map(b => b.name);
  lines.push(`- **Confirmed momentum** (outperforming SOL on 7d and 30d with breadth ≥40%): ${momentum.join(', ') || 'none this week — rotation is defensive or absent'}.`);
  lines.push(`- **Counter-trend bounces** (7d up, 30d still down — treat as unconfirmed): ${fading.join(', ') || 'none'}.`);
  lines.push(`- Breadth check: a rotation led by one coin is fragile; prefer baskets where breadth 7d is above 50%.`);
  lines.push('');
  lines.push('## Methodology');
  lines.push('');
  lines.push(`- Universe: ${s.methodology.universe}`);
  lines.push(`- Baskets: ${s.methodology.baskets}`);
  lines.push(`- Share: ${s.methodology.share}`);
  lines.push(`- History: ${s.methodology.history}`);
  lines.push('');
  lines.push('## Sources');
  lines.push('');
  const seen = new Set();
  for (const p of s.provenance) {
    const base = p.endpoint.split('?')[0].replace(/\/coins\/[^/]+\/market_chart/, '/coins/{id}/market_chart');
    if (seen.has(base)) continue; seen.add(base);
    lines.push(`- \`${s.host}${p.endpoint.split('?')[0]}\` — fetched ${p.fetched_at}`);
  }
  lines.push('');
  lines.push('*Data powered by CoinGecko — https://www.coingecko.com/en/api. This brief is generated from public market data and is not financial advice.*');
  return lines.join('\n');
}

main().catch(e => { console.error(e); process.exit(1); });

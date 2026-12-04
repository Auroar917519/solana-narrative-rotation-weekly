/* Solana Narrative Rotation — frontend.
 * Static-first: renders data/snapshot.json (real CoinGecko data, provenance
 * recorded). "Refresh live" re-fetches current market data directly from the
 * CoinGecko public API in the browser and recomputes today's figures;
 * history stays from the snapshot and is labeled as such.
 */
'use strict';

const CG = 'https://api.coingecko.com/api/v3';
const RPCS = [
  'https://api.mainnet-beta.solana.com',
  'https://solana-rpc.publicnode.com',
];
const TOKEN_PROGRAMS = [
  'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA',
  'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb', // Token-2022
];
const PALETTE = ['#14f195', '#9945ff', '#19b5fe', '#f5a623', '#e5534b', '#2fbf71', '#d29922', '#7ee0d2', '#ff7ab6', '#a5b4fc', '#facc15', '#94a3b8'];

let S = null;            // snapshot
let live = null;         // live-refreshed current figures (optional)
let selectedBasket = null;
let sortKey = 'share_change_7d_pp', sortDir = -1;
const visibleBaskets = new Set();

const $ = sel => document.querySelector(sel);
const fmtUsd = v => {
  if (v == null || !isFinite(v)) return 'n/a';
  const a = Math.abs(v);
  if (a >= 1e12) return `$${(v / 1e12).toFixed(2)}T`;
  if (a >= 1e9) return `$${(v / 1e9).toFixed(2)}B`;
  if (a >= 1e6) return `$${(v / 1e6).toFixed(1)}M`;
  if (a >= 1e3) return `$${(v / 1e3).toFixed(1)}K`;
  return `$${v.toFixed(2)}`;
};
const fmtPct = (v, d = 1) => (v == null || !isFinite(v) ? 'n/a' : `${v >= 0 ? '+' : ''}${v.toFixed(d)}%`);
const fmtPp = v => (v == null || !isFinite(v) ? 'n/a' : `${v >= 0 ? '+' : ''}${v.toFixed(2)}pp`);
const cls = v => (v == null ? 'flat' : v > 0.005 ? 'pos' : v < -0.005 ? 'neg' : 'flat');
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmtDate = ts => new Date(ts).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });

function basketColor(key) {
  const i = S.baskets.findIndex(b => b.key === key);
  return PALETTE[i % PALETTE.length];
}
function basketName(key) { return S.baskets.find(b => b.key === key)?.name || key; }

/* ---------- data loading ---------- */
async function loadSnapshot() {
  const res = await fetch('data/snapshot.json');
  if (!res.ok) throw new Error('snapshot.json not found — run: node scripts/fetch-snapshot.mjs');
  S = await res.json();
  S.baskets.slice(0, 6).forEach(b => visibleBaskets.add(b.key));
  $('#snapshot-badge').textContent = `snapshot ${S.generated_at.slice(0, 16).replace('T', ' ')} UTC`;
  renderAll();
  loadReports();
}

function currentBaskets() {
  // Merge live "now" figures over snapshot baskets when available.
  if (!live) return S.baskets;
  return S.baskets.map(b => ({ ...b, ...(live.baskets[b.key] || {}) }));
}

function renderAll() {
  renderKpis();
  renderChartToggles();
  renderShareChart();
  renderTable();
  if (selectedBasket) renderDetail(selectedBasket);
  renderMethodology();
}

/* ---------- KPIs ---------- */
function renderKpis() {
  const e = S.ecosystem;
  const sol = live?.sol || e.sol;
  const idx7 = live?.index_change_7d_pct ?? e.index_change_7d_pct;
  const top = currentBaskets()[0];
  const cards = [
    { label: 'SOL price', value: `$${sol.price.toFixed(2)}`, sub: `<span class="${cls(sol.chg7d)}">${fmtPct(sol.chg7d)} 7d</span> · <span class="${cls(sol.chg30d)}">${fmtPct(sol.chg30d)} 30d</span>` },
    { label: 'Ex-SOL ecosystem index', value: fmtPct(idx7), sub: `7d · ${fmtPct(e.index_change_30d_pct)} 30d · ${e.index_constituents} coins, ${e.index_coverage_pct.toFixed(0)}% coverage` },
    { label: 'Strongest rotation (7d)', value: top.name, sub: `<span class="${cls(top.share_change_7d_pp)}">${fmtPp(top.share_change_7d_pp)} share</span> · RS vs SOL <span class="${cls(top.rs_vs_sol_7d_pct)}">${fmtPct(top.rs_vs_sol_7d_pct)}</span>` },
    { label: 'Universe tracked', value: `${e.coin_count} coins`, sub: `${fmtUsd(e.total_market_cap_tracked)} tracked market cap (incl. stablecoins) · ${S.baskets.length} narratives` },
  ];
  $('#kpis').innerHTML = cards.map(c => `
    <div class="kpi"><div class="label">${c.label}</div><div class="value">${c.value}</div><div class="sub">${c.sub}</div></div>`).join('');
}

/* ---------- SVG line chart ---------- */
function lineChart({ series, yLabel, yFmt, height = 320, endLabels = true }) {
  const W = 1120, H = height, padL = 58, padR = endLabels ? 128 : 16, padT = 14, padB = 30;
  const all = series.flatMap(s => s.points.filter(p => p.y != null));
  if (!all.length) return '<p class="note">No data.</p>';
  const xs = all.map(p => p.x), ys = all.map(p => p.y);
  const x0 = Math.min(...xs), x1 = Math.max(...xs);
  let y0 = Math.min(...ys), y1 = Math.max(...ys);
  const pad = (y1 - y0) * 0.12 || 1; y0 -= pad; y1 += pad;
  if (yLabel === 'share') y0 = Math.max(0, y0); // shares cannot be negative
  const X = x => padL + ((x - x0) / (x1 - x0)) * (W - padL - padR);
  const Y = y => padT + (1 - (y - y0) / (y1 - y0)) * (H - padT - padB);
  const ticks = 5;
  let g = '';
  for (let i = 0; i <= ticks; i++) {
    const yv = y0 + (y1 - y0) * i / ticks, y = Y(yv);
    g += `<line x1="${padL}" y1="${y}" x2="${W - padR}" y2="${y}" stroke="#1f2c3d" stroke-width="1"/>` +
         `<text x="${padL - 8}" y="${y + 4}" fill="#8b9bb0" font-size="11" text-anchor="end" font-family="var(--mono)">${yFmt(yv)}</text>`;
  }
  const xTicks = 6;
  for (let i = 0; i <= xTicks; i++) {
    const xv = x0 + (x1 - x0) * i / xTicks;
    g += `<text x="${X(xv)}" y="${H - 8}" fill="#8b9bb0" font-size="11" text-anchor="middle" font-family="var(--mono)">${fmtDate(xv)}</text>`;
  }
  let paths = '', labels = '';
  for (const s of series) {
    const pts = s.points.filter(p => p.y != null);
    if (!pts.length) continue;
    const d = pts.map((p, i) => `${i ? 'L' : 'M'}${X(p.x).toFixed(1)},${Y(p.y).toFixed(1)}`).join(' ');
    paths += `<path d="${d}" fill="none" stroke="${s.color}" stroke-width="2.2" stroke-linejoin="round"/>`;
    const last = pts[pts.length - 1];
    paths += `<circle cx="${X(last.x)}" cy="${Y(last.y)}" r="3.2" fill="${s.color}"/>`;
    if (endLabels) labels += `<text x="${X(last.x) + 8}" y="${Y(last.y) + 4}" fill="${s.color}" font-size="12" font-weight="600">${esc(s.name)} ${yFmt(last.y)}</text>`;
  }
  const hoverData = series.map(s => ({ name: s.name, color: s.color, points: s.points.filter(p => p.y != null).map(p => ({ x: p.x, y: p.y, px: X(p.x), py: Y(p.y) })) }));
  return `<svg viewBox="0 0 ${W} ${H}" data-hover='${esc(JSON.stringify({ hoverData, x0, x1, padL, padR, W, yFmt: yLabel }))}' role="img" aria-label="${esc(yLabel)} chart">${g}${paths}${labels}<line class="crosshair" y1="${padT}" y2="${H - padB}" stroke="#3a4d66" stroke-width="1" opacity="0"/></svg>`;
}

function attachHover(container) {
  const svg = container.querySelector('svg'); if (!svg) return;
  const tip = $('#tooltip');
  const data = JSON.parse(svg.dataset.hover);
  const cross = svg.querySelector('.crosshair');
  svg.addEventListener('mousemove', ev => {
    const rect = svg.getBoundingClientRect();
    const px = (ev.clientX - rect.left) / rect.width * data.W;
    const ts = data.x0 + (px - data.padL) / (data.W - data.padL - data.padR) * (data.x1 - data.x0);
    const rows = [];
    for (const s of data.hoverData) {
      let best = null;
      for (const p of s.points) if (!best || Math.abs(p.x - ts) < Math.abs(best.x - ts)) best = p;
      if (best) rows.push({ ...best, name: s.name, color: s.color });
    }
    if (!rows.length) return;
    rows.sort((a, b) => b.y - a.y);
    const fmt = data.yFmt === 'share' ? (v => `${v.toFixed(2)}%`) : fmtUsd;
    tip.innerHTML = `<b>${fmtDate(rows[0].x)}</b><br>` + rows.map(r => `<span style="color:${r.color}">●</span> ${esc(r.name)}: ${fmt(r.y)}`).join('<br>');
    tip.classList.remove('hidden');
    tip.style.left = `${Math.min(ev.clientX + 14, innerWidth - 330)}px`;
    tip.style.top = `${ev.clientY + 14}px`;
    cross.setAttribute('x1', rows[0].px); cross.setAttribute('x2', rows[0].px); cross.setAttribute('opacity', '1');
  });
  svg.addEventListener('mouseleave', () => { tip.classList.add('hidden'); cross.setAttribute('opacity', '0'); });
}

/* ---------- share chart ---------- */
function renderChartToggles() {
  $('#chart-toggles').innerHTML = S.baskets.map(b => `
    <span class="chip ${visibleBaskets.has(b.key) ? 'on' : ''}" data-key="${b.key}" style="color:${basketColor(b.key)}">
      <span class="dot" style="background:${basketColor(b.key)}"></span>${esc(b.name)}
    </span>`).join('');
  document.querySelectorAll('#chart-toggles .chip').forEach(ch => ch.addEventListener('click', () => {
    const k = ch.dataset.key;
    visibleBaskets.has(k) ? visibleBaskets.delete(k) : visibleBaskets.add(k);
    renderChartToggles(); renderShareChart();
  }));
}

function renderShareChart() {
  const series = S.baskets.filter(b => visibleBaskets.has(b.key)).map(b => ({
    name: b.name, color: basketColor(b.key),
    points: b.series.map(p => ({ x: p.t, y: p.share_pct })),
  }));
  const el = $('#share-chart');
  el.innerHTML = lineChart({ series, yLabel: 'share', yFmt: v => `${v.toFixed(1)}%` });
  attachHover(el);
}

/* ---------- rotation table ---------- */
function renderTable() {
  const rows = [...currentBaskets()].sort((a, b) => {
    const va = a[sortKey], vb = b[sortKey];
    if (typeof va === 'string') return sortDir * va.localeCompare(vb);
    return sortDir * ((va ?? -1e18) - (vb ?? -1e18));
  });
  document.querySelectorAll('#rotation-table th').forEach(th => {
    const arrow = th.dataset.sort === sortKey ? `<span class="arrow">${sortDir < 0 ? '▼' : '▲'}</span>` : '';
    th.innerHTML = th.textContent.replace(/[▼▲]/g, '').trim() + arrow;
  });
  $('#rotation-table tbody').innerHTML = rows.map(b => `
    <tr data-key="${b.key}" class="${selectedBasket === b.key ? 'selected' : ''}">
      <td><span class="dot" style="display:inline-block;width:8px;height:8px;border-radius:50%;background:${basketColor(b.key)};margin-right:7px"></span><b>${esc(b.name)}</b> <span class="note">(${b.constituents})</span></td>
      <td class="num">${b.share_now_pct?.toFixed(2)}%</td>
      <td class="num ${cls(b.share_change_7d_pp)}">${fmtPp(b.share_change_7d_pp)}</td>
      <td class="num ${cls(b.share_change_30d_pp)}">${fmtPp(b.share_change_30d_pp)}</td>
      <td class="num ${cls(b.index_change_7d_pct)}">${fmtPct(b.index_change_7d_pct)}</td>
      <td class="num ${cls(b.rs_vs_sol_7d_pct)}">${fmtPct(b.rs_vs_sol_7d_pct)}</td>
      <td class="num"><span class="breadth-bar"><i style="width:${b.breadth_7d_pct.toFixed(0)}%"></i></span>${b.breadth_7d_pct.toFixed(0)}%</td>
      <td class="num">${fmtUsd(b.market_cap_tracked)}</td>
      <td class="num">${b.tracked_coverage_pct?.toFixed(0)}%</td>
    </tr>`).join('');
  document.querySelectorAll('#rotation-table tbody tr').forEach(tr => tr.addEventListener('click', () => {
    selectedBasket = selectedBasket === tr.dataset.key ? null : tr.dataset.key;
    renderTable();
    if (selectedBasket) renderDetail(selectedBasket); else $('#basket-detail').classList.add('hidden');
  }));
  $('#table-note').textContent = live
    ? `Live figures as of ${live.at} (history from snapshot). Click a row for detail.`
    : 'Click a row for basket detail. Click a column header to sort.';
}
document.querySelectorAll('#rotation-table th').forEach(th => th.addEventListener('click', () => {
  const k = th.dataset.sort;
  if (sortKey === k) sortDir *= -1; else { sortKey = k; sortDir = k === 'name' ? 1 : -1; }
  renderTable();
}));

/* ---------- basket detail ---------- */
function renderDetail(key) {
  const b = currentBaskets().find(x => x.key === key);
  const snap = S.baskets.find(x => x.key === key);
  const el = $('#basket-detail');
  const chart = lineChart({
    series: [{ name: `${b.name} share`, color: basketColor(key), points: snap.series.map(p => ({ x: p.t, y: p.share_pct })) }],
    yLabel: 'share', yFmt: v => `${v.toFixed(1)}%`, height: 210, endLabels: false,
  });
  const cons = snap.top_constituents.map(c => `<tr><td><b>${esc(c.symbol)}</b> ${esc(c.name)}</td><td class="num">${fmtUsd(c.mcap)}</td><td class="num ${cls(c.chg7d)}">${fmtPct(c.chg7d)}</td></tr>`).join('');
  const movers = snap.movers.map(c => `<tr><td><b>${esc(c.symbol)}</b> ${esc(c.name)}</td><td class="num ${cls(c.chg7d)}">${fmtPct(c.chg7d)}</td><td class="num ${cls(c.chg30d)}">${fmtPct(c.chg30d)}</td><td class="num">${fmtUsd(c.mcap)}</td></tr>`).join('');
  el.innerHTML = `
    <div class="detail-grid">
      <div>
        <h3>${esc(b.name)} — share of ex-SOL index (35d)</h3>
        <div class="chart" id="detail-chart">${chart}</div>
        <div class="detail-stats">
          <div><span>Share now</span><b>${b.share_now_pct?.toFixed(2)}%</b></div>
          <div><span>Δ share 7d / 30d</span><b class="${cls(b.share_change_7d_pp)}">${fmtPp(b.share_change_7d_pp)}</b> / <b class="${cls(b.share_change_30d_pp)}">${fmtPp(b.share_change_30d_pp)}</b></div>
          <div><span>Index 7d / 30d</span><b class="${cls(b.index_change_7d_pct)}">${fmtPct(b.index_change_7d_pct)}</b> / <b class="${cls(b.index_change_30d_pct)}">${fmtPct(b.index_change_30d_pct)}</b></div>
          <div><span>RS vs SOL 7d / 30d</span><b class="${cls(b.rs_vs_sol_7d_pct)}">${fmtPct(b.rs_vs_sol_7d_pct)}</b> / <b class="${cls(b.rs_vs_sol_30d_pct)}">${fmtPct(b.rs_vs_sol_30d_pct)}</b></div>
          <div><span>Breadth 7d</span><b>${b.breadth_7d_pct.toFixed(0)}%</b> of ${snap.constituents} up</div>
          <div><span>Tracked mcap · 24h vol</span><b>${fmtUsd(b.market_cap_tracked)}</b> · ${fmtUsd(snap.volume_24h)}</div>
        </div>
        <p class="note">Index tracks top ${snap.tracked_constituents} of ${snap.constituents} constituents (${snap.tracked_coverage_pct?.toFixed(0)}% of basket market cap). CoinGecko category: <code>${esc(snap.category_id)}</code>. Baskets may overlap — a coin can sit in several categories.</p>
      </div>
      <div>
        <h3>Top constituents</h3>
        <table class="mini-table"><thead><tr><th>Coin</th><th class="num">Mcap</th><th class="num">7d</th></tr></thead><tbody>${cons}</tbody></table>
        <h3>Top movers (7d)</h3>
        <table class="mini-table"><thead><tr><th>Coin</th><th class="num">7d</th><th class="num">30d</th><th class="num">Mcap</th></tr></thead><tbody>${movers}</tbody></table>
      </div>
    </div>`;
  el.classList.remove('hidden');
  attachHover($('#detail-chart'));
  el.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
}

/* ---------- weekly report ---------- */
function mdToHtml(md) {
  const lines = md.split('\n');
  let html = '', inTable = false, inList = false;
  const inline = s => esc(s)
    .replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>')
    .replace(/\*([^*]+)\*/g, '<i>$1</i>')
    .replace(/`([^`]+)`/g, '<code>$1</code>')
    .replace(/\[([^\]]+)\]\((https?:[^)]+)\)/g, '<a href="$2" target="_blank" rel="noopener">$1</a>');
  const closeBlocks = () => { if (inTable) { html += '</tbody></table>'; inTable = false; } if (inList) { html += '</ul>'; inList = false; } };
  for (const raw of lines) {
    const line = raw.trimEnd();
    if (/^\|/.test(line)) {
      const cells = line.split('|').slice(1, -1).map(c => c.trim());
      if (/^:?-{3,}/.test(cells[0] || '')) continue;
      if (!inTable) { closeBlocks(); html += '<table><thead><tr>' + cells.map(c => `<th>${inline(c)}</th>`).join('') + '</tr></thead><tbody>'; inTable = true; }
      else html += '<tr>' + cells.map(c => `<td>${inline(c)}</td>`).join('') + '</tr>';
      continue;
    }
    if (inTable) closeBlocks();
    if (/^# /.test(line)) { closeBlocks(); html += `<h1>${inline(line.slice(2))}</h1>`; }
    else if (/^## /.test(line)) { closeBlocks(); html += `<h2>${inline(line.slice(3))}</h2>`; }
    else if (/^### /.test(line)) { closeBlocks(); html += `<h3>${inline(line.slice(4))}</h3>`; }
    else if (/^- /.test(line)) { if (!inList) { html += '<ul>'; inList = true; } html += `<li>${inline(line.slice(2))}</li>`; }
    else if (line === '') closeBlocks();
    else { if (inList) closeBlocks(); html += `<p>${inline(line)}</p>`; }
  }
  closeBlocks();
  return html;
}

async function loadReports() {
  try {
    const idx = await (await fetch('reports/index.json')).json();
    const sel = $('#report-select');
    sel.innerHTML = idx.map(r => `<option value="${r.file}">${r.date}</option>`).join('');
    const show = async file => { $('#report-body').innerHTML = mdToHtml(await (await fetch(`reports/${file}`)).text()); };
    sel.addEventListener('change', () => show(sel.value));
    if (idx.length) await show(idx[0].file);
  } catch { $('#report-body').textContent = 'No reports yet — run the snapshot script.'; }
}

/* ---------- methodology & sources ---------- */
function renderMethodology() {
  const m = S.methodology;
  $('#methodology').innerHTML = `
    <p><b>Universe.</b> ${esc(m.universe)}</p>
    <p><b>Baskets.</b> ${esc(m.baskets)}</p>
    <p><b>Share.</b> ${esc(m.share)}</p>
    <p><b>History.</b> ${esc(m.history)}</p>
    <p><b>Live refresh.</b> The “Refresh live” button re-fetches current market data from the CoinGecko public API in your browser and recomputes today’s shares, breadth and movers; the 35-day history remains from the snapshot (generated ${esc(S.generated_at)}). Regenerate the snapshot any time with <code>node scripts/fetch-snapshot.mjs</code> (uses <code>COINGECKO_API_KEY</code> when set).</p>`;
  const seen = new Set();
  const items = [];
  for (const p of S.provenance) {
    const base = p.endpoint.split('?')[0].replace(/\/coins\/[^/]+\/market_chart/, '/coins/{id}/market_chart');
    if (seen.has(base)) continue; seen.add(base);
    items.push(`<li>${esc(S.host + base)} — fetched ${esc(p.fetched_at)}</li>`);
  }
  $('#sources').innerHTML = items.join('');
}

/* ---------- live refresh (browser-side, keyless public API) ---------- */
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function cgLive(pathname, retry = true) {
  const res = await fetch(CG + pathname, { headers: { accept: 'application/json' } });
  if (res.status === 429) {
    if (retry) { await sleep(25000); return cgLive(pathname, false); }
    throw new Error('CoinGecko public rate limit hit — wait a minute and retry, or regenerate the snapshot with an API key.');
  }
  if (!res.ok) throw new Error(`CoinGecko HTTP ${res.status} on ${pathname}`);
  return res.json();
}

async function refreshLive() {
  const btn = $('#live-refresh');
  btn.disabled = true;
  const setLabel = t => { btn.innerHTML = `<span class="spinner"></span>${t}`; };
  try {
    setLabel('Fetching ecosystem…');
    const eco = new Map();
    for (const page of [1, 2]) {
      const rows = await cgLive(`/coins/markets?vs_currency=usd&category=solana-ecosystem&order=market_cap_desc&per_page=250&page=${page}&price_change_percentage=24h,7d,30d`);
      rows.forEach(c => { if (c.market_cap > 0) eco.set(c.id, c); });
      await sleep(4000);
    }
    setLabel('Fetching stablecoin set…');
    const stable = new Set((await cgLive('/coins/markets?vs_currency=usd&category=stablecoins&order=market_cap_desc&per_page=250&page=1')).map(c => c.id));
    await sleep(4000);
    const ecoSorted = [...eco.values()].sort((a, b) => b.market_cap - a.market_cap);
    const denomIds = ecoSorted.filter(c => c.id !== 'solana' && !stable.has(c.id)).slice(0, 40).map(c => c.id);
    const denom = denomIds.reduce((s, id) => s + eco.get(id).market_cap, 0);
    const sol = eco.get('solana');
    const baskets = {};
    let n = 0;
    for (const b of S.baskets) {
      n++; setLabel(`Fetching ${b.name} (${n}/${S.baskets.length})…`);
      const rows = await cgLive(`/coins/markets?vs_currency=usd&category=${b.category_id}&order=market_cap_desc&per_page=250&page=1&price_change_percentage=24h,7d,30d`);
      const members = rows.filter(c => eco.has(c.id) && c.market_cap > 0 && !stable.has(c.id));
      const tracked = members.slice(0, 8);
      const trackedMcap = tracked.reduce((s, c) => s + c.market_cap, 0);
      const shareNow = denom ? (trackedMcap / denom) * 100 : null;
      const snap = S.baskets.find(x => x.key === b.key);
      const share7 = snap.series[snap.series.length - 8]?.share_pct;
      const share30 = snap.series[snap.series.length - 31]?.share_pct;
      baskets[b.key] = {
        share_now_pct: shareNow,
        share_change_7d_pp: shareNow != null && share7 != null ? shareNow - share7 : null,
        share_change_30d_pp: shareNow != null && share30 != null ? shareNow - share30 : null,
        breadth_7d_pct: members.length ? (members.filter(c => (c.price_change_percentage_7d_in_currency ?? 0) > 0).length / members.length) * 100 : 0,
        market_cap_tracked: trackedMcap,
        constituents: members.length,
      };
      await sleep(4000);
    }
    live = {
      at: new Date().toISOString().slice(0, 16).replace('T', ' ') + ' UTC',
      sol: { price: sol.current_price, chg7d: sol.price_change_percentage_7d_in_currency, chg30d: sol.price_change_percentage_30d_in_currency },
      baskets,
    };
    const badge = $('#snapshot-badge');
    badge.textContent = `live ${live.at} · history from snapshot`;
    badge.classList.add('live');
    renderKpis(); renderTable();
    if (selectedBasket) renderDetail(selectedBasket);
    $('#live-status').textContent = 'Live data loaded.';
  } catch (e) {
    $('#live-status').textContent = e.message;
  } finally {
    btn.disabled = false;
    btn.textContent = '↻ Refresh live';
  }
}
$('#live-refresh').addEventListener('click', refreshLive);

/* ---------- wallet lens ---------- */
async function rpc(method, params) {
  let lastErr;
  for (const url of RPCS) {
    try {
      const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) });
      const body = await res.json();
      if (body.error) throw new Error(body.error.message || 'RPC error');
      return body.result;
    } catch (e) { lastErr = e; }
  }
  throw lastErr || new Error('All RPC endpoints failed');
}

const BASE58 = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
function isSolanaAddress(s) {
  if (!BASE58.test(s)) return false;
  const ALPH = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
  let bytes = [0];
  for (const ch of s) {
    let carry = ALPH.indexOf(ch);
    for (let i = 0; i < bytes.length; i++) { carry += bytes[i] * 58; bytes[i] = carry & 0xff; carry >>= 8; }
    while (carry) { bytes.push(carry & 0xff); carry >>= 8; }
  }
  let leading = 0; while (s[leading] === '1') leading++;
  return leading + bytes.length === 32;
}
async function analyzeWallet(address) {
  const out = $('#wallet-result');
  if (!BASE58.test(address)) { out.innerHTML = '<p class="err">That does not look like a Solana address (base58, 32–44 chars).</p>'; return; }
  out.innerHTML = '<p class="note"><span class="spinner"></span>Reading token accounts on-chain…</p>';
  try {
    const [bal, ...acctSets] = await Promise.all([
      rpc('getBalance', [address]),
      ...TOKEN_PROGRAMS.map(p => rpc('getTokenAccountsByOwner', [address, { programId: p }, { encoding: 'jsonParsed' }]).catch(() => ({ value: [] }))),
    ]);
    const byMint = new Map();
    for (const set of acctSets) {
      for (const a of set.value || []) {
        const info = a.account.data.parsed.info;
        const amt = info.tokenAmount.uiAmount || 0;
        if (amt > 0) byMint.set(info.mint, (byMint.get(info.mint) || 0) + amt);
      }
    }
    const holdings = [...byMint.entries()].map(([mint, amount]) => ({ mint, amount }));
    const solAmt = (bal.value || 0) / 1e9;
    // Price unmapped mints via CoinGecko token_price (best effort, keyless).
    const priceById = id => S.coins[id]?.price;
    const livePrices = {};
    // The keyless public tier allows ONE contract address per token_price
    // request (error 10012), so price the largest unmapped holdings one by
    // one, capped and paced. Mapped coins already carry snapshot prices.
    const priceable = holdings
      .filter(h => !S.mint_map[h.mint] && isSolanaAddress(h.mint))
      .sort((a, b) => b.amount - a.amount)
      .slice(0, 8)
      .map(h => h.mint);
    if (priceable.length) out.innerHTML = '<p class="note"><span class="spinner"></span>Pricing holdings with CoinGecko…</p>';
    for (const mint of priceable) {
      try {
        const tp = await cgLive(`/simple/token_price/solana?contract_addresses=${mint}&vs_currencies=usd`);
        Object.assign(livePrices, tp);
      } catch (e) {
        if (/rate limit/i.test(e.message)) break; // stop hammering a limited tier
      }
      await sleep(4000);
    }
    const rows = holdings.map(h => {
      const id = S.mint_map[h.mint];
      const price = id ? priceById(id) : livePrices[h.mint]?.usd;
      const value = price != null ? price * h.amount : null;
      return { ...h, id, price, value };
    }).sort((a, b) => (b.value ?? -1) - (a.value ?? -1));
    const solValue = solAmt * (live?.sol?.price ?? S.ecosystem.sol.price);
    const total = solValue + rows.reduce((s, r) => s + (r.value || 0), 0);
    if (!rows.length && solAmt === 0) { out.innerHTML = '<p class="note">This wallet holds no SOL and no SPL tokens (or the account does not exist yet).</p>'; return; }

    // Narrative exposure: split each coin's value equally across its baskets.
    const exposure = new Map();
    const add = (k, v) => exposure.set(k, (exposure.get(k) || 0) + v);
    add('SOL (benchmark)', solValue);
    for (const r of rows) {
      if (r.value == null) { add('Unpriced', 0); continue; }
      if (r.id === 'wrapped-solana') { add('SOL (benchmark)', r.value); continue; }
      if (r.id && S.coins[r.id]?.is_stable) { add('Stablecoins / cash', r.value); continue; }
      const bs = r.id ? (S.coin_baskets[r.id] || []) : [];
      if (!bs.length) { add('Other / unmapped', r.value); continue; }
      bs.forEach(k => add(basketName(k), r.value / bs.length));
    }
    const expRows = [...exposure.entries()].filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]);
    const unpriced = rows.filter(r => r.value == null).length;
    out.innerHTML = `
      <p class="note">Wallet <code>${esc(address.slice(0, 6))}…${esc(address.slice(-4))}</code> · ${solAmt.toFixed(3)} SOL · ${rows.length} token accounts · priced total <b>${fmtUsd(total)}</b>${unpriced ? ` · ${unpriced} unpriced token(s) excluded` : ''}</p>
      <h3>Narrative exposure</h3>
      ${expRows.map(([k, v]) => `
        <div class="exposure-row"><span>${esc(k)}</span>
          <span class="exposure-bar"><i style="width:${total ? (v / total * 100).toFixed(1) : 0}%;background:${k.startsWith('SOL') ? '#9945ff' : k.startsWith('Stable') ? '#8b9bb0' : '#14f195'}"></i></span>
          <span>${total ? (v / total * 100).toFixed(1) : '0.0'}% · ${fmtUsd(v)}</span></div>`).join('')}
      <h3>Holdings</h3>
      <div class="table-wrap"><table class="holdings"><thead><tr><th>Token</th><th class="num">Amount</th><th class="num">Price</th><th class="num">Value</th><th>Narratives</th></tr></thead><tbody>
      <tr><td><b>SOL</b></td><td class="num">${solAmt.toFixed(3)}</td><td class="num">$${(live?.sol?.price ?? S.ecosystem.sol.price).toFixed(2)}</td><td class="num">${fmtUsd(solValue)}</td><td>benchmark</td></tr>
      ${rows.slice(0, 15).map(r => `<tr>
        <td><b>${esc(r.id ? S.coins[r.id]?.symbol || r.id : r.mint.slice(0, 4) + '…' + r.mint.slice(-4))}</b></td>
        <td class="num">${r.amount.toLocaleString('en-US', { maximumFractionDigits: 2 })}</td>
        <td class="num">${r.price != null ? '$' + r.price.toPrecision(3) : 'n/a'}</td>
        <td class="num">${r.value != null ? fmtUsd(r.value) : 'n/a'}</td>
        <td>${r.id ? (r.id === 'wrapped-solana' ? 'SOL (wrapped)' : S.coins[r.id]?.is_stable ? 'Stablecoins / cash' : (S.coin_baskets[r.id] || []).map(basketName).join(', ') || '—') : 'unmapped'}</td></tr>`).join('')}
      </tbody></table></div>
      <p class="note">On-chain read via Solana JSON-RPC <code>getTokenAccountsByOwner</code> + <code>getBalance</code> at ${new Date().toISOString().slice(0, 16).replace('T', ' ')} UTC. Prices: CoinGecko (${live ? 'live' : 'snapshot'}). A coin in multiple narratives splits its value equally across them.</p>`;
  } catch (e) {
    out.innerHTML = `<p class="err">Could not read this wallet: ${esc(e.message)}. Public RPC endpoints rate-limit heavy calls — retry in a moment.</p>`;
  }
}
$('#wallet-form').addEventListener('submit', ev => { ev.preventDefault(); analyzeWallet($('#wallet-input').value.trim()); });
$('#wallet-example').addEventListener('click', () => {
  const ex = 'GThUX1Atko4tqhN2NaiTazWSeFWMuiUvfFnyJyUghFMJ'; // active public wallet, diverse holdings
  $('#wallet-input').value = ex;
  analyzeWallet(ex);
});

loadSnapshot().catch(e => { document.querySelector('main').innerHTML = `<div class="card"><p class="err">${esc(e.message)}</p></div>`; });

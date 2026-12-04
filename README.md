# Solana Narrative Rotation — Weekly

**Where is capital rotating inside the Solana ecosystem this week?** This tool tracks 12 narrative baskets (AI, DePIN, Memecoins, RWA, DeFi, DEX, Liquid Staking, Gaming, Payments, Oracles, NFT, Lending) as market-cap indices built from CoinGecko category data, measures each basket's share of the ex-SOL, ex-stablecoin ecosystem index over 35 days, and auto-generates a sourced weekly research brief. A wallet lens reads any Solana wallet on-chain and breaks its holdings down by narrative exposure.

Built for the **CoinGecko Long Tail hackathon — Analytics, Data & Media track**.

**Live demo:** https://auroar917519.github.io/solana-narrative-rotation-weekly/ · **Demo video:** [video/demo.mp4](video/demo.mp4) (53s, captioned)

![Dashboard](screenshots/1-dashboard.png)

## What it does

- **Rotation chart** — 35-day share lines per narrative, toggleable, with hover values.
- **Rotation table** — share now, Δ share 7d/30d (pp), index return, relative strength vs SOL, breadth (% of constituents up 7d), tracked market cap and index coverage. Sortable; click a row for basket detail (share chart, top constituents, top movers).
- **Weekly brief** — a research note generated from the same data: headline rotation call, rotation table, what moved inside the leaders, ecosystem top movers, what to watch next week, methodology and sources. Every figure traces to a named CoinGecko endpoint with a fetch timestamp. Past briefs are archived in `reports/`.
- **Wallet lens** — paste any Solana address: holdings are read on-chain (`getTokenAccountsByOwner` + `getBalance`), priced with CoinGecko, and split across narratives (stablecoins shown as cash). Read-only; no wallet connection.
- **Live refresh** — re-fetches current markets from the CoinGecko public API in the browser and recomputes today's shares/breadth/movers. History remains from the snapshot and is labeled.

![Basket detail](screenshots/2-basket-detail.png)

![Weekly brief and wallet lens](screenshots/3-brief-wallet.png)

## How CoinGecko API is used

CoinGecko is the sole market-data source. The snapshot generator (`scripts/fetch-snapshot.mjs`) calls:

| Endpoint | Used for |
|---|---|
| `GET /coins/categories` | Verify narrative category IDs |
| `GET /coins/markets?category=solana-ecosystem` | Ecosystem universe (top 500 by market cap) with 24h/7d/30d changes |
| `GET /coins/markets?category=<narrative>` | Basket constituents (category ∩ ecosystem) |
| `GET /coins/markets?category=stablecoins` | Stablecoin exclusion set |
| `GET /coins/list?include_platform=true` | Solana mint → CoinGecko ID map (wallet lens) |
| `GET /coins/{id}/market_chart?days=90` | Daily market-cap history for index reconstruction |
| `GET /simple/token_price/solana` | Live pricing of unmapped wallet tokens (browser) |

With `COINGECKO_API_KEY` set, calls go to the keyed host (`pro-api.coingecko.com` for Analyst/Pro plans, `api.coingecko.com` for Demo keys); without a key the public endpoints are used with conservative pacing and 429 backoff. Every raw response is cached under `scripts/.cache/`, and the snapshot records per-endpoint provenance (endpoint + fetch timestamp), which the UI displays in its Sources section. The browser live-refresh uses the public (keyless) endpoints so the demo never embeds a secret.

**Data powered by CoinGecko** — https://www.coingecko.com/en/api

## How Solana is used

- The tracked universe is CoinGecko's `solana-ecosystem` category; all indices, shares and the weekly brief describe Solana-ecosystem capital rotation, with SOL itself as the benchmark.
- The wallet lens performs real Solana on-chain reads via JSON-RPC: `getTokenAccountsByOwner` (SPL Token + Token-2022 programs) and `getBalance`, then maps mint addresses to CoinGecko coins through the `platforms.solana` mapping from `/coins/list`. RPC endpoints are tried in order with graceful failure messaging.

## Methodology (summary)

- **Universe**: `solana-ecosystem`, top 500 by market cap. CoinGecko market caps are global per coin (a coin may trade on several chains), so figures track narrative exposure of Solana-ecosystem-listed coins, not Solana-only liquidity.
- **Baskets**: CoinGecko category ∩ ecosystem; each basket index tracks its top 8 constituents (coverage % reported). Baskets may overlap.
- **Share**: basket index ÷ ex-SOL, ex-stablecoin ecosystem index (top 40 tracked coins). SOL (~85% of the non-stable universe) and stablecoins (cash, not a narrative) are excluded from the denominator; SOL is reported as benchmark with per-basket relative strength.
- **History**: daily market caps from `market_chart?days=90`.

Full methodology ships in the UI and in each weekly brief.

## Setup

Requirements: Node.js ≥ 18. No dependencies, no build step.

```bash
# 1) (Optional) configure a CoinGecko key for faster snapshot regeneration
cp .env.example .env   # then fill in COINGECKO_API_KEY / COINGECKO_PLAN

# 2) Regenerate data + this week's brief (a snapshot is already committed)
npm run snapshot

# 3) Run locally
npm start              # http://localhost:4173
```

The committed `data/snapshot.json` lets the demo run with zero setup. To deploy, serve the folder as static files (e.g. GitHub Pages: Settings → Pages → deploy from branch, root folder).

## Repository layout

```
index.html / styles.css / app.js   Static frontend (vanilla JS + SVG charts)
server.mjs                         Zero-dependency local server
scripts/fetch-snapshot.mjs         CoinGecko snapshot + weekly brief generator
data/snapshot.json                 Generated dataset (provenance included)
reports/                           Weekly briefs (markdown) + archive index
screenshots/                       README screenshots
```

## Limitations

- Shares are index shares over tracked constituents, not full-universe shares; coverage is disclosed per basket.
- Multi-chain coins contribute their global market cap (CoinGecko does not split market cap by chain).
- Public Solana RPC endpoints rate-limit heavy calls; the wallet lens retries across endpoints and reports failures plainly.
- Research tooling, not financial advice.

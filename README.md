# Knockdown.

Property auctions in Ecuador, ranked and ready to bid. A personal investment tool for court, BIESS and bank auctions. It scrapes every auction daily, scores each lot,
calculates the bid to place, and walks you through applying for it.

```
scraper/   Python + Playwright: scrape, enrich, score, bid, export   (runs daily on GitHub Actions)
api/       Cloudflare Worker (Hono) + D1                              (token-protected, single user)
app/       Expo (SDK 58, expo-router): web now, iOS/Android/desktop later
```

## Sources

| Source | Portal | Covers |
|---|---|---|
| Función Judicial | remates.funcionjudicial.gob.ec | court auctions, all 24 provinces (~1,450 lots) |
| BIESS | rematevirtual.biess.fin.ec | social-security bank foreclosures, often at 50 to 67% of appraisal in later rounds |
| CFN portal | remates.cfn.fin.ec | CFN, Banco del Pacífico and BanEcuador auctions |

Not yet covered: **SRI** times out from cloud IPs (it may geo-block). **Inmobiliar** has a broken TLS certificate.
**Private banks** (Pichincha, Guayaquil, Produbanco, ProCredit) publish occasional PDF catalogues of direct sales, not auctions.

## App

- **Board**: a live grid of every upcoming lot from every source, with search, filters (source, type, province, canton,
  price, discount, days, red flags, instalments), and sorting by score, upside, discount, price, date or newest.
  Lots whose registration deadline has passed are hidden.
- **Lot**: the deep analysis. Minimum, suggested and max bid; deposit; estimated market value and upside; the calendar
  (documents, visit, auction, hearing); why it scored as it did; risks; an area $/m² check; comparable lots; and the
  appraisal text. An **interactive bid calculator** lets you change resale value, margin, closing costs, repairs,
  eviction costs, premium and payment type. A **rental view** shows net yield and payback.
- **Scenarios**: saved filter lenses (best deals, quick flip under $40k, biggest discounts, cheapest, land banking,
  Loja, closing in 14 days). Save your own from the board.
- **Border zones**: lots in cantons that reach into the 20 km border security zone are flagged. Foreigners can only buy
  urban property there, with prior authorization from the security ministry, and are barred from rural land.
  "Foreigner can buy" on the board hides the barred ones.
- **Buyer profile** (Settings): foreigner, abroad, has a cédula, has an Ecuadorian bank account. It adds the right steps
  to every new bid: power of attorney, ID for the deed, a local bank account for deposits, and the border authorization.
- **Bids**: guided applications. "Track & apply" builds a source-specific checklist with due dates taken from the lot:
  portal account, qualification, appraisal report, title/lien check, visit, predial taxes, 10%/15% deposit, auction-day
  bid, hearing, balance. It also tracks status (watching → won/lost), your bid, cash or instalments, and the total
  deposits you need.

The app is plain React Native with expo-router, so `npx expo run:ios|android` and EAS builds work as they are. For
desktop, wrap the web export with Tauri as planned for Slurp.

## How the numbers work

`scraper/knockdown/score.py` and `bid.py` (mirrored client-side in `app/src/lib/bid.ts`):

- **Score (0 to 100)**: discount vs appraisal, $/m² vs comparable lots (same type, canton, then province, then
  national), asset type, positives, re-listed (unsold before), minus penalties for partial shares, invasion, occupation,
  liens, terrain and condition.
- **Market value**: the appraisal, blended 50/50 with comparable appraisals per m² when the area is known (bounded at
  0.6 to 1.5 times the appraisal). Override it per canton with real $/m² in `scraper/config.json → market_ppm2`.
- **Max bid** = (market × (1 − margin) − repairs − eviction) ÷ (1 + closing costs). Defaults: 20% margin, 4% closing.
- **Suggested bid** = minimum + competition premium (5% / 3% / 1.5% by round, +2% hot, halved if unsold before),
  rounded to an odd amount, capped at the max bid. The verdict is **PASS** when the max bid is below the legal minimum.
- **Legal rules**: no bid below 100% of the appraisal in the 1st and 2nd auction (COGEP art. 400). Deposit is 10% of
  the bid, or 15% for instalments.

These are estimates from published appraisals. Check the property, title and real asking prices before you deposit.

## Setup (one time)

1. **Cloudflare**
   ```bash
   cd api && npm ci
   npx wrangler d1 create knockdown          # put the database_id in wrangler.toml
   npm run db:schema:remote
   npx wrangler secret put API_TOKEN       # any long random string; the app uses it
   npm run deploy                          # -> https://knockdown-api.<account>.workers.dev
   npx wrangler pages project create knockdown
   ```
2. **GitHub secrets**: `CLOUDFLARE_API_TOKEN` (D1 + Workers + Pages edit), `CLOUDFLARE_ACCOUNT_ID`. Optional:
   `ANTHROPIC_API_KEY` (Claude reads each appraisal: areas, risks, a 0 to 10 judgement and a summary) and `NTFY_TOPIC`
   (phone push of the daily digest via the ntfy app). Repo variable: `API_URL` = your Worker URL.
3. **Expo**: `cd app && npx eas-cli@latest init` while logged in to the same Expo account as Slurp. This writes
   `owner` and `extra.eas.projectId` into app.json.
4. Open the web app, go to **Settings**, and paste the API URL and token.

## Run locally

```bash
cd scraper && python -m knockdown daily            # scrape everything (~25 min), writes remates.db + d1.sql + digest.md
cd api && echo 'API_TOKEN=dev-token' > .dev.vars && npm run db:schema:local && npm run db:sync:local && npm run dev
cd app && EXPO_PUBLIC_API_URL=http://127.0.0.1:8787 EXPO_PUBLIC_API_TOKEN=dev-token npx expo start --web
```

Scraper stages run on their own too: `listings`, `details`, `enrich [--llm]`, `analyze`, `report`, `export`, plus
`--sources judicial,biess,cfn`.

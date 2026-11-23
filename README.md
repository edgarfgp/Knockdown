# remates: Ecuador judicial auction scraper and deal finder

Scrapes every lot on remates.funcionjudicial.gob.ec (Consejo de la Judicatura), stores it in SQLite,
extracts features from the appraisal text, and ranks the lots by deal score.

## Setup
```bash
pip install playwright anthropic
playwright install chromium        # skip if Google Chrome is at /usr/bin/google-chrome
export ANTHROPIC_API_KEY=...       # optional: enables Claude extraction and judgement
```

## Daily agent
`./run_daily.sh` runs the full pipeline, writes `digest.md` (best deals, new lots, cheapest, suggested bids)
and commits the updated database. A scheduled task runs it every morning.

## Run
```bash
python -m remates daily                                   # everything upcoming + digest.md
python -m remates run --from 2027-01-01 --to 2027-12-31   # full pipeline
python -m remates listings                                # only refresh the lot index (~3 min)
python -m remates details --all-dates                     # appraisal text for every lot
python -m remates enrich --llm                            # re-extract with Claude
python -m remates report --from 2027-01-01 --to 2027-03-31 --out q1
python -m remates listings --provinces ECU11,ECU17        # Loja + Pichincha only
```
Outputs: `deals.csv`, and `deals.html` (a sortable, filterable table).

## How it works
1. **listings**: opens the province view, switches the province dropdown through all 24 provinces,
   and pages through the RichFaces data scroller. Each run upserts into the `lots` table (`first_seen`/`last_seen`).
2. **details**: looks each lot up with Búsqueda por Código, then opens it to read the court, case number,
   bidding window and appraisal text. It is incremental, so only new lots are fetched.
3. **enrich**: uses Claude tool use (a `record_lot` schema) to pull out land and built m², the share % for
   derechos y acciones, use, condition, red flags, positives, a 0-10 attractiveness score and a one-line summary.
   Without an API key it falls back to regex.
4. **score** (0-100):
   - discount: base below 100% of the appraisal (re-auctions at 75%), up to 25
   - value: $/m² against the median of the same type in the same canton, then province, then nationally, up to 35
   - asset type: houses and apartments rank above land, then farms, vehicles and fractional rights, up to 15
   - LLM judgement, up to 25
   - positives, plus a bonus when the same case number was already auctioned (it went unsold, so expect low competition)
   - minus penalties for fractional rights, occupation or invasion, legal encumbrances, risky terrain or poor condition

## Bid calculator (remates/bid.py, override any value in config.json)
- Legal minimum: the portal's "avalúo calculado". In the 1st and 2nd auction no bid can be below 100% of the appraisal (COGEP art. 400).
- Deposit: 10% of the bid, or 15% for instalment bids (art. 399).
- Market value: the appraisal, blended 50/50 with comparable appraisals per m² in the same canton or province
  when area is known. You can also set real $/m² per canton in `market_ppm2`.
- Max bid = (market value x (1 - target margin) - repairs - eviction costs) / (1 + closing costs).
- Suggested bid = legal minimum plus a competition premium. The premium is 5% for a 1st auction, 3% for a 2nd and 1.5% after that,
  plus 2% for hot lots and halved for lots that went unsold before. It is rounded up to an odd amount and capped at the max bid.
  If the max bid is below the legal minimum, the verdict is PASS.

## Caveats
- The comparables are other **auction appraisals**, not market prices. Validate the top picks against
  Plusvalía / OLX / local agents before you bid.
- Listings appear about 20 business days before each auction, so a single run cannot see all of 2027.
  Schedule a weekly `run` and the database will build up over the year.
- Be polite to the server: the default concurrency is 3.

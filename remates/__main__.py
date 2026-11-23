"""CLI: python -m remates run --from 2027-01-01 --to 2027-12-31

Stages (each is incremental and safe to re-run):
  listings  -> every lot in every province
  details   -> appraisal text, court, case number (only lots not fetched yet)
  enrich    -> structured features (Claude if ANTHROPIC_API_KEY is set, else regex)
  report    -> scored CSV + HTML for the date window
"""
import argparse
import asyncio
import logging

from datetime import date, timedelta

from . import bid, db, enrich, report, score, scrape


def main():
    ap = argparse.ArgumentParser(prog="remates")
    ap.add_argument("stage", choices=["run", "daily", "listings", "details", "enrich", "report"])
    ap.add_argument("--db", default="remates.db")
    ap.add_argument("--from", dest="dfrom", default="2027-01-01")
    ap.add_argument("--to", dest="dto", default="2027-12-31")
    ap.add_argument("--provinces", help="comma list of ECUxx codes, e.g. ECU11,ECU17")
    ap.add_argument("--concurrency", type=int, default=3)
    ap.add_argument("--llm", action="store_true", help="re-enrich with Claude even if heuristic features exist")
    ap.add_argument("--all-dates", action="store_true", help="fetch details for every lot, not only the window")
    ap.add_argument("--out", default="deals")
    a = ap.parse_args()
    today = date.today().isoformat()
    if a.stage == "daily":  # everything upcoming, from today on
        a.dfrom, a.dto = today, "2099-12-31"
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(name)s %(message)s", datefmt="%H:%M:%S")
    log = logging.getLogger("remates")
    con = db.connect(a.db)

    if a.stage in ("run", "daily", "listings"):
        provs = a.provinces.split(",") if a.provinces else None
        rows = asyncio.run(scrape.scrape_listings(provs))
        db.upsert_lots(con, rows)
        log.info("listings: %d lots stored", len(rows))

    if a.stage in ("run", "daily", "details"):
        codes = db.codes_missing_details(con, None if a.all_dates else a.dfrom)
        log.info("details: fetching %d lots", len(codes))
        for i in range(0, len(codes), 30):  # commit in batches so a crash loses little
            db.upsert_details(con, asyncio.run(scrape.scrape_details(codes[i:i + 30], a.concurrency)))
            log.info("details: %d/%d", min(i + 30, len(codes)), len(codes))

    if a.stage in ("run", "daily", "enrich"):
        todo = db.codes_missing_features(con, llm=a.llm)
        db.upsert_features(con, enrich.enrich(todo, use_llm=True if a.llm else None))
        log.info("enrich: %d lots", len(todo))

    if a.stage in ("run", "daily", "report"):
        lots = score.score_all(db.all_lots(con), db.prior_rounds(con))  # peers use all dates
        window = [l for l in lots if l["auction_date"] and a.dfrom <= l["auction_date"] <= a.dto]
        bid.apply(window)
        report.write_csv(window, f"{a.out}.csv")
        report.write_html(window, f"{a.out}.html", f"Remates judiciales: best deals {a.dfrom} to {a.dto}")
        log.info("report: %d lots in window -> %s.csv / %s.html", len(window), a.out, a.out)
        if a.stage == "daily":
            new = {r[0] for r in con.execute("SELECT code FROM lots WHERE substr(first_seen,1,10) >= ?",
                                             ((date.today() - timedelta(days=1)).isoformat(),))}
            horizon = (date.today() + timedelta(days=21)).isoformat()
            report.write_digest(window, "digest.md", today, new, horizon)
            log.info("digest -> digest.md")
        for l in window[:10]:
            print(f"{l['score']:5.1f}  {l['code']}  {l['auction_date']}  {l['province']}/{l['canton']}  "
                  f"{l['type']}  min ${l['base_value']:,.0f}  {l['verdict']} {l['suggested_bid'] or ''}  {l['flags']}")


if __name__ == "__main__":
    main()

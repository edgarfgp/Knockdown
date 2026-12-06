"""CLI: python -m knockdown daily

Stages (each incremental and safe to re-run):
  listings  every lot from every source (judicial, BIESS, CFN/Banco del Pacífico/BanEcuador)
  details   appraisal text for judicial lots (the other sources come with details)
  enrich    structured features (Claude if ANTHROPIC_API_KEY is set, else regex)
  analyze   score, valuation and bid for every upcoming lot -> analysis table
  report    deals.csv / deals.html / digest.md
  export    d1.sql, a full refresh of lots + analysis for Cloudflare D1
  daily     all of the above
"""
import argparse
import asyncio
import json
import re
import logging
from datetime import date, timedelta

from . import geo, history, vehicles, bid, border, db, enrich, photos, report, score, scrape
from .sources import biess, cfn
from .sources.common import norm_province

SOURCES = {"judicial", "biess", "cfn"}
STAGES = ["listings", "details", "photos", "enrich", "geo", "analyze", "report", "export"]


def main():
    ap = argparse.ArgumentParser(prog="knockdown")
    ap.add_argument("stage", choices=STAGES + ["daily"])
    ap.add_argument("--db", default="remates.db")
    ap.add_argument("--sources", default=",".join(sorted(SOURCES)))
    ap.add_argument("--provinces", help="judicial only: comma list of ECUxx codes")
    ap.add_argument("--concurrency", type=int, default=5)
    ap.add_argument("--llm", action="store_true", help="re-enrich with Claude even if heuristic features exist")
    ap.add_argument("--from", dest="dfrom")
    ap.add_argument("--to", dest="dto", default="2099-12-31")
    ap.add_argument("--out", default="deals")
    ap.add_argument("--json-dir", default="../app/public/data", help="static data for the web app (GitHub Pages)")
    ap.add_argument("--photo-limit", type=int, default=0, help="max court photos to fetch this run (0 = all)")
    ap.add_argument("--deadline-minutes", type=float, default=0,
                    help="whole-run budget: photos and map lookups shrink so analyze/export still finish (0 = none)")
    ap.add_argument("--geo-minutes", type=float, default=30, help="time budget for map lookups this run")
    ap.add_argument("--photo-minutes", type=float, default=50,
                    help="time budget for revisiting court lots for photos; the rest carries over to the next run")
    a = ap.parse_args()
    import time as _time
    started = _time.monotonic()
    left = lambda: a.deadline_minutes - (_time.monotonic() - started) / 60 if a.deadline_minutes else 1e9  # noqa: E731
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(name)s %(message)s", datefmt="%H:%M:%S")
    log = logging.getLogger("knockdown")
    today = date.today().isoformat()
    a.dfrom = a.dfrom or today
    stages = STAGES if a.stage == "daily" else [a.stage]
    sources = set(a.sources.split(","))
    con = db.connect(a.db)

    if "listings" in stages:
        if "judicial" in sources:
            provs = a.provinces.split(",") if a.provinces else None
            try:
                rows = asyncio.run(scrape.scrape_listings(provs))
            except Exception as e:  # noqa: BLE001
                log.error("judicial listings failed: %s", e)
                rows = []
            db.upsert_lots(con, [{**r, "source": "judicial", "institution": "Función Judicial",
                                  "source_url": scrape.BASE} for r in rows])
            log.info("judicial: %d lots", len(rows))
        for name, mod in (("biess", biess), ("cfn", cfn)):
            if name in sources:
                try:
                    rows = asyncio.run(mod.scrape())
                    db.upsert_lots(con, rows)
                    # portals that publish area as a field: build features now so the area isn't lost
                    with_ids = [{**r, "id": f"{r['source']}:{r['code']}"} for r in rows]
                    db.upsert_features(con, enrich.enrich(with_ids, use_llm=False))
                    log.info("%s: %d lots", name, len(rows))
                except Exception as e:  # noqa: BLE001  one broken source must not stop the run
                    log.error("%s failed: %s", name, e)

    if "details" in stages and "judicial" in sources:
        codes = db.judicial_missing_details(con, a.dfrom)
        log.info("judicial details: %d to fetch", len(codes))
        for i in range(0, len(codes), 30):
            try:
                got = asyncio.run(scrape.scrape_details(codes[i:i + 30], a.concurrency))
            except Exception as e:  # noqa: BLE001  details are a nice-to-have; keep the run alive
                log.error("judicial details batch %d failed: %s", i // 30, e)
                continue
            db.update_details(con, {f"judicial:{c}": {
                "office": d.get("court"), "parish": d.get("sector"), "case_number": d.get("case_number"),
                "bids_end": d.get("bids_end"), "description": d.get("description"),
                "instalments_ok": d.get("instalments_ok")} for c, d in got.items()})
            log.info("judicial details: %d/%d", min(i + 30, len(codes)), len(codes))

    if "photos" in stages:
        upcoming = [dict(r) for r in con.execute(
            "SELECT id, source, code, photo_url, gallery FROM lots WHERE auction_date >= ? AND auction_date <= ?", (a.dfrom, a.dto))]
        photos.fetch_public([l for l in upcoming if l["source"] != "judicial"])
        # lots with no photo at all first, then single-photo lots that still need their full gallery
        todo = [l for l in upcoming if l["source"] == "judicial" and not photos.gallery_done(l["id"])]
        missing = [l["code"] for l in sorted(todo, key=lambda l: photos.have(l["id"]))]
        missing = missing[:a.photo_limit] if a.photo_limit else missing
        log.info("photos: %d court lots without a full gallery", len(missing))
        import time
        t0 = time.monotonic()
        for i in range(0, len(missing), 30):
            if (a.photo_minutes and time.monotonic() - t0 > a.photo_minutes * 60) or left() < 30:  # keep 30 min for the rest
                log.info("photos: time budget reached, %d court lots left for the next run", len(missing) - i)
                break
            try:
                asyncio.run(scrape.scrape_details(missing[i:i + 30], a.concurrency))
            except Exception as e:  # noqa: BLE001
                log.error("photo batch %d failed: %s", i // 30, e)
            log.info("photos: %d/%d court lots processed", min(i + 30, len(missing)), len(missing))

    if "enrich" in stages:
        todo = db.missing_features(con, llm=a.llm)
        db.upsert_features(con, enrich.enrich(todo, use_llm=True if a.llm else None))
        log.info("enrich: %d lots", len(todo))

    if "geo" in stages:
        upcoming = [dict(r) for r in con.execute(
            "SELECT * FROM lots WHERE auction_date >= ? AND auction_date <= ?", (a.dfrom, a.dto))]
        try:
            budget = max(1.0, min(a.geo_minutes or 1e9, left() - 12))  # keep 12 min for analyze/report/export
            log.info("geo: %d lots placed", geo.run(con, upcoming, budget))
        except Exception as e:  # noqa: BLE001  (the map is a nice-to-have: never block the refresh)
            log.error("geo failed: %s", e)

    lots = None
    if {"analyze", "report", "export"} & set(stages):
        market = history.stats(con)
        lots = score.score_all(db.all_lots(con), db.prior_rounds(con), market)  # peers use every lot ever seen
        lots = [l for l in lots if l["auction_date"] and a.dfrom <= l["auction_date"] <= a.dto]
        bid.apply(lots)
        for l in lots:
            l["border_zone"] = border.border_zone(l)
        db.save_analysis(con, lots)
        log.info("analyze: %d upcoming lots", len(lots))

    if "report" in stages:
        report.write_csv(lots, f"{a.out}.csv")
        report.write_html(lots, f"{a.out}.html", f"Knockdown: upcoming auctions from {a.dfrom}")
        new = {r[0] for r in con.execute("SELECT id FROM lots WHERE substr(first_seen,1,10) >= ?",
                                         ((date.today() - timedelta(days=1)).isoformat(),))}
        report.write_digest(lots, "digest.md", today, {i.split(":", 1)[1] for i in new},
                            (date.today() + timedelta(days=21)).isoformat())
        log.info("report: deals.csv, deals.html, digest.md")

    if "export" in stages:
        n = export_d1(con, {l["id"] for l in lots}, "d1.sql", market=market)
        log.info("export: %d lots -> d1.sql", n)
        n = export_json(con, {l["id"] for l in lots}, a.json_dir)
        with open(f"{a.json_dir}/history.json", "w", encoding="utf-8") as fh:  # sell-through record for the app
            json.dump(market, fh, ensure_ascii=False, separators=(",", ":"))
        log.info("export: %d lots -> %s/lots.json", n, a.json_dir)


def _sql(v):
    if v is None:
        return "NULL"
    if isinstance(v, (int, float)):
        return repr(v)
    return "'" + str(v).replace("'", "''") + "'"


def export_d1(con, ids: set[str], path: str, market: dict | None = None) -> int:
    """Full refresh of the scraped tables. User tables (applications, scenarios, notes) are never touched."""
    con.executescript(geo.SCHEMA)
    lines = [
        "CREATE TABLE IF NOT EXISTS geo (id TEXT PRIMARY KEY, lat REAL, lon REAL, precision TEXT, label TEXT, v INTEGER);",
        "DELETE FROM analysis;",
        "DELETE FROM geo;",
        "DELETE FROM lots;",
    ]
    for r in con.execute("SELECT * FROM lots"):
        if r["id"] in ids:
            row = {c: r[c] for c in db.LOT_COLS}
            if row.get("province"):
                row["province"] = norm_province(row["province"])
            lines.append(f"INSERT INTO lots ({','.join(db.LOT_COLS)}) VALUES ({','.join(_sql(row[c]) for c in db.LOT_COLS)});")
    cols = [c[1] for c in con.execute("PRAGMA table_info(analysis)")]
    for r in con.execute("SELECT * FROM analysis"):
        if r["id"] in ids:
            lines.append(f"INSERT INTO analysis ({','.join(cols)}) VALUES ({','.join(_sql(r[c]) for c in cols)});")
    geo_cols = [c[1] for c in con.execute("PRAGMA table_info(geo)")]
    for r in con.execute("SELECT * FROM geo"):
        if r["id"] in ids:
            lines.append(f"INSERT INTO geo ({','.join(geo_cols)}) VALUES ({','.join(_sql(r[c]) for c in geo_cols)});")
    meta = json.dumps({"updated_at": db.now(), "lots": len(ids)})
    lines.append(f"INSERT OR REPLACE INTO meta (key, value) VALUES ('last_sync', {_sql(meta)});")
    if market is not None:
        lines.append(f"INSERT OR REPLACE INTO meta (key, value) VALUES ('history', {_sql(json.dumps(market, ensure_ascii=False, separators=(',', ':')))});")
    with open(path, "w", encoding="utf-8") as fh:
        fh.write("\n".join(lines))
    return len(ids)


def export_json(con, ids: set[str], out_dir: str) -> int:
    """Static snapshot for the web app: one row per upcoming lot, lot columns + analysis columns."""
    import os
    os.makedirs(out_dir, exist_ok=True)
    a_cols = [c[1] for c in con.execute("PRAGMA table_info(analysis)") if c[1] not in ("id", "computed_at")]
    rows = []
    con.executescript(geo.SCHEMA)
    q = (f"SELECT l.*, {', '.join('a.' + c for c in a_cols)}, g.lat AS lat, g.lon AS lon, g.precision AS geo "
         "FROM lots l JOIN analysis a USING(id) LEFT JOIN geo g USING(id)")
    for r in con.execute(q):
        if r["id"] in ids:
            d = {k: r[k] for k in r.keys() if r[k] is not None and k not in ("first_seen", "last_seen")}
            d["first_seen"] = r["first_seen"]
            if d.get("province"):  # one spelling per province across sources
                d["province"] = norm_province(d["province"])
            d.pop("gallery", None)
            if d.get("type_group") == "vehicle":  # year, km, make, model from the description
                d.update({k: v for k, v in vehicles.details(d.get("description")).items() if v is not None})
            unit = re.match(r"\W*(?:en el interior .{0,60})?(bodega|parqueadero|estacionamiento)", (d.get("description") or "").lower())
            if unit and d.get("type") in ("Edificio", "Casa", "Local", "Departamento"):
                d["type"] = unit.group(1).capitalize().replace("Estacionamiento", "Parqueadero")  # the portal files storage units as buildings
            own = photos.files(r["id"])  # self-hosted copies, relative to the site root
            if own:
                d["photo_url"] = f"photos/{own[0]}"
                d["photos"] = [f"photos/{f}" for f in own]
            rows.append(d)
    with open(os.path.join(out_dir, "lots.json"), "w", encoding="utf-8") as fh:
        json.dump(rows, fh, ensure_ascii=False, separators=(",", ":"))
    removed = photos.prune(ids)
    if removed:
        logging.getLogger("knockdown").info("photos: pruned %d for past lots", removed)
    meta_path = os.path.join(out_dir, "meta.json")
    try:  # lots first seen after the previous refresh are "new" in the app
        with open(meta_path, encoding="utf-8") as fh:
            previous = json.load(fh).get("updated_at")
    except (OSError, ValueError):
        previous = None
    with open(meta_path, "w", encoding="utf-8") as fh:
        json.dump({"updated_at": db.now(), "previous_updated_at": previous, "lots": len(rows)}, fh)
    return len(rows)


if __name__ == "__main__":
    main()

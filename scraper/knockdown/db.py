"""SQLite store, multi-source. The same schema is mirrored to Cloudflare D1 (api/schema.sql)."""
import json
import sqlite3
from datetime import date, datetime, timedelta, timezone

LOT_COLS = ["id", "source", "code", "institution", "type", "type_group", "province", "canton", "parish", "address",
            "auction_date", "doc_deadline", "visit_date", "hearing_date", "bids_end", "appraisal", "base_value",
            "base_pct", "round", "instalments_ok", "office", "case_number", "description", "photo_url",
            "source_url", "first_seen", "last_seen", "gallery"]

SCHEMA = """
CREATE TABLE IF NOT EXISTS lots (
  id TEXT PRIMARY KEY, source TEXT NOT NULL, code TEXT NOT NULL, institution TEXT, type TEXT, type_group TEXT,
  province TEXT, canton TEXT, parish TEXT, address TEXT, auction_date TEXT, doc_deadline TEXT, visit_date TEXT,
  hearing_date TEXT, bids_end TEXT, appraisal REAL, base_value REAL, base_pct INTEGER, round TEXT,
  instalments_ok INTEGER, office TEXT, case_number TEXT, description TEXT, photo_url TEXT, source_url TEXT,
  first_seen TEXT, last_seen TEXT, gallery TEXT
);
CREATE INDEX IF NOT EXISTS ix_lots_date ON lots(auction_date);
CREATE INDEX IF NOT EXISTS ix_lots_case ON lots(case_number);
CREATE TABLE IF NOT EXISTS features (id TEXT PRIMARY KEY, data TEXT, source TEXT, updated_at TEXT);
CREATE TABLE IF NOT EXISTS analysis (
  id TEXT PRIMARY KEY, score REAL, verdict TEXT, suggested_bid REAL, max_bid REAL, deposit REAL,
  deposit_instalments REAL, market_value_est REAL, market_basis TEXT, est_total_cost REAL, est_profit REAL,
  ppm2 REAL, peer_median_ppm2 REAL, peer_value REAL, land_m2 REAL, built_m2 REAL, flags TEXT, positives TEXT,
  why TEXT, summary TEXT, needs_lawyer INTEGER, times_listed INTEGER, border_zone TEXT,
  repairs REAL, possession_cost REAL, premium_pct REAL, year INTEGER, km INTEGER, make TEXT, model TEXT, computed_at TEXT
);
CREATE TABLE IF NOT EXISTS scrape_runs (
  id INTEGER PRIMARY KEY AUTOINCREMENT, ts TEXT NOT NULL, source TEXT NOT NULL,
  fetched INTEGER, upcoming INTEGER, status TEXT NOT NULL, detail TEXT
);
"""


def now():
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def today_ec() -> date:
    """Current calendar date in Ecuador (UTC-5), matching app/ and api/."""
    return (datetime.now(timezone.utc) - timedelta(hours=5)).date()


def connect(path="remates.db"):
    con = sqlite3.connect(path)
    con.row_factory = sqlite3.Row
    _migrate_v1(con)
    if "gallery" not in [r[1] for r in con.execute("PRAGMA table_info(lots)")] and \
            con.execute("SELECT 1 FROM sqlite_master WHERE name='lots'").fetchone():
        con.execute("ALTER TABLE lots ADD COLUMN gallery TEXT")  # JSON list of photo URLs, where a portal has several
    con.executescript(SCHEMA)
    an_cols = [r[1] for r in con.execute("PRAGMA table_info(analysis)")]
    if "premium_pct" not in an_cols or "year" not in an_cols:
        con.execute("DROP TABLE analysis")  # derived data: rebuilt by every `analyze`
        con.executescript(SCHEMA)
    return con


def _migrate_v1(con):
    """v1 had judicial-only `lots` + `details` + `features(code)`. Fold them into the multi-source schema."""
    cols = [r[1] for r in con.execute("PRAGMA table_info(lots)")]
    if not cols or "source" in cols:
        return
    con.executescript("ALTER TABLE lots RENAME TO lots_v1; ALTER TABLE features RENAME TO features_v1;")
    con.executescript(SCHEMA)
    has_details = con.execute("SELECT 1 FROM sqlite_master WHERE name='details'").fetchone()
    q = """SELECT l.*, d.court, d.sector, d.case_number, d.bids_end, d.description FROM lots_v1 l
           LEFT JOIN details d USING(code)""" if has_details else "SELECT * FROM lots_v1"
    from .sources.common import type_group
    for r in con.execute(q).fetchall():
        r = dict(r)
        con.execute(f"INSERT OR REPLACE INTO lots ({','.join(LOT_COLS)}) VALUES ({','.join('?' * len(LOT_COLS))})", [
            "judicial:" + r["code"], "judicial", r["code"], "Función Judicial", r["type"], type_group(r["type"]),
            r["province"], r["canton"], r.get("sector"), None, r["auction_date"], None, None, None, r.get("bids_end"),
            r["appraisal"], r["base_value"], r["base_pct"], r["round"], None, r.get("court"), r.get("case_number"),
            r.get("description"), None, "https://remates.funcionjudicial.gob.ec/rematesjudiciales-web/pages/public/filtrando0.jsf",
            r["first_seen"], r["last_seen"], None])
    con.execute("INSERT OR REPLACE INTO features SELECT 'judicial:'||code, data, source, updated_at FROM features_v1")
    con.executescript("DROP TABLE lots_v1; DROP TABLE features_v1; DROP TABLE IF EXISTS details;")
    con.commit()


def upsert_lots(con, rows: list[dict]):
    """Insert new lots; on conflict refresh listing fields always and detail fields only when provided."""
    from .sources.common import norm_province, type_group
    ts = now()
    for r in rows:
        r = {**r}
        r["id"] = f"{r['source']}:{r['code']}"
        if r.get("province"):
            r["province"] = norm_province(r["province"])
        r.setdefault("type_group", type_group(r.get("type")))
        r["first_seen"] = ts
        r["last_seen"] = ts
        if isinstance(r.get("instalments_ok"), bool):
            r["instalments_ok"] = int(r["instalments_ok"])
        vals = [r.get(c) for c in LOT_COLS]
        # Never overwrite an existing non-null field with NULL or empty string when a portal parse glitches
        sets = ", ".join(
            f"{c}=excluded.{c}" if c == "last_seen" else f"{c}=COALESCE(NULLIF(excluded.{c}, ''), lots.{c})"
            for c in LOT_COLS if c not in ("id", "first_seen"))
        con.execute(f"INSERT INTO lots ({','.join(LOT_COLS)}) VALUES ({','.join('?' * len(LOT_COLS))}) "
                    f"ON CONFLICT(id) DO UPDATE SET {sets}", vals)
    con.commit()


def update_details(con, details: dict[str, dict]):
    for lot_id, d in details.items():
        sets = {k: v for k, v in d.items() if k in LOT_COLS and v is not None}
        if sets:
            con.execute(f"UPDATE lots SET {', '.join(f'{k}=?' for k in sets)} WHERE id=?", [*sets.values(), lot_id])
    con.commit()


def upsert_features(con, feats: dict):
    ts = now()
    for lot_id, f in feats.items():
        con.execute("INSERT OR REPLACE INTO features VALUES (?,?,?,?)",
                    (lot_id, json.dumps(f, ensure_ascii=False), f.get("source"), ts))
    con.commit()


def judicial_missing_details(con, date_from=None) -> list[str]:
    q = "SELECT code FROM lots WHERE source='judicial' AND (description IS NULL OR description='')"
    args = []
    if date_from:
        q += " AND auction_date >= ?"
        args.append(date_from)
    return [r[0] for r in con.execute(q + " ORDER BY auction_date", args)]


def missing_features(con, llm=False) -> list[dict]:
    q = """SELECT l.*, l.parish AS sector FROM lots l LEFT JOIN features f USING(id)
           WHERE f.id IS NULL
              OR (l.source = 'judicial' AND f.source = 'heuristic' AND COALESCE(json_extract(f.data, '$.v'), 1) < ?)""" + (" OR f.source != 'llm'" if llm else "")
    from .enrich import HEURISTIC_VERSION
    return [dict(r) for r in con.execute(q, (HEURISTIC_VERSION,))]


def all_lots(con) -> list[dict]:
    out = []
    for r in con.execute("SELECT l.*, f.data AS features FROM lots l LEFT JOIN features f USING(id)"):
        r = dict(r)
        r["features"] = json.loads(r["features"]) if r["features"] else {}
        out.append(r)
    return out


def prior_rounds(con):
    """(source, case_number, appraisal) -> times listed: the same property re-listed means it went unsold."""
    return {(r[0], r[1], r[2]): r[3] for r in con.execute(
        """SELECT source, case_number, CAST(ROUND(appraisal) AS INTEGER), COUNT(*) FROM lots
           WHERE case_number IS NOT NULL GROUP BY 1, 2, 3""")}


ANALYSIS_COLS = ["id", "score", "verdict", "suggested_bid", "max_bid", "deposit_10pct", "deposit_15pct_instalments",
                 "market_value_est", "market_basis", "est_total_cost", "est_profit", "ppm2", "peer_median_ppm2",
                 "peer_value", "land_m2", "built_m2", "flags", "positives", "why", "summary", "needs_lawyer",
                 "times_listed", "border_zone", "repairs", "possession_cost", "premium_pct", "year", "km", "make", "model"]


def record_run(con, source: str, fetched: int | None, upcoming: int | None, status: str, detail: str | None = None):
    con.execute(
        "INSERT INTO scrape_runs (ts, source, fetched, upcoming, status, detail) VALUES (?,?,?,?,?,?)",
        (now(), source, fetched, upcoming, status, detail),
    )
    con.commit()


def save_analysis(con, lots: list[dict]):
    from . import vehicles
    ts = now()
    con.execute("DELETE FROM analysis")
    for l in lots:
        f = l.get("features") or {}
        veh = vehicles.details(l.get("description")) if l.get("type_group") == "vehicle" else {}
        row = {**l, "land_m2": f.get("land_m2"), "built_m2": f.get("built_m2"),
               "positives": ", ".join(f.get("positives", [])), "summary": f.get("summary"),
               "needs_lawyer": int(bool(l.get("needs_lawyer"))),
               "year": veh.get("year"), "km": veh.get("km"), "make": veh.get("make"), "model": veh.get("model")}
        con.execute(f"INSERT INTO analysis VALUES ({','.join('?' * (len(ANALYSIS_COLS) + 1))})",
                    [row.get(c) for c in ANALYSIS_COLS] + [ts])
    con.commit()

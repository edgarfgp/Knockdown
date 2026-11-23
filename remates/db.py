import json
import sqlite3
from datetime import datetime, timezone

SCHEMA = """
CREATE TABLE IF NOT EXISTS lots (
  code TEXT PRIMARY KEY, auction_date TEXT, province TEXT, canton TEXT, type TEXT,
  n_items INTEGER, round TEXT, appraisal REAL, base_value REAL, base_pct INTEGER,
  first_seen TEXT, last_seen TEXT
);
CREATE TABLE IF NOT EXISTS details (
  code TEXT PRIMARY KEY, court TEXT, location TEXT, sector TEXT, case_number TEXT,
  bids_start TEXT, bids_end TEXT, description TEXT, fetched_at TEXT
);
CREATE TABLE IF NOT EXISTS features (code TEXT PRIMARY KEY, data TEXT, source TEXT, updated_at TEXT);
CREATE INDEX IF NOT EXISTS ix_lots_date ON lots(auction_date);
CREATE INDEX IF NOT EXISTS ix_details_case ON details(case_number);
"""


def now():
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def connect(path="remates.db"):
    con = sqlite3.connect(path)
    con.row_factory = sqlite3.Row
    con.executescript(SCHEMA)
    return con


def upsert_lots(con, rows):
    ts = now()
    for r in rows:
        con.execute(
            """INSERT INTO lots VALUES (:code,:auction_date,:province,:canton,:type,:n_items,:round,
                 :appraisal,:base_value,:base_pct,:ts,:ts)
               ON CONFLICT(code) DO UPDATE SET auction_date=excluded.auction_date, round=excluded.round,
                 appraisal=excluded.appraisal, base_value=excluded.base_value, base_pct=excluded.base_pct,
                 last_seen=excluded.last_seen""", {**r, "ts": ts})
    con.commit()


def upsert_details(con, details: dict):
    ts = now()
    for code, d in details.items():
        con.execute("INSERT OR REPLACE INTO details VALUES (?,?,?,?,?,?,?,?,?)",
                    (code, d.get("court"), d.get("location"), d.get("sector"), d.get("case_number"),
                     d.get("bids_start"), d.get("bids_end"), d.get("description"), ts))
    con.commit()


def upsert_features(con, feats: dict):
    ts = now()
    for code, f in feats.items():
        con.execute("INSERT OR REPLACE INTO features VALUES (?,?,?,?)",
                    (code, json.dumps(f, ensure_ascii=False), f.get("source"), ts))
    con.commit()


def codes_missing_details(con, date_from=None):
    q = "SELECT l.code FROM lots l LEFT JOIN details d USING(code) WHERE d.code IS NULL"
    args = []
    if date_from:
        q += " AND l.auction_date >= ?"
        args.append(date_from)
    return [r[0] for r in con.execute(q + " ORDER BY l.auction_date", args)]


def codes_missing_features(con, llm=False):
    q = """SELECT l.*, d.sector, d.description FROM lots l JOIN details d USING(code)
           LEFT JOIN features f USING(code) WHERE f.code IS NULL"""
    if llm:
        q += " OR f.source != 'llm'"
    return [dict(r) for r in con.execute(q)]


def all_lots(con):
    rows = con.execute("""SELECT l.*, d.court, d.sector, d.case_number, d.bids_end, d.description, f.data AS features
                          FROM lots l LEFT JOIN details d USING(code) LEFT JOIN features f USING(code)""")
    out = []
    for r in rows:
        r = dict(r)
        r["features"] = json.loads(r["features"]) if r["features"] else {}
        out.append(r)
    return out


def prior_rounds(con):
    """(case_number, appraisal) -> number of auction codes: same property re-listed = unsold before."""
    return {(r[0], r[1]): r[2] for r in con.execute(
        """SELECT d.case_number, CAST(ROUND(l.appraisal) AS INTEGER), COUNT(*) FROM details d JOIN lots l USING(code)
           WHERE d.case_number IS NOT NULL GROUP BY 1, 2""")}

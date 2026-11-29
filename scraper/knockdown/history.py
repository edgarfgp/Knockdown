"""Sell-through history from our own refreshes: which lots came back for another round (unsold).

The portals don't publish results and the court case search sits behind a captcha, so we infer outcomes:
a lot whose hearing has passed either reappears in a later round (went unsold) or doesn't (sold or withdrawn).
"""
from datetime import date, timedelta

from .score import group
from .sources.common import norm_province


def _g(lot):
    return lot.get("type_group") or group(lot.get("type"))

NOT_BACK_DAYS = 45  # a failed round is usually re-listed within weeks; after this we count it as "not back"
MIN_OUTCOMES = 10   # below this a group's unsold rate is too noisy to use in scoring
FIRST = {"primer señalamiento", "primero", ""}


def _later_round(lot, others):
    """Another listing of the same property with a later hearing date."""
    return any(o["id"] != lot["id"] and (o["auction_date"] or "") > (lot["auction_date"] or "")
               and _g(o) == _g(lot) and o["canton"] == lot["canton"] for o in others)


def stats(con, today: date | None = None) -> dict:
    today = today or date.today()
    rows = [dict(r) for r in con.execute(
        "SELECT id, source, case_number, type, type_group, province, canton, round, auction_date, first_seen FROM lots WHERE auction_date IS NOT NULL")]
    by_case: dict[tuple, list] = {}
    for r in rows:
        if r["case_number"]:
            by_case.setdefault((r["source"], r["case_number"].lstrip("0")), []).append(r)
    cut = (today - timedelta(days=NOT_BACK_DAYS)).isoformat()
    groups: dict[tuple, dict] = {}

    def bump(key, field):
        g = groups.setdefault(key, {"listed": 0, "repeat": 0, "unsold": 0, "not_back": 0})
        g[field] += 1

    for r in rows:
        g = _g(r)
        keys = [(g, norm_province(r["province"])), (g, None)]
        if r["auction_date"] >= today.isoformat():
            for k in keys:
                bump(k, "listed")
                if (r["round"] or "").lower() not in FIRST:
                    bump(k, "repeat")  # already failed at least one round
            continue
        if not r["case_number"]:
            continue  # CFN has no case number: can't match rounds
        if _later_round(r, by_case.get((r["source"], r["case_number"].lstrip("0")), [])):
            for k in keys:
                bump(k, "unsold")
        elif r["auction_date"] <= cut:
            for k in keys:
                bump(k, "not_back")
    out = []
    for (g, prov), v in groups.items():
        n = v["unsold"] + v["not_back"]
        out.append({"type_group": g, "province": prov, **v, "outcomes": n,
                    "unsold_pct": round(100 * v["unsold"] / n) if n else None})
    return {"since": min((r["first_seen"][:10] for r in rows if r["first_seen"]), default=None), "not_back_days": NOT_BACK_DAYS,
            "min_outcomes": MIN_OUTCOMES, "groups": out}


def unsold_rate(st: dict, lot) -> tuple[float | None, int]:
    """Share of similar lots (same type, same province, else nationwide) that came back unsold."""
    idx = {(g["type_group"], g["province"]): g for g in st.get("groups", [])}
    for key in ((_g(lot), norm_province(lot.get("province"))), (_g(lot), None)):
        g = idx.get(key)
        if g and g["outcomes"] >= MIN_OUTCOMES:
            return g["unsold"] / g["outcomes"], g["outcomes"]
    return None, 0

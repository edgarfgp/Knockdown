"""Deal scoring. Comparables come from the auction dataset itself (appraisals), not market listings."""
from statistics import median

from . import history, vehicles

BUILT_TYPES = {"casa", "departamento", "edificio", "local comercial", "local", "oficina", "bodega", "galpón"}
TYPE_PTS = [("derechos", 3), ("casa", 15), ("departamento", 15), ("edificio", 14), ("local", 14), ("oficina", 13),
            ("terreno", 12), ("lote", 12), ("finca", 10), ("hacienda", 10), ("terrestre", 8), ("moto", 6)]
FLAG_PENALTY = {"fractional_rights": 15, "invasion": 15, "legal_issues": 12, "occupied": 10,
                "steep_or_risky_terrain": 5, "poor_condition": 5, "no_basic_services": 5, "no_access": 5}


def group(t: str | None) -> str:
    t = (t or "").lower()
    if "derechos" in t:
        return "derechos"
    if any(k in t for k in ("casa", "departamento", "edificio", "local", "oficina", "bodega")):
        return "built"
    if any(k in t for k in ("terreno", "lote", "solar")):
        return "land"
    if any(k in t for k in ("finca", "hacienda", "rural", "quinta")):
        return "rural"
    if any(k in t for k in ("terrestre", "moto", "vehículo", "vehiculo")):
        return "vehicle"
    return "other"


def lot_group(lot) -> str:
    """group() plus size: big 'terreno' lots are rural land, not urban plots."""
    g = group(lot["type"])
    land = (lot.get("features") or {}).get("land_m2") or 0
    if g == "land" and land > 10000:
        return "rural"
    if g == "built" and land > 3000 and not (lot.get("features") or {}).get("built_m2"):
        return "rural"  # a house on a big plot, priced per land m2, is a rural property
    return g


def area(lot) -> tuple[float | None, str]:
    """(area, basis). Built properties use built m2 when known, else land m2; peers are matched on basis."""
    f = lot.get("features") or {}
    basis = "built" if group(lot["type"]) == "built" and f.get("built_m2") else "land"
    a = f.get("built_m2") if basis == "built" else f.get("land_m2")
    if not a or a <= 0:
        return None, basis
    if f.get("share_pct"):
        a *= f["share_pct"] / 100
    return a, basis


def ppm2(lot):
    a, _ = area(lot)
    return lot["base_value"] / a if a and lot.get("base_value") else None


def _peer_median(table, g, l, min_n=4):
    for key in ((g, l["province"], l["canton"]), (g, l["province"]), (g,)):
        if len(table.get(key, [])) >= min_n:
            return median(table[key])
    return None


def score_all(lots: list[dict], reauctions: dict | None = None, market: dict | None = None) -> list[dict]:
    reauctions = reauctions or {}
    peers: dict[tuple, list[float]] = {}
    appr_peers: dict[tuple, list[float]] = {}  # appraisal $/m2, used for market-value estimates
    for l in lots:
        p = ppm2(l)
        if p:
            g = (lot_group(l), area(l)[1])
            a = area(l)[0]
            for key in ((g, l["province"], l["canton"]), (g, l["province"]), (g,)):
                peers.setdefault(key, []).append(p)
                if l.get("appraisal"):
                    appr_peers.setdefault(key, []).append(l["appraisal"] / a)

    for l in lots:
        f = l.get("features") or {}
        g, p = (lot_group(l), area(l)[1]), ppm2(l)
        why = []
        pts_disc = min(25.0, (100 - (l.get("base_pct") or 100)) * 1.0)
        if pts_disc:
            why.append(f"base {l['base_pct']}% of appraisal")

        # no stated size = no $/m2 check: score it below a lot that passed one at par (15)
        pts_val, med = (10.0 if area(l)[0] or g[0] == "vehicle" else 5.0), None  # vehicles have no size to check
        if p:
            for key in ((g, l["province"], l["canton"]), (g, l["province"]), (g,)):
                if len(peers.get(key, [])) >= 4:
                    med = median(peers[key])
                    break
            if med:
                ratio = med / p
                pts_val = max(0.0, min(35.0, 15 + (ratio - 1) * 25))
                if ratio >= 1.3:
                    why.append(f"${p:,.0f}/m2 vs peer median ${med:,.0f}/m2")

        if g[0] == "vehicle":  # no $/m2 for vehicles: value comes from age and mileage
            v = vehicles.details(l.get("description"))
            pts_val, note = vehicles.score_pts(v["year"], v["km"])
            if note:
                why.append(note)
        t = (l["type"] or "").lower()
        pts_type = next((v for k, v in TYPE_PTS if k in t), 5)
        pts_llm = f["llm_score"] * 2.5 if f.get("llm_score") is not None else 12.5
        pen = sum(FLAG_PENALTY.get(x, 3) for x in f.get("red_flags", []))
        bonus = min(6, 2 * len(f.get("positives", [])))
        n_rounds = reauctions.get((l.get("source"), l.get("case_number"), round(l.get("appraisal") or 0)), 1)
        l["times_listed"] = n_rounds
        if n_rounds > 1:
            why.append(f"same property listed {n_rounds}x (went unsold)")
            bonus += 3
        rate, n = history.unsold_rate(market or {}, l)  # our own sell-through record, once there's enough of it
        l["market_unsold_pct"] = round(rate * 100) if rate is not None else None
        if rate is not None and rate >= 0.6:
            why.append(f"{rate:.0%} of similar lots came back for another round ({n} tracked)")
            bonus += 3
        elif rate is not None and rate <= 0.2:
            why.append(f"similar lots usually sell: {rate:.0%} came back ({n} tracked)")
            pen += 3

        am = _peer_median(appr_peers, g, l) if p else None
        l["peer_value"] = round(am * area(l)[0], 2) if am else None
        l["ppm2"] = round(p, 2) if p else None
        l["peer_median_ppm2"] = round(med, 2) if med else None
        l["score"] = round(max(0.0, min(100.0, pts_disc + pts_val + pts_type + pts_llm + bonus - pen)), 1)
        l["why"] = "; ".join(why)
        l["flags"] = ", ".join(f.get("red_flags", []))
    return sorted(lots, key=lambda x: x["score"], reverse=True)

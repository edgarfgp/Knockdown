"""Bid calculator for Ecuadorian judicial auctions (remates en línea, COGEP arts. 399-401).

Legal rules encoded:
  - 1st and 2nd señalamiento: no bid below 100% of the appraisal (art. 400). From the 3rd on, the
    portal publishes a lower base (usually 75%). The portal's "avalúo calculado" is that legal minimum.
  - Online bids need a deposit of 10% of the bid, or 15% if the bid pays in instalments (art. 399).
  - Sealed bids are taken from 00:00 to 23:59 on the auction day, and the highest qualified bid wins.

Economic model (all assumptions live in CONFIG and can be overridden in config.json):
  max_bid = (market_value * (1 - target_margin) - repairs - possession_cost) / (1 + closing_costs_pct)
  suggested = min(max_bid, legal_min * (1 + competition_premium)), rounded up to an odd amount
"""
import json
import math
import os

from . import vehicles

CONFIG = {
    "target_margin": 0.20,          # profit you want vs market value after all costs
    "closing_costs_pct": 0.04,      # alcabala ~1%, registro, legal fees, notary, pending predial
    "vehicle_closing_costs_pct": 0.02,  # vehicles: transfer tax 1%, matrícula, lawyer
    "market_factor": 1.0,           # market value / judicial appraisal; raise if appraisals run low
    "market_ppm2": {},              # optional {"LOJA/LOJA/built": 650, "PICHINCHA/QUITO/land": 180}
    "repairs_pct": {"poor": 0.15, "ruin": 0.35, "fair": 0.05},
    "occupied_cost_pct": 0.08,      # eviction / possession time and legal costs
    "risky_flags_margin_add": 0.10, # extra margin for fractional rights, invasion, legal issues
    "premium_by_round": {"primer": 0.05, "segundo": 0.03, "otro": 0.015, "tercer": 0.015},
    "hot_score": 80,                # high-score lots attract more bidders
    "hot_premium_add": 0.02,
    "unsold_before_premium_cut": 0.5,
    "deposit_pct": 0.10,
    "deposit_pct_instalments": 0.15,
}
RISKY = {"fractional_rights", "invasion", "legal_issues"}


def load_config(path="config.json") -> dict:
    cfg = json.loads(json.dumps(CONFIG))
    if os.path.exists(path):
        with open(path, encoding="utf-8") as fh:
            cfg.update(json.load(fh))
    return cfg


def _round_up_odd(x: float) -> float:
    """Round up to the next $10 then add $7 so you beat bidders who use round numbers."""
    return math.ceil(x / 10) * 10 + 7


def market_value(lot: dict, cfg: dict) -> tuple[float, str]:
    f = lot.get("features") or {}
    basis = "built" if f.get("built_m2") else "land"
    area = f.get("built_m2") or f.get("land_m2")
    if area and f.get("share_pct"):
        area *= f["share_pct"] / 100
    for key in (f"{lot['province']}/{lot['canton']}/{basis}", f"{lot['province']}/{basis}"):
        if area and key in cfg["market_ppm2"]:
            return cfg["market_ppm2"][key] * area, f"market ${cfg['market_ppm2'][key]}/m2 x {area:,.0f} m2"
    own = (lot.get("appraisal") or 0) * cfg["market_factor"]
    peer = lot.get("peer_value")
    if peer and own:  # shrink toward the lot's own appraisal; comparables are noisy
        blended = 0.5 * own + 0.5 * max(0.6 * own, min(peer, 1.5 * own))
        return blended, f"50% appraisal + 50% comparables (${peer:,.0f})"
    return own, f"appraisal x {cfg['market_factor']}"


def _is_vehicle(lot: dict) -> bool:
    from .score import lot_group
    return lot_group(lot) == "vehicle"


def calc(lot: dict, cfg: dict) -> dict:
    f = lot.get("features") or {}
    flags = set(f.get("red_flags", []))
    legal_min = lot.get("base_value") or lot.get("appraisal") or 0
    mv, mv_src = market_value(lot, cfg)

    margin = cfg["target_margin"] + (cfg["risky_flags_margin_add"] if flags & RISKY else 0)
    repairs = mv * cfg["repairs_pct"].get(f.get("condition") or "", 0)
    if not f.get("condition") and "poor_condition" in flags:
        repairs = mv * cfg["repairs_pct"]["poor"]
    if _is_vehicle(lot):
        v = vehicles.details(lot.get("description"))
        pct, _ = vehicles.recon_pct(v["year"], v["km"])
        repairs = max(repairs, mv * pct)  # age and mileage: reconditioning reserve
    possession = mv * cfg["occupied_cost_pct"] if flags & {"occupied", "invasion"} else 0
    closing = cfg["vehicle_closing_costs_pct"] if _is_vehicle(lot) else cfg["closing_costs_pct"]
    max_bid = (mv * (1 - margin) - repairs - possession) / (1 + closing)

    rnd = (lot.get("round") or "").lower()
    premium = next((v for k, v in cfg["premium_by_round"].items() if k in rnd), 0.02)
    if (lot.get("score") or 0) >= cfg["hot_score"]:
        premium += cfg["hot_premium_add"]
    mkt = lot.get("market_unsold_pct")
    if (lot.get("times_listed") or 1) > 1 or (mkt is not None and mkt >= 60):
        premium *= cfg["unsold_before_premium_cut"]  # little competition expected
    elif mkt is not None and mkt <= 20:
        premium += cfg["hot_premium_add"]  # similar lots usually sell: expect rival bids
    target = _round_up_odd(legal_min * (1 + premium))

    if max_bid < legal_min:
        verdict, suggested = "PASS", None
    elif target <= max_bid:
        verdict, suggested = "BID", target
    else:
        verdict, suggested = "BID (thin)", _round_up_odd(legal_min)
        if suggested > max_bid:
            suggested = math.ceil(legal_min)
    total_cost = suggested * (1 + closing) + repairs + possession if suggested else None
    return {
        "legal_min_bid": round(legal_min, 2),
        "market_value_est": round(mv, 2),
        "market_basis": mv_src,
        "max_bid": round(max_bid, 2),
        "suggested_bid": suggested,
        "deposit_10pct": round(suggested * cfg["deposit_pct"], 2) if suggested else None,
        "deposit_15pct_instalments": round(suggested * cfg["deposit_pct_instalments"], 2) if suggested else None,
        "est_total_cost": round(total_cost, 2) if total_cost else None,
        "est_profit": round(mv - total_cost, 2) if total_cost else None,
        "verdict": verdict,
        "needs_lawyer": bool(flags & RISKY),
        # inputs the app needs to re-run this calculation with your own margin and costs
        "repairs": round(repairs, 2),
        "possession_cost": round(possession, 2),
        "premium_pct": round(premium * 100, 2),
    }


def apply(lots: list[dict], cfg: dict | None = None) -> list[dict]:
    cfg = cfg or load_config()
    for l in lots:
        l.update(calc(l, cfg))
    return lots

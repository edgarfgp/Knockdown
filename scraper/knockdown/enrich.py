"""Turn free-text appraisal descriptions into structured features.

Uses Claude (tool use) when ANTHROPIC_API_KEY is set, regex heuristics otherwise.
"""
import json
import logging
import os
import re
from concurrent.futures import ThreadPoolExecutor

log = logging.getLogger("knockdown.enrich")
MODEL = os.getenv("REMATES_MODEL", "claude-sonnet-5-5")

RED_FLAGS = {
    "occupied": r"ocupad|habitad[oa] por|arrendad|inquilin",
    "invasion": r"invasi|posesionari",
    "fractional_rights": r"derechos y acciones|cuota|porcentaje de|alícuota",
    "steep_or_risky_terrain": r"pendiente|escarpad|escarbad|deslizamiento|inundab|quebrada|riesgo",
    "poor_condition": r"deterior|mal estado|regular estado|estado regular|inconclus|abandonad|ruina",
    "legal_issues": r"prohibici|gravamen|hipoteca|litigio|embargo previo|sin escritura|irregular(?:idad)? legal",
    "no_basic_services": r"no cuenta con (?:servicios|agua|luz|alcantarillado)|sin servicios",
    "no_access": r"sin acceso|acceso difícil|camino de herradura",
}
POSITIVES = {
    "basic_services": r"agua potable|alcantarillado|energía eléctrica",
    "paved_access": r"asfalt|adoquin|pavimentad|hormig[oó]n",
    "central_location": r"centro (?:de la ciudad|urbano|económico)|zona comercial|consolidad",
    "commercial_potential": r"comercial|local",
}

_AREA = r"(?<![\d.,])(\d+(?:[.,]\d+)*)\s*(m2|m²|mts2|metros cuadrados|ha\b|hect[aá]reas)"


def _to_float(s: str) -> float:
    s = s.strip()
    if "," in s and "." in s:  # both: the last one is the decimal separator
        s = s.replace(".", "").replace(",", ".") if s.rfind(",") > s.rfind(".") else s.replace(",", "")
    elif "," in s:  # Ecuadorian texts mostly use comma decimals: 127,00 / 1.234,5
        s = s.replace(",", "") if re.fullmatch(r"\d{1,3}(,\d{3})+", s) else s.replace(",", ".")
    elif re.fullmatch(r"\d{1,3}(\.\d{3})+", s):
        s = s.replace(".", "")
    if s.count(".") > 1:  # malformed like 2.022.74: last dot is the decimal point
        head, _, tail = s.rpartition(".")
        s = head.replace(".", "") + "." + tail
    try:
        return float(s)
    except ValueError:
        return 0.0


def _area_near(text: str, keys: str, skip: str | None = None) -> float | None:
    for m in re.finditer(keys, text):
        if skip and re.search(skip, text[m.start(): m.end() + 25]):
            continue
        window = text[m.end(): m.end() + 120]
        a = re.search(_AREA, window)
        if a:
            v = _to_float(a.group(1))
            return v * 10000 if a.group(2).startswith(("ha", "hect")) else v
    return None


def heuristic(desc: str | None, lot_type: str | None) -> dict:
    t = (desc or "").lower()
    land = _area_near(t, r"(?:superficie|área|area|extensi[oó]n|cabida)(?: total)?(?: del)?(?: de)?(?: terreno| lote| predio)?",
                      skip=r"constru|edifica|cubierta|útil")
    built = _area_near(t, r"(?:área|area|superficie) (?:total )?(?:de )?(?:construcci[oó]n|construida|edificada|cubierta|útil)")
    if built is None:  # "236,03 metros cuadrados de construcción"
        b = re.search(_AREA + r"\s*(?:de )?(?:construcci[oó]n|construidos|edificad|cubiert)", t)
        if b:
            built = _to_float(b.group(1))
    if land is None:
        a = re.search(_AREA, t)
        if a:
            v = _to_float(a.group(1))
            land = v * 10000 if a.group(2).startswith(("ha", "hect")) else v
    if lot_type and any(k in lot_type.lower() for k in ("departamento", "oficina", "local")) and not built:
        built, land = land, None  # unit areas are floor areas
    share = re.search(r"(\d{1,3}(?:[.,]\d+)?)\s*%\s*(?:de los derechos|de derechos|de las acciones)", t)
    flags = [k for k, rx in RED_FLAGS.items() if re.search(rx, t)]
    if lot_type and "derechos" in lot_type.lower() and "fractional_rights" not in flags:
        flags.append("fractional_rights")
    return {
        "land_m2": land, "built_m2": built,
        "share_pct": _to_float(share.group(1)) if share else None,
        "red_flags": flags,
        "positives": [k for k, rx in POSITIVES.items() if re.search(rx, t)],
        "llm_score": None, "summary": None, "source": "heuristic",
    }


TOOL = {
    "name": "record_lot",
    "description": "Record structured facts about a judicial-auction lot in Ecuador, taken from the appraisal text.",
    "input_schema": {
        "type": "object",
        "properties": {
            "land_m2": {"type": ["number", "null"], "description": "Land area in m2 (convert hectares). Null if not stated."},
            "built_m2": {"type": ["number", "null"], "description": "Built/construction area in m2. Null if none or not stated."},
            "share_pct": {"type": ["number", "null"], "description": "If only a share (derechos y acciones) is auctioned, the % share. Else null."},
            "parish": {"type": ["string", "null"]},
            "use": {"type": "string", "enum": ["residential", "commercial", "agricultural", "mixed", "land", "vehicle", "machinery", "other"]},
            "condition": {"type": "string", "enum": ["new", "good", "fair", "poor", "ruin", "n/a", "unknown"]},
            "red_flags": {"type": "array", "items": {"type": "string", "enum": list(RED_FLAGS)}},
            "positives": {"type": "array", "items": {"type": "string", "enum": list(POSITIVES)}},
            "llm_score": {"type": "integer", "minimum": 0, "maximum": 10,
                          "description": "Investment attractiveness for a buyer who wants to resell or rent, given price, location and risks."},
            "summary": {"type": "string", "description": "One sentence in English: what it is, where, and the main upside or risk."},
        },
        "required": ["use", "condition", "red_flags", "positives", "llm_score", "summary"],
    },
}


def _llm_one(client, lot: dict) -> dict:
    prompt = (
        f"Lot {lot['code']} ({lot.get('source')}) | type: {lot.get('type')} | {lot.get('province')}, {lot.get('canton')} | "
        f"sector: {lot.get('sector')} | appraisal USD {lot.get('appraisal')} | base USD {lot.get('base_value')} "
        f"({lot.get('base_pct')}%) | round: {lot.get('round')}\n\nAppraisal text:\n{(lot.get('description') or '')[:6000]}"
    )
    msg = client.messages.create(
        model=MODEL, max_tokens=800, tools=[TOOL], tool_choice={"type": "tool", "name": "record_lot"},
        messages=[{"role": "user", "content": prompt}],
    )
    data = next(b.input for b in msg.content if b.type == "tool_use")
    data["source"] = "llm"
    return data


def enrich(lots: list[dict], use_llm: bool | None = None, workers=4) -> dict[str, dict]:
    if use_llm is None:
        use_llm = bool(os.getenv("ANTHROPIC_API_KEY"))
    out = {}
    for l in lots:
        h = heuristic(l.get("description"), l.get("type"))
        if l.get("built_m2") and not h.get("built_m2"):  # area published as a structured field (BIESS)
            h["built_m2"] = l["built_m2"]
        out[l["id"]] = h
    if not use_llm:
        return out
    import anthropic
    client = anthropic.Anthropic()

    def job(lot):
        try:
            return lot["id"], _llm_one(client, lot)
        except Exception as e:  # noqa: BLE001
            log.warning("LLM failed for %s: %s", lot["id"], str(e)[:120])
            return lot["id"], None

    with ThreadPoolExecutor(workers) as ex:
        for code, data in ex.map(job, [l for l in lots if l.get("description")]):
            if data:
                base = out[code]
                # keep heuristic numbers when the model left them empty
                for k in ("land_m2", "built_m2", "share_pct"):
                    if data.get(k) is None:
                        data[k] = base.get(k)
                out[code] = data
    return out


def dumps(d: dict) -> str:
    return json.dumps(d, ensure_ascii=False)

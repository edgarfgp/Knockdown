"""Turn free-text appraisal descriptions into structured features.

Uses Claude (tool use) when ANTHROPIC_API_KEY is set, regex heuristics otherwise.
"""
import json
import logging
import os
import re
from concurrent.futures import ThreadPoolExecutor

log = logging.getLogger("knockdown.enrich")
MODEL = os.getenv("REMATES_MODEL", "claude-sonnet-4-5")

RED_FLAGS = {
    "occupied": r"(?<!des)\bocupad|\bhabitad[oa] por|\barrendad|\binquilin",
    "invasion": r"\binvasi|\bposesionari",
    "fractional_rights": r"derechos y acciones|\bcuota\b|porcentaje de|al[ií]cuota",
    "steep_or_risky_terrain": r"pendiente|escarpad|escarbad|deslizamiento|inundab|quebrada|riesgo",
    "poor_condition": r"deterior|mal estado|regular estado|estado regular|inconclus|abandonad|ruina",
    "legal_issues": r"prohibici|gravamen|hipoteca|litigio|embargo previo|sin escritura|irregular(?:idad)? legal",
    "no_basic_services": r"no cuenta con (?:servicios|agua|luz|alcantarillado)|sin servicios",
    "no_access": r"sin acceso|acceso dif[ií]cil|camino de herradura",
}
_NEGATED_BEFORE = {
    "occupied": re.compile(r"(?:no\s+(?:se\s+encuentra\s+|est[aá]\s+)?|sin\s+)$"),
    "legal_issues": re.compile(r"(?:libre\s+de\s+|sin\s+|no\s+(?:registra|tiene|pesa|presenta)\s+(?:ning[uú]n\s+|ninguna\s+)?|ni\s+)$"),
}
POSITIVES = {
    "basic_services": r"agua potable|alcantarillado|energ[ií]a el[eé]ctrica",
    "paved_access": r"asfalt|adoquin|pavimentad|hormig[oó]n",
    "central_location": r"centro (?:de la ciudad|urbano|econ[oó]mico)|zona comercial|consolidad",
    "commercial_potential": r"\b(?:comercial(?:es)?|local(?:es)?)\b",
}

_AREA = r"(?<![\w.,])(\d+(?:[.,]\d+)*)\s*(m2|m²|mts2|metros cuadrados|ha\b|hect[aá]reas)"
HEURISTIC_VERSION = 4  # bump to re-parse every stored description with the current rules
MAX_PPM2 = 4000  # no property in Ecuador is appraised above ~$4,000/m2: a higher figure means we read the wrong area


def _to_float(s: str, *, dot_thousands: bool = True) -> float:
    s = s.strip()
    if "," in s and "." in s:  # both: the last one is the decimal separator
        s = s.replace(".", "").replace(",", ".") if s.rfind(",") > s.rfind(".") else s.replace(",", "")
    elif "," in s:  # Ecuadorian texts mostly use comma decimals: 127,00 / 1.234,5
        s = s.replace(",", "") if re.fullmatch(r"\d{1,3}(,\d{3})+", s) else s.replace(",", ".")
    elif dot_thousands and re.fullmatch(r"\d{1,3}(\.\d{3})+", s):
        s = s.replace(".", "")
    if s.count(".") > 1:  # malformed like 2.022.74: last dot is the decimal point
        head, _, tail = s.rpartition(".")
        s = head.replace(".", "") + "." + tail
    try:
        return float(s)
    except ValueError:
        return 0.0


def _clean(t: str) -> str:
    t = re.sub(r"(\d)o\s*(m2|m²)", r"\g<1>0 \2", t)  # typed letter o for zero: "157,5om2"
    # boundary descriptions ("arriba: 397,68 m2 con losa...") are the neighbours' areas, not this lot's
    return re.sub(r"(?:arriba|abajo)\s*[:=]?\s*\d[\d.,]*\s*(?:m2|m²|mts2)", " ", t)


def _area(m) -> float:
    is_ha = m.group(2).startswith(("ha", "hect"))
    # Cadastral hectare measurements routinely use 3-decimal dot notation ("2.666 hectáreas" = 26,660 m²)
    v = _to_float(m.group(1), dot_thousands=not is_ha)
    return v * 10000 if is_ha else v


def _area_near(text: str, keys: str, skip: str | None = None) -> float | None:
    for m in re.finditer(keys, text):
        # what the area belongs to is said just before the keyword ("construcción ... área=83 m2")
        before = re.split(r"[;,.:]\s|\d\s*m2", text[max(0, m.start() - 60): m.start()])[-1]
        # ...or right after it, before the number ("área construida 90 m2"), but not past the number
        after = re.match(r"\D{0,30}", text[m.end():]).group(0)
        if skip and (re.search(skip, before) or re.search(skip, m.group(0) + after)):
            continue
        window = text[m.end(): m.end() + 120]
        a = re.search(_AREA, window)
        if a:
            return _area(a)
    return None


def _has_flag(key: str, rx: str, text: str) -> bool:
    neg = _NEGATED_BEFORE.get(key)
    for m in re.finditer(rx, text):
        if neg and neg.search(text[max(0, m.start() - 40): m.start()]):
            continue
        return True
    return False


def heuristic(desc: str | None, lot_type: str | None) -> dict:
    t = _clean((desc or "").lower())
    # the court portal's own summary fields win when present
    sp = re.search(r"area (?:de )?propiedad:\s*(?:area total\s*=?\s*)?" + _AREA, t)
    sc = re.search(r"area (?:de )?construcci[oó]n:\s*" + _AREA, t)
    land = _area_near(t, r"(?:superficie|área|area|extensi[oó]n|cabida)(?: total)?(?: del)?(?: de)?(?: terreno| lote| predio)?",
                      skip=r"constru|edifica|cubierta|útil")
    built = _area_near(t, r"(?:área|area|superficie) (?:total )?(?:de )?(?:construcci[oó]n|construida|edificada|cubierta|útil)")
    # several buildings on one plot, each with its own area: the built area is their sum
    blocks = [_area(b) for b in re.finditer(r"(?:construcci[oó]n|mediagua|edificaci[oó]n)[^;]{0,80}?área\s*[=:]?\s*" + _AREA, t)]
    if len(blocks) >= 2:
        built = round(sum(blocks), 2)
    if built is None:  # "236,03 metros cuadrados de construcción"
        b = re.search(_AREA + r"\s*(?:de )?(?:construcci[oó]n|construidos|edificad|cubiert)", t)
        if b:
            built = _to_float(b.group(1))
    if land is None:
        a = re.search(_AREA, t)
        if a:
            land = _area(a)
    if sc:
        built = _area(sc)
    unit = bool(lot_type) and any(k in lot_type.lower() for k in ("departamento", "oficina", "local", "bodega", "parqueadero"))
    if sp and (land is None or unit):  # "Area Propiedad" is the registered unit area; for plots the text is better
        land = _area(sp)
    if lot_type and any(k in lot_type.lower() for k in ("departamento", "oficina", "local")) and not built:
        built, land = land, None  # unit areas are floor areas
    share = re.search(r"(\d{1,3}(?:[.,]\d+)?)\s*%\s*(?:de los derechos|de derechos|de las acciones)", t)
    flags = [k for k, rx in RED_FLAGS.items() if _has_flag(k, rx, t)]
    if lot_type and "derechos" in lot_type.lower() and "fractional_rights" not in flags:
        flags.append("fractional_rights")
    return {
        "land_m2": land, "built_m2": built,
        "share_pct": _to_float(share.group(1)) if share else None,
        "red_flags": flags,
        "positives": [k for k, rx in POSITIVES.items() if re.search(rx, t)],
        "llm_score": None, "summary": None, "source": "heuristic", "v": HEURISTIC_VERSION,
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
        out[l["id"]] = sane(h, l)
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
                out[code] = sane(data, next(l for l in lots if l["id"] == code))
    return out


def sane(f: dict, lot: dict) -> dict:
    """Drop areas that can't be right: under 1 m2, or implying an appraisal above MAX_PPM2 per m2."""
    for k in ("land_m2", "built_m2"):
        if f.get(k) is not None and f[k] < 1:
            f[k] = None
    head = (lot.get("description") or "")[:160].lower()
    small_unit = re.search(r"bodega|parqueadero|estacionamiento|garaje", head)
    t = (lot.get("type") or "").lower()
    if not small_unit and any(k in t for k in ("casa", "terreno", "finca", "lote", "solar", "edificio", "galp")):
        if (f.get("land_m2") or 99) < 30:  # no house plot or farm is under 30 m2: we read a room or a strip
            f["land_m2"] = None
        if (f.get("built_m2") or 99) < 10:
            f["built_m2"] = None
    if f.get("land_m2") and f.get("built_m2") and f["land_m2"] < 0.2 * f["built_m2"]:
        f["land_m2"] = None  # a plot a fifth the size of what's built on it is a misread (often a balcony or a parking space)
    value = lot.get("appraisal") or 0
    biggest = max(f.get("land_m2") or 0, f.get("built_m2") or 0)  # the appraisal covers land and building together
    if value and biggest and value / biggest > MAX_PPM2:
        f["land_m2"] = f["built_m2"] = None
    return f


def dumps(d: dict) -> str:
    return json.dumps(d, ensure_ascii=False)

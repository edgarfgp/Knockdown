"""Year, mileage, make and model for vehicle lots, read from the free-text description.

Court listings write these every which way ("Año de Fabricación: 2013", "año 2012clase", "con 173891 km",
"kilometraje 45.300", "recorrido de 80 mil kilómetros", "120000 millas"), so this is pattern matching with
sanity checks; anything not found is left empty and the app says "not stated".
"""
import re
from datetime import date

from .sources.common import strip_accents

MILE_KM = 1.609344


def _int(s: str) -> int | None:
    s = re.sub(r"[.,\s]", "", s)
    return int(s) if s.isdigit() else None


def year(t: str) -> int | None:
    this = date.today().year + 1
    for m in re.finditer(r"ano(?:\s+de)?(?:\s+(?:fabricacion|modelo))?\s*[:=.]?\s*((?:19[5-9]|20[0-4])\d)(?!\d)", t):
        y = int(m.group(1))
        if 1950 <= y <= this:
            return y
    m = re.search(r"\bmodelo\s*[:=]?\s*((?:19[6-9]|20[0-4])\d)(?!\d)", t)  # "modelo 2015" when no "año"
    if m and 1950 <= int(m.group(1)) <= this:
        return int(m.group(1))
    return None


_N = r"(\d{1,3}(?:[.,\s]\d{3})+|\d{1,7})"


def km(t: str) -> int | None:
    """Odometer reading. Ignores averages ("20.000 km/año", "promedio anual") and takes the earliest real reading."""
    pats = [
        (r"(?:kilometraje|recorrido|odometro|km recorridos?)(?:\s+(?:actual|estimado|aproximado|total))?\s*(?:de|:|=|aprox\.?)?\s*"
         + _N + r"\s*(mil\b)?\s*(millas|mi\b)?", 1),
        (_N + r"\s*(mil\s+)?(?:km|kms|kilometros)\b", 1),
        (_N + r"\s*(mil\s+)?millas\b", MILE_KM),
    ]
    found = []
    for p, base in pats:
        for m in re.finditer(p, t):
            n = _int(m.group(1))
            if n is None:
                continue
            around = t[max(0, m.start() - 40): m.end() + 12]
            if re.search(r"promedio|anual|/\s*ano|por ano|al ano", around):
                continue
            groups = [g.strip() for g in m.groups()[1:] if g]
            factor = MILE_KM if any(g in ("millas", "mi") for g in groups) else base
            if any(g == "mil" for g in groups):
                n *= 1000
            v = round(n * factor)
            if 0 < v < 2_000_000 and not (v < 100 and "kilometraje" not in m.group(0)):
                found.append((m.start(), v))
    return min(found)[1] if found else None


BRANDS = ["chevrolet", "toyota", "hyundai", "kia", "mazda", "nissan", "ford", "mitsubishi", "volkswagen", "suzuki",
          "chery", "great wall", "jac", "renault", "isuzu", "hino", "changan", "dfsk", "jmc", "foton", "mercedes benz",
          "mercedes", "bmw", "peugeot", "honda", "zotye", "byd", "geely", "dongfeng", "jeep", "dodge", "fiat", "skoda",
          "citroen", "volvo", "scania", "international", "freightliner", "kenworth", "mack", "yamaha", "shineray",
          "lifan", "jinbei", "baic", "haval", "mg", "dayun", "faw", "sinotruk", "daewoo", "subaru", "audi", "land rover"]
_STOP = r"(?=\s*(?:[,;]|\s[-–]\s|\.\s|\b(?:ano|placas?|color|chasis|numero|motor|clase|pais|tipo|cilindraje|servicio|carroceria|combustible|en\s|de\s|del\s|con\s|que\s|se\s)|$))"


def make_model(t: str) -> tuple[str | None, str | None]:
    mk = re.search(r"marca\s*[:=]?\s*([a-z][a-z\-]{1,20}(?:\s(?:benz|wall|rover))?)", t)
    make = mk.group(1).strip() if mk else next((b for b in BRANDS if re.search(rf"\b{b}\b", t)), None)
    md = re.search(r"modelo\s*[:=]?\s*([a-z0-9][a-z0-9\-./ ]{0,30}?)" + _STOP, t)
    if not md and make:  # "kia sportage r ta 2.0l": the words right after the brand
        md = re.search(rf"\b{re.escape(make)}\s+([a-z0-9][a-z0-9\-./ ]{{0,30}}?)" + _STOP, t)
    model = md.group(1).strip(" .-") if md else None
    if model and (re.fullmatch(r"(19|20)\d\d", model) or len(model) < 2):
        model = None
    return make, model


def details(description: str | None) -> dict:
    t = strip_accents((description or "").lower())
    # glued fields ("chasis lzcca20a2ca000928año 2012clase") need a space before the next label
    t = re.sub(r"(?<=[0-9a-z])(ano|placa|marca|modelo|clase|color|chasis|motor|numero|tipo)(?=\s|:)", r" \1", t)
    mk, md = make_model(t)
    return {"year": year(t), "km": km(t), "make": mk.title() if mk else None, "model": md.upper() if md else None}


def age(y: int | None) -> int | None:
    return max(0, date.today().year - y) if y else None


def recon_pct(y: int | None, k: int | None) -> tuple[float, str]:
    """Reconditioning reserve as a share of resale value. The court appraiser already prices visible condition,
    so this only covers what an inspection misses (tyres, brakes, clutch, timing belt, papers), which grows with
    age and mileage; an unknown year is treated as middle-aged."""
    a = age(y)
    pct = 0.06 if a is None else 0.01 if a <= 5 else 0.03 if a <= 10 else 0.06 if a <= 15 else 0.10
    why = "year not stated" if a is None else f"{a} years old"
    if k is not None and k > 300_000:
        pct += 0.08
        why += f", {k:,} km"
    elif k is not None and k > 200_000:
        pct += 0.04
        why += f", {k:,} km"
    return min(pct, 0.25), why


def score_pts(y: int | None, k: int | None) -> tuple[float, str | None]:
    """Value points (0-35 scale, 15 = par) for a vehicle from age and mileage."""
    a = age(y)
    pts = 11.0 if a is None else 23.0 if a <= 5 else 18.0 if a <= 10 else 12.0 if a <= 15 else 7.0
    note = None if a is None else f"{y} model ({a} yrs)"
    if k is not None and a:
        per_year = k / max(a, 1)
        if per_year < 15_000:
            pts += 3
            note = f"{note}, low mileage ({k:,} km)"
        elif per_year > 30_000 or k > 250_000:
            pts -= 4
            note = f"{note}, high mileage ({k:,} km)"
    return max(0.0, min(35.0, pts)), note

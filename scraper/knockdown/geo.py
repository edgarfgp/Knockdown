"""Map positions for lots.

No portal publishes coordinates, so each lot gets the best point we can justify, with its precision:
  exact          coordinates written in the description (decimal degrees or UTM x/y)
  street         the address / sector text matched a street in OpenStreetMap
  neighbourhood  matched a barrio, sector, village or hamlet
  parish         matched a parish or town
  canton         canton centre (always available)

Lookups go to OpenStreetMap Nominatim (max 1 request/s, identified user agent, results cached in the db), and a
match is only accepted if it lies in the lot's province and near its canton.
"""
import json
import logging
import math
import re
import time
import urllib.parse
import urllib.request

from .sources.common import strip_accents

log = logging.getLogger("knockdown.geo")

NOMINATIM = "https://nominatim.openstreetmap.org/search"
UA = "Knockdown/1.0 (personal property-auction research; github.com/edgarfgp/Knockdown)"
GEO_VERSION = 2
EC_BOX = (-5.1, 1.7, -81.2, -75.1)  # lat min/max, lon min/max (mainland)
GALAPAGOS_BOX = (-1.6, 1.8, -92.1, -89.0)  # lat min/max, lon min/max (Galápagos)
MAX_FROM_CANTON_KM = 45

SCHEMA = """
CREATE TABLE IF NOT EXISTS geocache (q TEXT PRIMARY KEY, data TEXT, ts TEXT);
CREATE TABLE IF NOT EXISTS geo (id TEXT PRIMARY KEY, lat REAL, lon REAL, precision TEXT, label TEXT, v INTEGER);
"""

KIND = {  # Nominatim addresstype -> our precision
    "road": "street", "house": "street", "building": "street", "residential": "street",
    "neighbourhood": "neighbourhood", "suburb": "neighbourhood", "quarter": "neighbourhood",
    "hamlet": "neighbourhood", "isolated_dwelling": "neighbourhood", "village": "neighbourhood",
    "locality": "neighbourhood", "city_block": "neighbourhood",
    "town": "parish", "city": "parish", "municipality": "parish", "district": "parish",
    "county": "canton", "state": "province",
}
RANK = {"exact": 0, "street": 1, "neighbourhood": 2, "parish": 3, "canton": 4, "province": 5}


def fold(s: str | None) -> str:
    return re.sub(r"\s+", " ", strip_accents((s or "").lower())).strip()


def in_ecuador(lat: float, lon: float) -> bool:
    return (
        (EC_BOX[0] <= lat <= EC_BOX[1] and EC_BOX[2] <= lon <= EC_BOX[3])
        or (GALAPAGOS_BOX[0] <= lat <= GALAPAGOS_BOX[1] and GALAPAGOS_BOX[2] <= lon <= GALAPAGOS_BOX[3])
    )


def km(a: tuple, b: tuple) -> float:
    la1, lo1, la2, lo2 = map(math.radians, (*a, *b))
    h = math.sin((la2 - la1) / 2) ** 2 + math.cos(la1) * math.cos(la2) * math.sin((lo2 - lo1) / 2) ** 2
    return 12742 * math.asin(math.sqrt(h))


# ---- coordinates written in the text ---------------------------------------------------------------

def utm_to_latlon(e: float, n: float, zone: int, south: bool) -> tuple[float, float]:
    """WGS84 UTM -> lat/lon (standard series, sub-metre accuracy; PSAD56 differs by ~300 m, fine for a pin)."""
    a, f, k0 = 6378137.0, 1 / 298.257223563, 0.9996
    e2 = f * (2 - f)
    ep2 = e2 / (1 - e2)
    x, y = e - 500000.0, (n - 10000000.0) if south else n
    m = y / k0
    mu = m / (a * (1 - e2 / 4 - 3 * e2 ** 2 / 64 - 5 * e2 ** 3 / 256))
    e1 = (1 - math.sqrt(1 - e2)) / (1 + math.sqrt(1 - e2))
    p1 = (mu + (3 * e1 / 2 - 27 * e1 ** 3 / 32) * math.sin(2 * mu) + (21 * e1 ** 2 / 16 - 55 * e1 ** 4 / 32) * math.sin(4 * mu)
          + (151 * e1 ** 3 / 96) * math.sin(6 * mu) + (1097 * e1 ** 4 / 512) * math.sin(8 * mu))
    c1, t1 = ep2 * math.cos(p1) ** 2, math.tan(p1) ** 2
    n1 = a / math.sqrt(1 - e2 * math.sin(p1) ** 2)
    r1 = a * (1 - e2) / (1 - e2 * math.sin(p1) ** 2) ** 1.5
    d = x / (n1 * k0)
    lat = p1 - (n1 * math.tan(p1) / r1) * (d ** 2 / 2 - (5 + 3 * t1 + 10 * c1 - 4 * c1 ** 2 - 9 * ep2) * d ** 4 / 24
                                           + (61 + 90 * t1 + 298 * c1 + 45 * t1 ** 2 - 252 * ep2 - 3 * c1 ** 2) * d ** 6 / 720)
    lon = (d - (1 + 2 * t1 + c1) * d ** 3 / 6 + (5 - 2 * c1 + 28 * t1 - 3 * c1 ** 2 + 8 * ep2 + 24 * t1 ** 2) * d ** 5 / 120) / math.cos(p1)
    return math.degrees(lat), (zone - 1) * 6 - 180 + 3 + math.degrees(lon)


_NUM = r"(\d{1,3}(?:[.\s]\d{3})+(?:,\d+)?(?![\d.])|\d+(?:[.,]\d+)?(?![\d.,]\d))"


def _num(s: str) -> float:
    s = s.replace(" ", "")
    if re.fullmatch(r"\d{1,3}(\.\d{3})+(,\d+)?", s):  # 9.699.380,38
        s = s.replace(".", "").replace(",", ".")
    return float(s.replace(",", "."))


def coords_in_text(text: str | None, near: tuple[float, float] | None = None) -> tuple[float, float] | None:
    t = fold(text)
    if not t:
        return None
    m = re.search(r"(?:coordenad|latitud|gps|ubicaci[oó]n geogr|google)[^\d-]{0,80}(-?[0-4][.,]\d{4,})\s*[,;/ ]\s*(?:longitud\s*:?\s*)?(-?(?:7[5-9]|8[01]|89|9[01])[.,]\d{4,})", t)
    if m:
        raw_lat = m.group(1)
        lat, lon = _num(raw_lat), -abs(_num(m.group(2)))
        raw_cands = [(lat, lon)] if raw_lat.startswith("-") else [(lat, lon), (-lat, lon)]
        cands = [c for c in raw_cands if in_ecuador(*c)]
        if cands:
            return min(cands, key=lambda c: km(c, near)) if near else cands[0]
    pairs = [
        r"\b(?:x|este|e)\s*[:=]?\s*" + _NUM + r"\s*(?:m\b)?[\s;,]*(?:y|norte|n)\s*[:=]?\s*" + _NUM,
        r"\b(?:y|norte|n)\s*[:=]?\s*" + _NUM + r"\s*(?:m\b)?[\s;,]*(?:x|este|e)\s*[:=]?\s*" + _NUM,
        _NUM + r"\s*m?\s*e\b[\s;,]*" + _NUM + r"\s*m?\s*[ns]",  # "793067.27 m e; 9696163.28 m s"
    ]
    for k, p in enumerate(pairs):
        for m in re.finditer(p, t):
            a, b = _num(m.group(1)), _num(m.group(2))
            e, n = (b, a) if k == 1 else (a, b)
            if not (100000 <= e <= 900000):
                continue
            south = n > 5_000_000
            if not south and n > 200_000:
                continue
            utm_cands = []
            for zone in (17, 18, 15, 16):
                lat, lon = utm_to_latlon(e, n, zone, south)
                if in_ecuador(lat, lon):
                    utm_cands.append((lat, lon))
            if utm_cands:
                return min(utm_cands, key=lambda c: km(c, near)) if near else utm_cands[0]
    return None


# ---- OpenStreetMap lookups ---------------------------------------------------------------------------

_last = [0.0]
_failed = [False]  # a lookup failed during the current lot: don't store a fallback position for it


def nominatim(con, q: str) -> list[dict]:
    hit = con.execute("SELECT data FROM geocache WHERE q = ?", (q,)).fetchone()
    if hit:
        return json.loads(hit[0])
    wait = 1.1 - (time.monotonic() - _last[0])
    if wait > 0:
        time.sleep(wait)
    url = NOMINATIM + "?" + urllib.parse.urlencode(
        {"q": q, "format": "jsonv2", "addressdetails": 1, "limit": 5, "countrycodes": "ec", "accept-language": "es"})
    res = None
    for attempt in range(4):
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers={"User-Agent": UA}), timeout=30) as r:
                res = json.load(r)
            break
        except Exception as e:  # noqa: BLE001  (429/503 when busy: back off)
            log.debug("geocode %r attempt %d: %s", q, attempt, str(e)[:120])
            time.sleep(3 * (attempt + 1))
        finally:
            _last[0] = time.monotonic()
    if res is None:
        log.warning("geocode %r failed", q)
        _failed[0] = True
        return []
    slim = [{"lat": float(x["lat"]), "lon": float(x["lon"]), "type": x.get("addresstype"),
             "state": (x.get("address") or {}).get("state"), "county": (x.get("address") or {}).get("county")} for x in res]
    con.execute("INSERT OR REPLACE INTO geocache VALUES (?,?,datetime('now'))", (q, json.dumps(slim)))
    con.commit()
    return slim


def _same(a: str | None, b: str | None) -> bool:
    a, b = fold(a), fold(b)
    return bool(a and b) and (a in b or b in a or a.split()[0] == b.split()[0])


CANTON_ALIAS = {
    "chordelec": "chordeleg",  # Función Judicial portal misspells Chordeleg (Azuay)
}


def norm_canton(canton: str | None) -> str | None:
    if not canton:
        return canton
    return CANTON_ALIAS.get(fold(canton), canton)


def canton_point(con, province: str, canton: str) -> tuple[float, float] | None:
    canton = norm_canton(canton) or canton
    for q in (f"{canton}, {province}, Ecuador", f"{canton}, Ecuador"):
        for r in nominatim(con, q):
            if _same(r["state"], province) and r["type"] in ("county", "city", "town", "municipality", "village"):
                return r["lat"], r["lon"]
        for r in nominatim(con, q):
            if _same(r["state"], province):
                return r["lat"], r["lon"]
    return None


_NOISE = re.compile(r"^(?:la |el )?(?:parroquia|barrio|sector|ciudadela|cdla\.?|urbanizaci[oó]n|urb\.?|recinto|comunidad|"
                    r"caser[ií]o|perteneciente(?: al?)?|ubicad[oa] en|situad[oa] en|lotizaci[oó]n)\s+", re.I)


def place_queries(lot: dict) -> list[tuple[str, bool]]:
    """(name, is_address) worth looking up, most specific first: address, then the parish/sector text."""
    out = []
    for is_addr, raw in ((True, lot.get("address")), (False, lot.get("parish"))):
        if not raw:
            continue
        s = fold(raw)
        head = re.split(r"[,.;(]|\s-\s| en el | de la ciudad| del cant[oó]n", s)[0]
        parts = re.split(r"\s(?:de la |en la )?parroquia\s", " " + head)  # "el tablon de la parroquia ricaurte"
        for s in parts:
            s = s.strip(' "“”')
            for _ in range(3):
                s = _NOISE.sub("", s).strip(' "“”')
            if 3 <= len(s) <= 60 and s not in ("norte", "sur", "centro", "rural", "urbano", "urbana", "este", "oeste") \
                    and fold(lot.get("canton")) != s and not re.fullmatch(r"calle \w{1,3}|lote \w+|manzana \w+", s):
                out.append((s, is_addr))
    return list(dict.fromkeys(out))


def locate(con, lot: dict, canton_cache: dict) -> tuple[float, float, str, str] | None:
    key = (lot.get("province"), lot.get("canton"))
    if key not in canton_cache:
        canton_cache[key] = canton_point(con, *key) if all(key) else None
    centre = canton_cache[key]
    p = coords_in_text(lot.get("description"), near=centre)
    if p and (not centre or km(p, centre) < 80):
        return p[0], p[1], "exact", "coordinates in the listing"
    if not centre:
        return None
    canton_q = norm_canton(lot.get("canton")) or lot.get("canton")
    best = None
    for name, is_addr in place_queries(lot):
        for r in nominatim(con, f"{name}, {canton_q}, {lot['province']}, Ecuador"):
            prec = KIND.get(r["type"] or "")
            if not prec or prec in ("canton", "province") or not _same(r["state"], lot["province"]):
                continue
            # a sector or parish name that only matched a street is usually a street named after it
            # (every town has a Calle Bolívar, an Abdón Calderón...), so only trust streets from real addresses
            if prec == "street" and not is_addr:
                continue
            if km((r["lat"], r["lon"]), centre) > MAX_FROM_CANTON_KM:
                continue
            if best is None or RANK[prec] < RANK[best[2]]:
                best = (r["lat"], r["lon"], prec, name)
        if best:
            break
    return best or (centre[0], centre[1], "canton", fold(lot["canton"]))


def group_of(l: dict) -> str:
    from .score import lot_group
    return lot_group(l)


def run(con, lots: list[dict], minutes: float = 30) -> int:
    con.executescript(SCHEMA)
    done = {r[0] for r in con.execute("SELECT id FROM geo WHERE v = ?", (GEO_VERSION,))}
    todo = [l for l in lots if l["id"] not in done and group_of(l) != "vehicle"]  # vehicles have no fixed location
    t0, n, cache = time.monotonic(), 0, {}
    for l in todo:
        if minutes and time.monotonic() - t0 > minutes * 60:
            log.info("geo: time budget reached, %d lots left for the next run", len(todo) - n)
            break
        _failed[0] = False
        r = locate(con, l, cache)
        if r and (r[2] == "exact" or not _failed[0]):  # after a failed lookup, retry next run instead of settling for less
            con.execute("INSERT OR REPLACE INTO geo VALUES (?,?,?,?,?,?)", (l["id"], round(r[0], 6), round(r[1], 6), r[2], r[3], GEO_VERSION))
        n += 1
        if n % 50 == 0:
            con.commit()
            log.info("geo: %d/%d", n, len(todo))
    con.commit()
    return n


def border_geojson(out_path: str) -> int:
    """One-off: outlines of the border-zone cantons (border.BORDER_CANTONS) for the map overlay, simplified to ~300 m.
    Run with `python -m knockdown.geo border ../app/public/data/border.geojson`; cantons rarely change."""
    from .border import BORDER_CANTONS
    feats = []
    for province, cantons in BORDER_CANTONS.items():
        for canton in sorted(cantons):
            wait = 1.1 - (time.monotonic() - _last[0])
            if wait > 0:
                time.sleep(wait)
            url = NOMINATIM + "?" + urllib.parse.urlencode({
                "q": f"{canton}, {province}, Ecuador", "format": "jsonv2", "addressdetails": 1, "limit": 5,
                "countrycodes": "ec", "polygon_geojson": 1, "polygon_threshold": 0.003})
            try:
                with urllib.request.urlopen(urllib.request.Request(url, headers={"User-Agent": UA}), timeout=60) as r:
                    res = json.load(r)
            except Exception as e:  # noqa: BLE001
                log.warning("border %s failed: %s", canton, e)
                continue
            finally:
                _last[0] = time.monotonic()
            hit = next((x for x in res if x.get("addresstype") == "county" and _same((x.get("address") or {}).get("state"), province)
                        and x.get("geojson", {}).get("type") in ("Polygon", "MultiPolygon")), None)
            if not hit:
                log.warning("border %s, %s: no outline found", canton, province)
                continue
            g = hit["geojson"]
            rnd = lambda c: [round(c[0], 4), round(c[1], 4)]  # noqa: E731
            if g["type"] == "Polygon":
                g["coordinates"] = [[rnd(c) for c in ring] for ring in g["coordinates"]]
            else:
                g["coordinates"] = [[[rnd(c) for c in ring] for ring in poly] for poly in g["coordinates"]]
            feats.append({"type": "Feature", "geometry": g, "properties": {"canton": canton.title(), "province": province.title()}})
    with open(out_path, "w", encoding="utf-8") as fh:
        json.dump({"type": "FeatureCollection", "features": feats}, fh, separators=(",", ":"))
    return len(feats)


if __name__ == "__main__":
    import sys
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(name)s %(message)s", datefmt="%H:%M:%S")
    if sys.argv[1:2] == ["border"]:
        print(border_geojson(sys.argv[2]), "cantons")

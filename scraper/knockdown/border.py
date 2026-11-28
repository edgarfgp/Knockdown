"""Border security zone (Ley de Seguridad Pública y del Estado, arts. 38-41).

Foreigners may not acquire property within 20 km of the international border, except inside a canton's
urban area and only with prior authorization from the security ministry (after a Defence Ministry report).

We flag at canton level: cantons whose territory reaches into the 20 km strip. That's a "possible" flag;
the Registro de la Propiedad / municipality confirms whether a given parcel is inside the strip.
"""
from .sources.common import strip_accents

BORDER_CANTONS = {
    # Colombia
    "CARCHI": {"TULCAN", "SAN PEDRO DE HUACA", "HUACA", "MONTUFAR", "MIRA", "ESPEJO"},
    "ESMERALDAS": {"SAN LORENZO", "ELOY ALFARO"},
    "SUCUMBIOS": {"LAGO AGRIO", "PUTUMAYO", "SUCUMBIOS", "CASCALES", "GONZALO PIZARRO", "SHUSHUFINDI"},
    # Peru
    "ORELLANA": {"AGUARICO"},
    "PASTAZA": {"PASTAZA"},
    "MORONA SANTIAGO": {"TAISHA", "TIWINTZA", "SANTIAGO", "GUALAQUIZA", "SAN JUAN BOSCO", "LIMON INDANZA"},
    "ZAMORA CHINCHIPE": {"PALANDA", "CHINCHIPE", "NANGARITZA", "PAQUISHA", "EL PANGUI", "CENTINELA DEL CONDOR"},
    "LOJA": {"ZAPOTILLO", "MACARA", "PUYANGO", "PINDAL", "CELICA", "SOZORANGA", "CALVAS", "ESPINDOLA", "QUILANGA"},
    "EL ORO": {"HUAQUILLAS", "ARENILLAS", "LAS LAJAS", "MARCABELI", "SANTA ROSA"},
}
_KEYS = {strip_accents(p): {strip_accents(c) for c in cs} for p, cs in BORDER_CANTONS.items()}


def in_border_canton(province: str | None, canton: str | None) -> bool:
    if not province or not canton:
        return False
    return strip_accents(canton.upper()) in _KEYS.get(strip_accents(province.upper()), set())


def border_zone(lot: dict) -> str | None:
    """None (not a border canton) | 'urban' (needs authorization) | 'rural' (likely barred) | 'unknown'."""
    if not in_border_canton(lot.get("province"), lot.get("canton")):
        return None
    text = strip_accents((lot.get("description") or "").lower())
    group = lot.get("type_group") or ""
    land = ((lot.get("features") or {}).get("land_m2") or 0)
    if "rural" in text or group == "rural" or land > 10000:
        return "rural"
    if "urban" in text or group == "built":
        return "urban"
    return "unknown"

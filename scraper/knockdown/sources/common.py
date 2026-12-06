"""Helpers shared by every source adapter."""
import html
import re
import unicodedata
from datetime import datetime
from typing import TYPE_CHECKING

if TYPE_CHECKING:
    from playwright.async_api import Page

PROVINCES = ["AZUAY", "BOLÍVAR", "CAÑAR", "CARCHI", "CHIMBORAZO", "COTOPAXI", "EL ORO", "ESMERALDAS",
             "GALÁPAGOS", "GUAYAS", "IMBABURA", "LOJA", "LOS RÍOS", "MANABÍ", "MORONA SANTIAGO", "NAPO",
             "ORELLANA", "PASTAZA", "PICHINCHA", "SANTA ELENA", "SANTO DOMINGO DE LOS TSÁCHILAS",
             "SUCUMBÍOS", "TUNGURAHUA", "ZAMORA CHINCHIPE"]


def strip_accents(s: str) -> str:
    return "".join(c for c in unicodedata.normalize("NFD", s) if unicodedata.category(c) != "Mn")


_PROV_KEYS = {strip_accents(p): p for p in PROVINCES}


def norm_province(s: str | None) -> str | None:
    """'PROVINCIA DEL AZUAY', 'Los Rios', 'SANTO DOMINGO TSACHILAS' -> canonical upper-case name."""
    if not s:
        return None
    k = strip_accents(s.upper())
    k = re.sub(r"^\s*(\d+\s*-\s*)?PROVINCIA\s+(DEL?|DE LOS|DE)\s+", "", k).strip()
    if k in _PROV_KEYS:
        return _PROV_KEYS[k]
    for key, val in _PROV_KEYS.items():
        if key.startswith(k[:8]) or k.startswith(key[:8]):
            return val
    return s.strip().upper()


def norm_canton(s: str | None) -> str | None:
    if not s:
        return None
    s = re.sub(r"^DISTRITO METROPOLITANO DE\s+", "", s.strip().upper())
    return s


def text(s: str) -> str:
    s = re.sub(r"<(script|style).*?</\1>", "", s, flags=re.S)
    s = re.sub(r"<br\s*/?>", "\n", s)
    s = re.sub(r"<[^>]+>", " | ", s)
    s = html.unescape(s)
    return re.sub(r"(\s*\|\s*)+", " | ", s)


def money(s: str | None) -> float | None:
    """Parses 'USD 16.064,08', '$ 99,838.51', '76,095.51'."""
    if not s:
        return None
    m = re.search(r"\d[\d.,]*", s)
    if not m:
        return None
    v = m.group(0).rstrip(".,")
    if "," in v and "." in v:
        v = v.replace(".", "").replace(",", ".") if v.rfind(",") > v.rfind(".") else v.replace(",", "")
    elif "," in v:
        v = v.replace(",", "") if re.fullmatch(r"\d{1,3}(,\d{3})+", v) else v.replace(",", ".")
    elif re.fullmatch(r"\d{1,3}(\.\d{3})+", v):
        v = v.replace(".", "")
    try:
        return float(v)
    except ValueError:
        return None


def dmy(s: str | None) -> str | None:
    """'19/01/2027 17:00:00' -> '2027-01-19'."""
    if not s:
        return None
    m = re.search(r"(\d{2})/(\d{2})/(\d{4})", s)
    return f"{m.group(3)}-{m.group(2)}-{m.group(1)}" if m else None


def field(t: str, label: str, stop: str = r" \| ") -> str | None:
    m = re.search(re.escape(label) + r"\s*\|?\s*(.+?)(?:" + stop + ")", t)
    return m.group(1).strip() if m else None


def type_group(t: str | None) -> str:
    t = strip_accents((t or "").lower())
    if "derechos" in t:
        return "derechos"
    if any(k in t for k in ("casa", "departamento", "edificio", "local", "oficina", "bodega", "villa", "hotel")):
        return "built"
    if any(k in t for k in ("terreno", "lote", "solar")):
        return "land"
    if any(k in t for k in ("finca", "hacienda", "rural", "quinta", "camaronera")):
        return "rural"
    if any(k in t for k in ("terrestre", "moto", "vehiculo", "bus", "camion")):
        return "vehicle"
    return "other"


def now_iso() -> str:
    return datetime.now().isoformat(timespec="seconds")


async def settle(page: "Page", ms=800):
    from playwright.async_api import TimeoutError as PWTimeout
    try:
        await page.wait_for_load_state("networkidle", timeout=15000)
    except PWTimeout:
        pass
    await page.wait_for_timeout(ms)

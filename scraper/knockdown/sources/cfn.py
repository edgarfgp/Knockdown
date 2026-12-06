"""CFN online auctions (also Banco del Pacífico and BanEcuador): remates.cfn.fin.ec (PrimeFaces)."""
import asyncio
import json
import logging
import re

from ..scrape import _launch
from .common import dmy, field, money, norm_canton, norm_province, settle, text

URL = "https://remates.cfn.fin.ec/cfn-application-portal-remate-web/"
BASE = "https://remates.cfn.fin.ec"
INSTITUTION = {"iconCFN": "CFN", "iconBP": "Banco del Pacífico", "iconBanEc": "BanEcuador"}
log = logging.getLogger("knockdown.cfn")


def parse_grid(page_html: str) -> list[dict]:
    out = []
    for m in re.finditer(r'id="formBienes:bienesRematar:(\d+):j_id_3t_header"[^>]*><span class="ui-panel-title">([^<]+)</span>'
                         r'(.*?)Ver más', page_html, re.S):
        idx, code, block = m.group(1), m.group(2).strip(), m.group(3)
        icon = re.search(r"imagenes/(icon\w+)\.png", block)
        img = re.search(r'id="formBienes:bienesRematar:\d+:imagenBienRematar" src="([^"]+)"', block)
        t = text(block)
        out.append({
            "idx": int(idx), "code": code,
            "institution": INSTITUTION.get(icon.group(1)) if icon else None,
            "appraisal": money(field(t, "Valor del Avalúo")),
            "province": norm_province(field(t, "Provincia:")),
            "doc_deadline": dmy(field(t, "Fecha Max Entrega Documentos:")),
            "auction_date": dmy(field(t, "Fecha del Remate:")),
            "photo_url": BASE + img.group(1).replace("&amp;", "&").replace("thumb=1", "thumb=0") if img else None,
        })
    return out


def parse_detail(page_html: str) -> dict:
    t = text(page_html)
    desc = re.search(r"Descripción del Bien \|\s*(.+?)\s*\| ¡Quiero participar!", t, re.S)
    return {
        "kind": field(t, "Tipo de Bien:"),
        "canton": norm_canton(field(t, "Canton:")),
        "parish": field(t, "Parroquia:"),
        "visit_date": dmy(field(t, "Fecha Visita:")),
        "hearing_date": dmy(field(t, "Fecha Audiencia:")),
        "bids_end": field(t, "Fecha Fin de Remate:"),
        "instalments_ok": (field(t, "Acepta Pago a Plazo") or "").upper().startswith("SI"),
        "description": desc.group(1).strip() if desc else None,
        "gallery": _gallery(page_html),
    }


def _gallery(page_html: str) -> str | None:
    """Full-size URLs of every photo on the detail page (the carousel repeats them), as a JSON list."""
    ids = list(dict.fromkeys(re.findall(r'/cfn-application-portal-remate-web/imagen\?cod_emp=(\w+)&amp;image_id=(\w+)', page_html)))
    if not ids:
        return None
    return json.dumps([f"{BASE}/cfn-application-portal-remate-web/imagen?cod_emp={e}&image_id={i}&thumb=0&pfdrid_c=true" for e, i in ids])


_TYPE_PATTERNS = (
    (r"\bDEPARTAMENTO\b", "Departamento"),
    (r"\bCASA\b", "Casa"),
    (r"\bVILLA\b", "Casa"),
    (r"\bLOCAL(?:ES)?\b", "Local Comercial"),
    (r"\bOFICINA\b", "Oficina"),
    (r"\bBODEGA\b", "Bodega"),
    (r"\bGALP[OÓ]N\b", "Galpón"),
    (r"\bEDIFICIO\b", "Edificio"),
    (r"\bHACIENDA\b", "Hacienda"),
    (r"\bCAMARONERA\b", "Camaronera"),
    (r"\bHOTEL\b", "Hotel"),
    (r"\bFINCA\b", "Finca"),
    (r"\bTERRENO\b", "Terreno"),
    (r"\bLOTE\b", "Terreno"),
    (r"\bSOLAR\b", "Terreno"),
    (r"\bVEH[IÍ]CUL", "Vehículo"),
    (r"\bBUS(?:ES)?\b", "Vehículo"),
)


def guess_type(desc: str | None, kind: str | None) -> str:
    d = (desc or "").upper()
    for pat, v in _TYPE_PATTERNS:
        if re.search(pat, d):
            return v
    return (kind or "Inmueble").title()


def _norm_code(code: str) -> str:
    """Normalize stray spaces around dashes and round suffixes ('-2S R' -> '-2SR', '- 3S' -> '-3S')."""
    c = re.sub(r"\s*-\s*", "-", " ".join(code.split()))
    return re.sub(r"-(\d)\s*S\s*(R\b)?", lambda m: f"-{m.group(1)}S{m.group(2) or ''}", c)


def _round(code: str) -> str | None:
    """CFN-B.P.-GRCO-2023-0076-02-1SR-CS -> 'Primer Señalamiento' (1S / 2S / 3S in the code)."""
    m = re.search(r"-\s*(\d)\s*S", code)
    return {"1": "Primer Señalamiento", "2": "Segundo Señalamiento", "3": "Tercer Señalamiento"}.get(m.group(1)) if m else None


async def _open_grid(page):
    await page.goto(URL, wait_until="load", timeout=90000)
    await page.wait_for_selector("[id='formBienes:bienesRematar_content']", timeout=60000)
    await page.wait_for_timeout(1500)


async def _current_page(page) -> int:
    t = await page.evaluate(
        "()=>{const a=document.querySelector(\"[id='formBienes:bienesRematar'] .ui-paginator-page.ui-state-active\");return a?a.textContent.trim():'1'}")
    return int(t or 1)


async def _goto_page(page, n: int):
    """Absolute jump: the portal remembers the last grid page per session, so never assume we're on page 1."""
    if await _current_page(page) == n:
        return
    first = parse_grid(await page.content())[0]["code"]
    clicked = await page.evaluate(
        "n=>{const a=[...document.querySelectorAll(\"[id='formBienes:bienesRematar'] .ui-paginator-page\")]"
        ".find(x=>x.textContent.trim()===String(n)); if(a){a.click();return true} return false}", n)
    if not clicked:
        raise RuntimeError(f"page {n} link not found")
    await page.wait_for_function(
        "c=>{const h=document.querySelector(\"[id='formBienes:bienesRematar_content'] .ui-panel-title\");"
        "return h && h.textContent.trim()!==c}", arg=first, timeout=30000)
    await page.wait_for_timeout(400)


async def scrape(headless=True, details=True) -> list[dict]:
    from playwright.async_api import async_playwright
    lots: dict[str, dict] = {}
    async with async_playwright() as p:
        browser = await _launch(p, headless)
        page = await browser.new_page()
        await _open_grid(page)
        await _goto_page(page, 1)
        pageno = 1
        while True:
            rows = parse_grid(await page.content())
            for r in rows:
                r["page"] = pageno
                lots.setdefault(r["code"], r)
            nxt = await page.query_selector("[id='formBienes:bienesRematar'] .ui-paginator-next:not(.ui-state-disabled)")
            if not nxt or not rows:
                break
            pageno += 1
            await _goto_page(page, pageno)
        log.info("CFN: %d lots over %d pages", len(lots), pageno)

        if details:
            # one session, page by page: "Regresar" returns to the same grid page, so no re-paging per lot
            by_page: dict[int, list[dict]] = {}
            for l in lots.values():
                by_page.setdefault(l["page"], []).append(l)
            await _open_grid(page)
            current = 1
            for pno in sorted(by_page):
                for lot in by_page[pno]:
                    try:
                        grid = parse_grid(await page.content())
                        if current != pno or not grid or lot["code"] not in {g["code"] for g in grid}:
                            if not grid:
                                await _open_grid(page)
                            await _goto_page(page, pno)
                            current = pno
                        await page.evaluate("s=>document.querySelector(s).click()",
                                            f"[id='formBienes:bienesRematar:{lot['idx']}:j_id_4f']")
                        await page.wait_for_url("**/detalleBien.xhtml*", timeout=30000)
                        await page.wait_for_timeout(800)
                        html_ = await page.content()
                        if lot["code"] in html_:
                            lot.update({k: v for k, v in parse_detail(html_).items() if v is not None})
                        await page.evaluate("[...document.querySelectorAll('a,button,span')]"
                                            ".find(e=>e.textContent.trim()==='Regresar').click()")
                        await page.wait_for_selector("[id='formBienes:bienesRematar_content']", timeout=30000)
                        await page.wait_for_timeout(800)
                        log.info("CFN detail %s ok", lot["code"])
                    except Exception as e:  # noqa: BLE001
                        log.warning("CFN detail %s failed: %s", lot["code"], str(e).splitlines()[0][:100])
                        current = -1
        await browser.close()

    out = []
    for l in lots.values():
        code = _norm_code(l["code"])
        out.append({
            "source": "cfn", "code": code, "institution": l.get("institution"),
            "type": guess_type(l.get("description"), l.get("kind")), "province": l["province"],
            "canton": l.get("canton"), "parish": l.get("parish"), "auction_date": l["auction_date"],
            "doc_deadline": l.get("doc_deadline"), "visit_date": l.get("visit_date"),
            "hearing_date": l.get("hearing_date"), "appraisal": l["appraisal"], "base_value": l["appraisal"],
            "base_pct": 100, "round": _round(code), "description": l.get("description"), "photo_url": l.get("photo_url"),
            "bids_end": l.get("bids_end"), "instalments_ok": l.get("instalments_ok"), "source_url": URL,
            "gallery": l.get("gallery"),
        })
    return out

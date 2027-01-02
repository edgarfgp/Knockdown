"""Playwright scraper for remates.funcionjudicial.gob.ec (RichFaces/JSF app)."""
import asyncio
import html
import logging
import re
from datetime import date
from typing import TYPE_CHECKING

if TYPE_CHECKING:
    from playwright.async_api import Page

from .sources.common import norm_province

BASE = "https://remates.funcionjudicial.gob.ec/rematesjudiciales-web/pages/public/filtrando0.jsf"
log = logging.getLogger("knockdown.scrape")

MONTHS = {
    "ene": 1, "jan": 1, "feb": 2, "mar": 3, "abr": 4, "apr": 4, "may": 5, "jun": 6,
    "jul": 7, "ago": 8, "aug": 8, "sep": 9, "sept": 9, "oct": 10, "nov": 11, "dic": 12, "dec": 12,
}


def _text(s: str) -> str:
    s = re.sub(r"<(script|style).*?</\1>", "", s, flags=re.S)
    s = re.sub(r"<br\s*/?>", "\n", s)
    s = re.sub(r"<[^>]+>", " ", s)
    return re.sub(r"[ \t\r]+", " ", html.unescape(s)).strip()


def _num(s: str | None) -> float | None:
    if not s:
        return None
    s = s.replace(",", "").strip()
    try:
        return float(s)
    except ValueError:
        return None


def _iso(year: int, month: int, day: int) -> str | None:
    try:
        return date(year, month, day).isoformat()
    except ValueError:
        return None


def _month_num(token: str) -> int | None:
    tok = token.rstrip(".")
    return MONTHS.get(tok[:4]) or MONTHS.get(tok[:3])


def _date(s: str) -> str | None:
    s = s.strip().lower()
    # Month-first: "dic. 15 2026", "Dec 7, 2026", "sept. 5 2026"
    m = re.match(r"([a-záé]+)\.?,?\s*(\d{1,2}),?\s+(\d{4})", s)
    if m:
        mon = _month_num(m.group(1))
        if mon:
            return _iso(int(m.group(3)), mon, int(m.group(2)))
    # Day-first: "07 dic. 2026", "7 de diciembre de 2026", "7 Dec 2026"
    m_dmy = re.match(r"(\d{1,2})\s+(?:de\s+)?([a-záé]+)\.?\s+(?:de\s+)?(\d{4})", s)
    if m_dmy:
        mon = _month_num(m_dmy.group(2))
        if mon:
            return _iso(int(m_dmy.group(3)), mon, int(m_dmy.group(1)))
    # Numeric dd/mm/yyyy
    m2 = re.search(r"(\d{1,2})/(\d{1,2})/(\d{4})", s)
    if m2:
        return _iso(int(m2.group(3)), int(m2.group(2)), int(m2.group(1)))
    return None


async def _launch(p, headless=True):
    kw = {"headless": headless, "args": ["--no-sandbox"]}
    for path in ("/usr/bin/google-chrome", None):
        try:
            if path:
                return await p.chromium.launch(executable_path=path, **kw)
            return await p.chromium.launch(**kw)
        except Exception:  # noqa: BLE001
            continue
    raise RuntimeError("No Chromium available. Run: playwright install chromium")


async def _settle(page: "Page", ms=600):
    from playwright.async_api import TimeoutError as PWTimeout
    try:
        await page.wait_for_load_state("networkidle", timeout=20000)
    except PWTimeout:
        pass
    await page.wait_for_timeout(ms)


# ---------------------------------------------------------------- listings
def parse_rows(page_html: str) -> list[dict]:
    rows = []
    for m in re.finditer(r'<tr id="tablaResultados:(\d+)"[^>]*>(.*?)</tr>', page_html, re.S):
        cells = re.findall(r'<td id="tablaResultados:\d+:[^"]+"[^>]*>(.*?)</td>', m.group(2), re.S)
        if len(cells) < 10:
            continue
        t = [_text(c) for c in cells]
        loc = [x.strip() for x in t[4].split("\n") if x.strip()]
        pct = re.search(r"\(\s*(\d+)\s*%", t[9])
        rows.append({
            "code": t[2],
            "auction_date": _date(t[3]),
            "province": norm_province(loc[0]) if loc else None,
            "canton": loc[1] if len(loc) > 1 else None,
            "type": t[5],
            "n_items": int(_num(t[6]) or 1),
            "round": t[7],
            "appraisal": _num(t[8]),
            "base_value": _num(t[9].split("(")[0]),
            "base_pct": int(pct.group(1)) if pct else None,
        })
    return rows


async def _province_selector(page: "Page") -> str:
    return await page.evaluate(
        """() => { const s=[...document.querySelectorAll('select')]
                   .find(x=>[...x.options].some(o=>o.value==='ECU01')); return s ? '#'+s.id : null }""")


async def _table_sig(page: "Page") -> str:
    return await page.evaluate(
        "()=>{const t=document.getElementById('tablaResultados:tb');return t?t.innerText.slice(0,300):''}")


async def _wait_change(page: "Page", before: str, timeout=25000):
    step = 250
    for _ in range(timeout // step):
        await page.wait_for_timeout(step)
        if await _table_sig(page) != before:
            await page.wait_for_timeout(300)
            return True
    return False


async def _click_if_present(page: "Page", selector: str) -> bool:
    """Click a visible element in-page so RichFaces AJAX re-renders and preloader overlays don't break Playwright clicks."""
    return await page.evaluate(
        """sel => {
            const el = document.querySelector(sel);
            if (!el) return false;
            const st = getComputedStyle(el);
            if (st.display === 'none' || st.visibility === 'hidden') return false;
            el.click();
            return true;
        }""",
        selector,
    )


async def _open_listings_view(page: "Page") -> tuple[str, list[list[str]]]:
    """Load the judicial portal, open the filtered province view, and return (selector, options)."""
    from playwright.async_api import TimeoutError as PWTimeout
    last_err: Exception | None = None
    for attempt in range(4):
        try:
            await page.goto(BASE, wait_until="load", timeout=60000)
            await page.wait_for_function(
                """() => typeof RichFaces !== 'undefined' && (
                    !!document.getElementById('mapIcon') ||
                    [...document.querySelectorAll('select')].some(x => [...x.options].some(o => o.value === 'ECU01'))
                )""",
                timeout=30000,
            )
            sel = await _province_selector(page)
            if not sel:
                # Clicking #mapIcon loads the SVG map panel (which defines go_pichincha) via RichFaces AJAX
                for _ in range(4):
                    await page.evaluate("document.getElementById('mapIcon')?.click()")
                    try:
                        await page.wait_for_function("typeof go_pichincha === 'function'", timeout=8000)
                        break
                    except PWTimeout:
                        continue
                else:
                    raise RuntimeError("map panel did not load after clicking #mapIcon")
                await _settle(page, 600)
                await page.evaluate("go_pichincha()")  # any province opens the filtered view
                await page.wait_for_function(
                    """() => [...document.querySelectorAll('select')]
                             .some(x => [...x.options].some(o => o.value === 'ECU01'))""",
                    timeout=30000,
                )
                await _settle(page, 800)
                sel = await _province_selector(page)
            if not sel:
                raise RuntimeError("province selector did not render")
            options = await page.eval_on_selector_all(
                f"{sel} option", "os=>os.filter(o=>o.value).map(o=>[o.value,o.textContent.trim()])",
            )
            if not options:
                raise RuntimeError("province selector had no options")
            return sel, options
        except Exception as e:  # noqa: BLE001
            last_err = e
            log.warning("listings open attempt %d failed: %s", attempt + 1, str(e).splitlines()[0][:120])
            await asyncio.sleep(5 * (attempt + 1))
    raise RuntimeError(f"could not open judicial listings view: {last_err}")


async def _scrape_province(page: "Page", sel: str, code: str, name: str, out: dict[str, dict]) -> int:
    """Scrape all pages for one province into `out`. Returns number of pages scraped."""
    from playwright.async_api import TimeoutError as PWTimeout
    current = await page.eval_on_selector(sel, "s => s.value")
    if current != code:
        before = await _table_sig(page)
        await page.select_option(sel, code, timeout=30000)
        await _wait_change(page, before, 15000)
        await _settle(page)
    try:  # make sure the table now belongs to this province
        await page.wait_for_function(
            """n=>{const b=document.body.innerText; if(b.includes('No existen Remates')) return true;
                   const r=document.getElementById('tablaResultados:0'); return r&&r.innerText.includes(n)}""",
            arg=name.split()[0], timeout=20000)
    except PWTimeout:
        log.warning("%s: table did not refresh, skipping", name)
        return 0
    # the data scroller keeps the previous province's page index: rewind to page 1 via JS click
    before = await _table_sig(page)
    if await _click_if_present(page, "a[id='tablaResultados:down_ds_f']"):
        await _wait_change(page, before, 15000)
    pageno, seen_sigs = 1, set()
    while True:
        html_ = await page.content()
        if "No existen Remates" in html_:
            break
        rows = parse_rows(html_)
        sig = "|".join(r["code"] for r in rows)
        if not rows or sig in seen_sigs:
            break
        seen_sigs.add(sig)
        for r in rows:
            out[r["code"]] = r
        before = await _table_sig(page)
        if not await _click_if_present(page, "a[id='tablaResultados:down_ds_next']"):
            break
        if not await _wait_change(page, before):
            break
        pageno += 1
    return pageno


async def scrape_listings(provinces: list[str] | None = None, headless=True) -> list[dict]:
    """Return every listed lot across all provinces (or the given ECUxx codes)."""
    from playwright.async_api import async_playwright
    out: dict[str, dict] = {}
    failed_provs: list[str] = []
    async with async_playwright() as p:
        browser = await _launch(p, headless)
        page = await browser.new_page()
        sel, options = await _open_listings_view(page)
        for code, name in options:
            if provinces and code not in provinces:
                continue
            for attempt in range(2):
                try:
                    sel = await _province_selector(page) or sel
                    pageno = await _scrape_province(page, sel, code, name, out)
                    log.info("%s: %d pages, total lots so far %d", name, pageno, len(out))
                    sel = await _province_selector(page) or sel
                    break
                except Exception as e:  # noqa: BLE001
                    log.warning("%s attempt %d failed: %s", name, attempt + 1, str(e).splitlines()[0][:120])
                    if attempt == 0:
                        try:
                            sel, _ = await _open_listings_view(page)
                        except Exception as reopen_err:  # noqa: BLE001
                            log.warning("listings reopen failed: %s", str(reopen_err).splitlines()[0][:120])
                    else:
                        failed_provs.append(name)
        await browser.close()
    if failed_provs:
        log.warning("judicial: %d provinces failed after retry: %s", len(failed_provs), ", ".join(failed_provs))
    if not out and (not provinces or failed_provs):
        raise RuntimeError(f"judicial scrape returned 0 lots ({len(failed_provs)} provinces failed)")
    return list(out.values())


# ---------------------------------------------------------------- details
DETAIL_FIELDS = {
    "court": r"Dependencia Jurisdiccional:\s*(.+?)\s+Localizaci",
    "location": r"Localización del Bien:\s*(.+?)\s+Sector:",
    "sector": r"Sector:\s*(.*?)\s+No\. Proceso",
    "case_number": r"No\. Proceso:\s*(\S+)",
    "bids_start": r"Fecha de Inicio de Posturas:\s*(\d{2}/\d{2}/\d{4}[^A-Za-z]*?)\s+Fecha de Fin",
    "bids_end": r"Fecha de Fin de Posturas:\s*(\d{2}/\d{2}/\d{4} [\d:]+)",
}


def parse_detail(page_html: str) -> dict:
    t = re.sub(r"\s+", " ", _text(page_html))
    i = t.find("Código de Remate:")
    t = t[i:] if i >= 0 else t
    d = {k: (m.group(1).strip() if (m := re.search(rx, t)) else None) for k, rx in DETAIL_FIELDS.items()}
    m = re.search(r"Fecha de Fin de Posturas:\s*\S+ \S+\s+(.*?)(?:Bien en Remate, Detalles|Espere\.\.\.|$)", t)
    d.update(split_boilerplate(m.group(1).strip() if m else None))
    return d


def split_boilerplate(desc: str | None) -> dict:
    """The portal appends the bidding instructions to every appraisal text. Keep the facts, drop the rest."""
    if not desc:
        return {"description": None}
    out = {}
    i = desc.find("¿ Está Interesado ?")
    tail = desc[i:] if i >= 0 else ""
    out["description"] = (desc[:i] if i >= 0 else desc).strip()
    if tail:
        out["instalments_ok"] = 1 if re.search(r"remate SI acepta pago a plazo", tail) else 0
        fee = re.search(r"tasa por servicios en cada remate es de ([\d.]+) USD", tail)
        out["service_fee"] = float(fee.group(1)) if fee else None
    return out


async def _open_code_search(page: "Page"):
    from playwright.async_api import TimeoutError as PWTimeout
    await page.goto(BASE, wait_until="load", timeout=60000)
    await page.wait_for_function(
        "typeof RichFaces!=='undefined' && (!!document.getElementById('codigoIcon')"
        " || !!document.getElementById('codigoRemateInput'))", timeout=30000)
    if await page.query_selector("#codigoRemateInput"):  # the session remembers the search mode
        return
    for _ in range(4):  # JS click bypasses the preloader overlay; retry until the AJAX panel renders
        await page.evaluate("document.getElementById('codigoIcon').click()")
        try:
            await page.wait_for_selector("#codigoRemateInput", state="attached", timeout=6000)
            return
        except PWTimeout:
            continue
    raise RuntimeError("code search panel did not open")


async def _grab_photo(page, ctx, code: str) -> bool:
    """On a lot's detail page: store every photo. The main one is a session-bound JSF media link (fetched through
    this session); the rest of the gallery is embedded in the page as base64 images."""
    import base64
    from . import photos
    lot_id = f"judicial:{code}"
    if photos.gallery_done(lot_id):
        return True
    await page.wait_for_timeout(600)  # let the embedded gallery decode
    imgs = await page.eval_on_selector_all(
        "img", "e=>e.filter(i=>i.src.includes('MediaOutputResource')||(i.src.startsWith('data:image')&&i.naturalWidth>=150))"
               ".map(i=>i.src)")
    blobs = []
    for src in imgs[:photos.MAX_PHOTOS + 2]:
        try:
            if src.startswith("data:image"):
                blobs.append(base64.b64decode(src.split(",", 1)[1]))
            else:
                r = await ctx.request.get(src, timeout=60000)
                if r.ok:
                    blobs.append(await r.body())
        except Exception as e:  # noqa: BLE001
            log.warning("photo %s failed: %s", code, str(e).splitlines()[0][:100])
    return photos.save_gallery(lot_id, blobs) > 0


async def _detail_worker(browser, codes: asyncio.Queue, results: dict, delay: float, want_photos: bool = True):
    ctx = await browser.new_context()  # own cookies = own JSF session; shared sessions clobber each other
    page = await ctx.new_page()
    for attempt in range(4):  # the portal is slow at times: never let the first load kill the worker
        try:
            await _open_code_search(page)
            break
        except Exception as e:  # noqa: BLE001
            log.warning("worker start attempt %d failed: %s", attempt + 1, str(e).splitlines()[0][:100])
            await asyncio.sleep(5 * (attempt + 1))
    else:
        await ctx.close()
        return
    while True:
        try:
            code = codes.get_nowait()
        except asyncio.QueueEmpty:
            break
        num = code.replace("EC-RJ-", "")
        for attempt in range(3):
            try:
                if not await page.query_selector("#codigoRemateInput"):
                    await _open_code_search(page)
                await page.fill("#codigoRemateInput", num, force=True)
                await page.evaluate("document.querySelector('input[value=Buscar]').click()")
                await page.wait_for_function(
                    "c=>{const r=document.getElementById('tablaResultados:0');return r&&r.innerText.includes(c)}",
                    arg=code, timeout=20000)
                await page.evaluate("document.querySelector(\"[id='tablaResultados:0'] a.no-decor\").click()")
                await page.wait_for_selector("text=No. Proceso", timeout=25000)
                results[code] = parse_detail(await page.content())
                if want_photos:
                    results[code]["has_photo"] = await _grab_photo(page, ctx, code)
                await _open_code_search(page)
                break
            except Exception as e:  # noqa: BLE001
                log.warning("detail %s attempt %d failed: %s", code, attempt + 1, str(e).splitlines()[0][:120])
                try:
                    await _open_code_search(page)
                except Exception:  # noqa: BLE001
                    pass
        await asyncio.sleep(delay)
    await ctx.close()


async def scrape_details(codes: list[str], concurrency=3, delay=0.5, headless=True, photos=True) -> dict:
    from playwright.async_api import async_playwright
    q: asyncio.Queue = asyncio.Queue()
    for c in codes:
        q.put_nowait(c)
    results: dict = {}
    async with async_playwright() as p:
        browser = await _launch(p, headless)
        outcomes = await asyncio.gather(*[_detail_worker(browser, q, results, delay, photos) for _ in range(concurrency)],
                                        return_exceptions=True)
        for o in outcomes:
            if isinstance(o, Exception):
                log.warning("detail worker crashed: %s", str(o).splitlines()[0][:120])
        await browser.close()
    return results

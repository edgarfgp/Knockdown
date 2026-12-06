"""BIESS coactive auctions: rematevirtual.biess.fin.ec (PrimeFaces)."""
import logging
import re

from ..scrape import _launch
from .common import dmy, field, money, norm_canton, norm_province, settle, text

URL = "https://rematevirtual.biess.fin.ec/remates_web/web/portal_view.jsf"
BASE = "https://rematevirtual.biess.fin.ec"
log = logging.getLogger("knockdown.biess")


def parse_cards(page_html: str) -> list[dict]:
    out = []
    for m in re.finditer(r'<div class="portal-remate-card">(.*?)MÁS DETALLES</a>\s*<div id="formPortalId:bienesId:(\d+)',
                         page_html, re.S):
        block, idx = m.group(1), m.group(2)
        g = lambda lbl: (re.search(r"<span>" + lbl + r":</span><strong>(.*?)</strong>", block, re.S) or [None, None])[1]
        code = re.search(r"Fotograf[ií]a del bien ([A-Z0-9-]+)", block)
        photo = re.search(r'src="(/remates_web/FotografiaBienServlet[^"]+)"', block)
        out.append({
            "idx": int(idx),
            "code": code.group(1) if code else None,
            "case_number": (re.search(r'procedure-number">([^<]+)', block) or [None, None])[1],
            "province": norm_province(g("Provincia")),
            "canton": norm_canton(g("Cantón")),
            "type": (g("Tipo de bien") or "").strip().title(),
            "auction_date": dmy(g("Fecha del remate")),
            "base_value": money(g("Valor del remate")),
            "photo_url": BASE + photo.group(1).replace("&amp;", "&") if photo else None,
        })
    # appraisal + office live in the second panel of each card
    t = text(page_html)
    for o in out:
        if o["code"]:
            seg = t[t.find(o["code"]):][:900]
            o["appraisal"] = money(field(seg, "Avaluo Pericial:"))
            o["office"] = field(seg, "Oficina:")
            o["legal_basis"] = field(seg, "Norma Legal:")
            o["bids_end"] = field(seg, "Fecha Fin Publicación:")
    return out


def parse_detail(page_html: str) -> dict:
    t = text(page_html)
    area = money(field(t, "Área del inmueble:"))
    feats = re.search(r"Características del inmueble:\s*\|(.*?)\|\s*Descargar extracto", t, re.S)
    return {
        "round": (field(t, "N° señalamiento:") or "").title() or None,
        "address": field(t, "Dirección:"),
        "built_m2": area,
        "description": " | ".join(x.strip() for x in feats.group(1).split("|") if x.strip()) if feats else None,
        "bids_end": field(t, "Fecha y hora máxima de postulación:"),
    }


async def scrape(headless=True, details=True) -> list[dict]:
    from playwright.async_api import async_playwright
    lots: dict[str, dict] = {}
    async with async_playwright() as p:
        browser = await _launch(p, headless)
        page = await browser.new_page()
        await page.route("**/*agenterum*", lambda r: r.abort())  # dead monitoring socket slows every load
        await page.goto(URL, wait_until="load", timeout=90000)
        await page.wait_for_timeout(4000)
        await page.get_by_role("button", name="Buscar").first.click()
        await settle(page, 3000)
        pageno = 1
        while True:
            cards = parse_cards(await page.content())
            for c in cards:
                if c["code"] and c["code"] not in lots:
                    c["page"] = pageno
                    lots[c["code"]] = c
            nxt = await page.query_selector("a.ui-paginator-next:not(.ui-state-disabled)")
            if not nxt or not cards:
                break
            first = cards[0]["code"]
            await nxt.click()
            await page.wait_for_function(
                "c=>!document.body.innerHTML.includes('Fotografía del bien '+c)", arg=first, timeout=30000)
            await page.wait_for_timeout(800)
            pageno += 1
        log.info("BIESS: %d lots over %d pages", len(lots), pageno)

        if details:
            queue = list(lots.items())

            async def worker():
                ctx = await browser.new_context()
                await ctx.route("**/*agenterum*", lambda r: r.abort())
                pg = await ctx.new_page()
                while queue:
                    code, lot = queue.pop()
                    try:
                        await pg.goto(URL, wait_until="load", timeout=90000)
                        await pg.wait_for_timeout(2500)
                        await pg.get_by_role("button", name="Buscar").first.click()
                        await settle(pg, 1500)
                        for _ in range(lot["page"] - 1):
                            before = parse_cards(await pg.content())[0]["code"]
                            await pg.click("a.ui-paginator-next")
                            await pg.wait_for_function(
                                "c=>!document.body.innerHTML.includes('Fotografía del bien '+c)", arg=before, timeout=30000)
                            await pg.wait_for_timeout(500)
                        sel = f"[id^='formPortalId:bienesId:{lot['idx']}:'][title='Ver detalle del bien']"
                        await pg.evaluate("s=>document.querySelector(s).click()", sel)
                        await pg.wait_for_url("**/lote_remate.jsf*", timeout=30000)
                        await pg.wait_for_timeout(1200)
                        html_ = await pg.content()
                        if code in html_:
                            lot.update({k: v for k, v in parse_detail(html_).items() if v})
                        else:
                            log.warning("BIESS detail %s: landed on another lot", code)
                        log.info("BIESS detail %s ok (%d left)", code, len(queue))
                    except Exception as e:  # noqa: BLE001
                        log.warning("BIESS detail %s failed: %s", code, str(e).splitlines()[0][:100])
                await ctx.close()

            import asyncio
            await asyncio.gather(*[worker() for _ in range(3)])
        await browser.close()

    out = []
    for l in lots.values():
        base, appr = l.get("base_value"), l.get("appraisal")
        out.append({
            "source": "biess", "code": l["code"], "institution": "BIESS", "type": l["type"], "province": l["province"],
            "canton": l["canton"], "auction_date": l["auction_date"], "appraisal": appr, "base_value": base,
            "base_pct": round(100 * base / appr) if base and appr else None, "round": l.get("round"),
            "case_number": l.get("case_number"), "office": l.get("office"), "address": l.get("address"),
            "description": l.get("description"), "built_m2": l.get("built_m2"), "photo_url": l.get("photo_url"),
            "bids_end": l.get("bids_end"), "source_url": URL, "instalments_ok": None,
        })
    return out

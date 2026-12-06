"""Lot photos, self-hosted with the site.

The court portal serves photos through session-bound JSF resources (can't be hot-linked), and the bank portals'
originals are 0.3-2 MB. So every photo is downloaded once, resized for phones and published under /photos.
The folder is kept between runs by the GitHub Actions cache; only new lots are fetched each day.
"""
import hashlib
import io
import json
import logging
import os
import re
import urllib.request
from concurrent.futures import ThreadPoolExecutor

PHOTO_DIR = os.environ.get("KNOCKDOWN_PHOTO_DIR", "photos")
MAX_SIDE = 800
QUALITY = 70
MAX_PHOTOS = 8
MANIFEST = "manifest.json"  # lot id -> number of photos, for lots whose whole gallery has been fetched
log = logging.getLogger("knockdown.photos")


def _stem(lot_id: str) -> str:
    return re.sub(r"[^A-Za-z0-9._-]+", "_", lot_id)


def filename(lot_id: str, n: int = 0) -> str:
    """Photo n of a lot. The first keeps the old name so earlier single-photo caches stay valid."""
    return _stem(lot_id) + ("" if n == 0 else f"_{n + 1}") + ".jpg"


def path(lot_id: str, n: int = 0) -> str:
    return os.path.join(PHOTO_DIR, filename(lot_id, n))


def have(lot_id: str) -> bool:
    return os.path.exists(path(lot_id))


def files(lot_id: str) -> list[str]:
    """All stored photos of a lot, in order."""
    out = []
    for n in range(MAX_PHOTOS):
        if not os.path.exists(path(lot_id, n)):
            break
        out.append(filename(lot_id, n))
    return out


def _manifest() -> dict:
    try:
        with open(os.path.join(PHOTO_DIR, MANIFEST), encoding="utf-8") as fh:
            return json.load(fh)
    except (OSError, ValueError):
        return {}


def _write_manifest(m: dict):
    os.makedirs(PHOTO_DIR, exist_ok=True)
    with open(os.path.join(PHOTO_DIR, MANIFEST), "w", encoding="utf-8") as fh:
        json.dump(m, fh)


def gallery_done(lot_id: str, _m: dict | None = None) -> bool:
    return lot_id in (_m if _m is not None else _manifest())


def save(lot_id: str, data: bytes, n: int = 0) -> bool:
    """Resize to fit MAX_SIDE, fix phone EXIF rotation, store as progressive JPEG. False if not an image."""
    from PIL import Image, ImageOps
    try:
        im = Image.open(io.BytesIO(data))
        im = ImageOps.exif_transpose(im)
        if min(im.size) < 80:  # icons, spacers, broken placeholders
            return False
        im.thumbnail((MAX_SIDE, MAX_SIDE))
        os.makedirs(PHOTO_DIR, exist_ok=True)
        im.convert("RGB").save(path(lot_id, n), "JPEG", quality=QUALITY, optimize=True, progressive=True)
        return True
    except Exception as e:  # noqa: BLE001
        log.warning("photo %s not saved: %s", lot_id, e)
        return False


def save_gallery(lot_id: str, blobs: list[bytes], _m: dict | None = None, complete: bool = True) -> int:
    """Store a lot's photos as 0..n-1 (duplicates dropped) and, if `complete`, mark its gallery done. Returns the count."""
    seen, n = set(), 0
    for b in blobs:
        h = hashlib.sha1(b).hexdigest()
        if not b or h in seen:
            continue
        seen.add(h)
        if save(lot_id, b, n):
            n += 1
        if n >= MAX_PHOTOS:
            break
    if n and complete:
        for extra in range(n, MAX_PHOTOS):  # a shorter gallery than last time: drop leftovers
            if os.path.exists(path(lot_id, extra)):
                os.remove(path(lot_id, extra))
        m = _m if _m is not None else _manifest()
        m[lot_id] = n
        if _m is None:
            _write_manifest(m)
    return n


def _download(url: str) -> bytes:
    req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0 (Knockdown photo cache)"})
    with urllib.request.urlopen(req, timeout=40) as r:
        return r.read()


def _public_urls(l: dict) -> list[str]:
    """Every photo URL of a bank lot. BIESS numbers them (index=0,1,...); CFN lists them on the detail page."""
    if l.get("gallery"):
        try:
            urls = json.loads(l["gallery"])
            if urls:
                return urls
        except ValueError:
            pass
    u = l.get("photo_url") or ""
    if "FotografiaBienServlet" in u and "index=" in u:
        return [re.sub(r"index=\d+", f"index={i}", u) for i in range(MAX_PHOTOS)]
    return [u] if u.startswith("http") else []


def fetch_public(lots: list[dict], workers: int = 6) -> int:
    """BIESS / CFN photos are plain URLs: download every gallery we haven't completed yet."""
    m = _manifest()
    todo = [l for l in lots if not gallery_done(l["id"], m) and _public_urls(l)]

    def job(l):
        blobs = []
        for u in _public_urls(l):
            try:
                blobs.append(_download(u))
            except Exception as e:  # noqa: BLE001  (BIESS answers 404 after the last index)
                if "404" not in str(e):
                    log.warning("photo %s download failed: %s", l["id"], str(e)[:100])
                if "FotografiaBienServlet" in u:
                    break
        # CFN lots whose detail page hasn't been read yet only have the cover: keep it, retry once the list is known
        return l["id"], blobs, bool(l.get("gallery")) or "FotografiaBienServlet" in (l.get("photo_url") or "")

    n = 0
    with ThreadPoolExecutor(workers) as ex:
        for lot_id, blobs, complete in ex.map(job, todo):
            n += save_gallery(lot_id, blobs, m, complete) > 0
    _write_manifest(m)
    log.info("photos: %d/%d bank galleries downloaded", n, len(todo))
    return n


def prune(keep_ids: set[str]) -> int:
    """Drop photos of lots that are no longer upcoming, so the cache doesn't grow forever."""
    if not os.path.isdir(PHOTO_DIR):
        return 0
    keep = {filename(i, n) for i in keep_ids for n in range(MAX_PHOTOS)} | {MANIFEST}
    removed = 0
    for f in os.listdir(PHOTO_DIR):
        if f not in keep:
            os.remove(os.path.join(PHOTO_DIR, f))
            removed += 1
    m = _manifest()
    if any(k not in keep_ids for k in m):
        _write_manifest({k: v for k, v in m.items() if k in keep_ids})
    return removed

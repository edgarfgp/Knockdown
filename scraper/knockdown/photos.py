"""Lot photos, self-hosted with the site.

The court portal serves photos through session-bound JSF resources (can't be hot-linked), and the bank portals'
originals are 0.3-2 MB. So every photo is downloaded once, resized for phones and published under /photos.
The folder is kept between runs by the GitHub Actions cache; only new lots are fetched each day.
"""
import io
import logging
import os
import re
import urllib.request
from concurrent.futures import ThreadPoolExecutor

from PIL import Image, ImageOps

PHOTO_DIR = os.environ.get("KNOCKDOWN_PHOTO_DIR", "photos")
MAX_SIDE = 800
QUALITY = 70
log = logging.getLogger("knockdown.photos")


def filename(lot_id: str) -> str:
    return re.sub(r"[^A-Za-z0-9._-]+", "_", lot_id) + ".jpg"


def path(lot_id: str) -> str:
    return os.path.join(PHOTO_DIR, filename(lot_id))


def have(lot_id: str) -> bool:
    return os.path.exists(path(lot_id))


def save(lot_id: str, data: bytes) -> bool:
    """Resize to fit MAX_SIDE, fix phone EXIF rotation, store as progressive JPEG. False if not an image."""
    try:
        im = Image.open(io.BytesIO(data))
        im = ImageOps.exif_transpose(im)
        if min(im.size) < 80:  # icons, spacers, broken placeholders
            return False
        im.thumbnail((MAX_SIDE, MAX_SIDE))
        os.makedirs(PHOTO_DIR, exist_ok=True)
        im.convert("RGB").save(path(lot_id), "JPEG", quality=QUALITY, optimize=True, progressive=True)
        return True
    except Exception as e:  # noqa: BLE001
        log.warning("photo %s not saved: %s", lot_id, e)
        return False


def _download(url: str) -> bytes:
    req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0 (Knockdown photo cache)"})
    with urllib.request.urlopen(req, timeout=40) as r:
        return r.read()


def fetch_public(lots: list[dict], workers: int = 6) -> int:
    """BIESS / CFN photos are plain URLs: download the ones we don't have yet."""
    todo = [l for l in lots if l.get("photo_url") and str(l["photo_url"]).startswith("http") and not have(l["id"])]

    def job(l):
        try:
            return save(l["id"], _download(l["photo_url"]))
        except Exception as e:  # noqa: BLE001
            log.warning("photo %s download failed: %s", l["id"], str(e)[:100])
            return False

    with ThreadPoolExecutor(workers) as ex:
        n = sum(ex.map(job, todo))
    log.info("photos: %d/%d bank photos downloaded", n, len(todo))
    return n


def prune(keep_ids: set[str]) -> int:
    """Drop photos of lots that are no longer upcoming, so the cache doesn't grow forever."""
    if not os.path.isdir(PHOTO_DIR):
        return 0
    keep = {filename(i) for i in keep_ids}
    removed = 0
    for f in os.listdir(PHOTO_DIR):
        if f not in keep:
            os.remove(os.path.join(PHOTO_DIR, f))
            removed += 1
    return removed

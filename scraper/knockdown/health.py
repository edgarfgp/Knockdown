"""Data-drop circuit breaker and scrape freshness checks.

Prevents a broken portal scrape or parser glitch from silently overwriting production lots.json / d1.sql
with a shrunken dataset, and catches stale sources whose listings pass silently fails while old DB rows linger.
"""
from collections import Counter
import json
import os
from statistics import median


def baseline_counts(con, json_dir: str, *, today: str | None = None) -> dict[str, int]:
    """Per-source expected open lot counts: max of open rows in previous lots.json and recent 7-day open-ok median."""
    counts: dict[str, int] = {}
    lots_path = os.path.join(json_dir, "lots.json")
    if os.path.exists(lots_path):
        try:
            with open(lots_path, encoding="utf-8") as fh:
                prev = json.load(fh)
            open_prev = [
                l for l in prev
                if l.get("source")
                and (not today or ((l.get("auction_date") or "") >= today
                                   and (not l.get("doc_deadline") or l["doc_deadline"] >= today)))
            ]
            for src, n in Counter(l["source"] for l in open_prev).items():
                counts[src] = n
        except (OSError, ValueError):
            pass

    if con.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='scrape_runs'").fetchone():
        rows = con.execute(
            """SELECT source, upcoming FROM scrape_runs
               WHERE status = 'ok' AND upcoming IS NOT NULL AND detail = 'open'
                 AND ts >= datetime('now', '-7 days')"""
        ).fetchall()
        by_src: dict[str, list[int]] = {}
        for r in rows:
            by_src.setdefault(r["source"], []).append(int(r["upcoming"]))
        for src, vals in by_src.items():
            med = int(round(median(vals)))
            counts[src] = max(counts.get(src, 0), med)
    return counts


def baseline_fetched(con, days: int = 14) -> dict[str, int]:
    """Per-source 14-day median of positive `fetched` counts from `scrape_runs`."""
    if not con.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='scrape_runs'").fetchone():
        return {}
    rows = con.execute(
        """SELECT source, fetched FROM scrape_runs
           WHERE status = 'fetched' AND fetched > 0
             AND ts >= datetime('now', ?)""",
        (f"-{int(days)} days",),
    ).fetchall()
    by_src: dict[str, list[int]] = {}
    for r in rows:
        by_src.setdefault(r["source"], []).append(int(r["fetched"]))
    return {src: int(round(median(vals))) for src, vals in by_src.items()}


def consecutive_fetch_failures(con, source: str) -> int:
    """How many consecutive recent listing attempts for `source` failed or returned 0 rows."""
    if not con.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='scrape_runs'").fetchone():
        return 0
    rows = con.execute(
        """SELECT status, fetched FROM scrape_runs
           WHERE source = ? AND status IN ('fetched', 'error')
           ORDER BY id DESC LIMIT 30""",
        (source,),
    ).fetchall()
    streak = 0
    for r in rows:
        if r["status"] == "error" or (r["fetched"] or 0) <= 0:
            streak += 1
        else:
            break
    return streak


def check_export(
    candidate_lots: list[dict],
    baseline: dict[str, int],
    *,
    min_baseline: int = 5,
    max_drop_ratio: float = 0.50,
) -> list[str]:
    """Return a list of circuit-breaker violation strings; empty list means safe to export."""
    current = Counter(l.get("source") for l in candidate_lots if l.get("source"))
    reasons: list[str] = []
    for src, prev in sorted(baseline.items()):
        if prev < min_baseline:
            continue
        now_n = current.get(src, 0)
        drop = (prev - now_n) / prev
        if now_n == 0 or drop > max_drop_ratio:
            reasons.append(
                f"{src} dropped from {prev} to {now_n} lots (-{drop * 100:.1f}%, limit -{max_drop_ratio * 100:.0f}%)"
            )
    if sum(baseline.values()) >= min_baseline and len(candidate_lots) == 0:
        reasons.append(f"total upcoming lots dropped from {sum(baseline.values())} to 0")
    return reasons


def check_freshness(
    fetch_results: dict[str, tuple[int, str]],
    fetched_baseline: dict[str, int],
    consec_failures: dict[str, int],
    *,
    min_baseline: int = 5,
    max_drop_ratio: float = 0.50,
    critical_streak: int = 2,
) -> tuple[list[str], list[str]]:
    """Detect sources whose live `listings` fetch failed, returned 0 rows, or dropped >50% vs recent median.

    Returns (warnings, criticals). `criticals` flags sources failing >= `critical_streak` consecutive runs.
    """
    warnings: list[str] = []
    criticals: list[str] = []
    for src in sorted(fetch_results):
        got, status = fetch_results[src]
        base = fetched_baseline.get(src, 0)
        if status == "error" or (got == 0 and base >= min_baseline):
            streak = consec_failures.get(src, 1)
            runs = "run" if streak == 1 else "runs"
            exp = f"expected ~{base}, " if base else ""
            msg = f"{src} listings failed/returned 0 rows ({exp}streak: {streak} {runs})"
            warnings.append(msg)
            if streak >= critical_streak:
                criticals.append(msg)
        elif base >= min_baseline:
            drop = (base - got) / base
            if drop > max_drop_ratio:
                warnings.append(f"{src} partial fetch: {got} vs baseline ~{base} (-{drop * 100:.0f}%)")
    return warnings, criticals


def format_alert(reasons: list[str], candidate_lots: list[dict], baseline: dict[str, int]) -> str:
    """Markdown ops alert written to alert.md when the circuit breaker trips (sent via ntfy)."""
    current = Counter(l.get("source") for l in candidate_lots if l.get("source"))
    lines = [
        "# Knockdown ALERT: export halted (circuit breaker tripped)",
        "",
        "Production `lots.json` and `d1.sql` were **not** overwritten because a source dropped sharply:",
        "",
    ]
    for r in reasons:
        lines.append(f"- {r}")
    lines += ["", "| Source | Baseline | Candidate |", "|---|---:|---:|"]
    for src in sorted(set(baseline) | set(current)):
        lines.append(f"| {src} | {baseline.get(src, 0)} | {current.get(src, 0)} |")
    lines += ["", "Re-run with `--force-export` if the drop is legitimate (e.g. holiday pause)."]
    return "\n".join(lines) + "\n"


def format_freshness_alert(
    warnings: list[str],
    criticals: list[str],
    fetch_results: dict[str, tuple[int, str]],
    fetched_baseline: dict[str, int],
) -> str:
    """Markdown warning/alert written to warn.md when one or more sources had stale/partial fetches."""
    heading = (
        "# Knockdown ALERT: stale source (repeated scrape failures)"
        if criticals
        else "# Knockdown WARNING: degraded scrape"
    )
    lines = [
        heading,
        "",
        "Healthy sources were still exported, but one or more sources did not refresh cleanly:",
        "",
    ]
    for w in warnings:
        lines.append(f"- {w}")
    lines += ["", "| Source | Fetched | 14d median | Status |", "|---|---:|---:|---|"]
    for src in sorted(fetch_results):
        got, st = fetch_results[src]
        lines.append(f"| {src} | {got} | {fetched_baseline.get(src, 0)} | {st} |")
    return "\n".join(lines) + "\n"

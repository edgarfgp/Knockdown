"""Data-drop circuit breaker and scrape health checks.

Prevents a broken portal scrape or parser glitch from silently overwriting production lots.json / d1.sql
with a shrunken dataset (e.g. a locale change dropping 80% of judicial lots).
"""
from collections import Counter
import json
import os
from statistics import median


def baseline_counts(con, json_dir: str) -> dict[str, int]:
    """Per-source expected upcoming lot counts: max of previous lots.json and recent 7-day ok median."""
    counts: dict[str, int] = {}
    lots_path = os.path.join(json_dir, "lots.json")
    if os.path.exists(lots_path):
        try:
            with open(lots_path, encoding="utf-8") as fh:
                prev = json.load(fh)
            for src, n in Counter(l.get("source") for l in prev if l.get("source")).items():
                counts[src] = n
        except (OSError, ValueError):
            pass

    if con.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='scrape_runs'").fetchone():
        rows = con.execute(
            """SELECT source, upcoming FROM scrape_runs
               WHERE status = 'ok' AND upcoming IS NOT NULL
                 AND ts >= datetime('now', '-7 days')"""
        ).fetchall()
        by_src: dict[str, list[int]] = {}
        for r in rows:
            by_src.setdefault(r["source"], []).append(int(r["upcoming"]))
        for src, vals in by_src.items():
            med = int(round(median(vals)))
            counts[src] = max(counts.get(src, 0), med)
    return counts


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

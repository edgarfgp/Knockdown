#!/usr/bin/env bash
# Daily pipeline: scrape all provinces, fetch new details, enrich, score, bid, digest, commit.
set -euo pipefail
cd "$(dirname "$0")"

python3 -c "import playwright, anthropic" 2>/dev/null || pip install -q playwright anthropic --break-system-packages
if [ ! -x /usr/bin/google-chrome ] && ! ls ~/.cache/ms-playwright/chromium-* >/dev/null 2>&1; then
  python3 -m playwright install chromium
fi

python3 -m remates daily --concurrency 5

git add remates.db digest.md deals.csv deals.html
if ! git diff --cached --quiet; then
  git commit -q -m "Daily update $(date +%F)"
  git push -q
fi

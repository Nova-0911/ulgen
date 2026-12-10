#!/bin/sh
# Builds the site and the chart app into one folder nginx serves (deploy/nginx/ulgen.conf).
# Usage: deploy/build.sh [out-dir]   (default deploy/out; copy its contents to /var/www/ulgen)
set -eu
cd "$(dirname "$0")/.."
OUT="${1:-deploy/out}"
rm -rf "$OUT"
# Production links, whatever a local .env says: a developer's apps/site/.env points
# "Open chart" at localhost:5173, and the build would bake that into every page.
export PUBLIC_CHART_URL=/chart/
export VITE_SITE_URL=/
# Git Bash on Windows would rewrite "/chart/" into a Windows path.
export MSYS_NO_PATHCONV=1
pnpm --filter @ulgen/site build
pnpm --filter @ulgen/web build --base /chart/
mkdir -p "$OUT/chart"
cp -R apps/site/dist/. "$OUT/"
cp -R apps/web/dist/. "$OUT/chart/"
# The MT5 bridge downloads (apps/mt5-bridge/scripts/build.mjs, which runs on Windows only).
if node -e "process.exit(process.platform === 'win32' ? 0 : 1)"; then
  pnpm --filter @ulgen/mt5-bridge build
  mkdir -p "$OUT/downloads"
  cp apps/mt5-bridge/dist/* "$OUT/downloads/"
else
  echo "warning: not on Windows, the MT5 bridge downloads are left out" >&2
fi
test -f "$OUT/404.html" || { echo "404.html missing from the site build" >&2; exit 1; }
echo "built into $OUT"

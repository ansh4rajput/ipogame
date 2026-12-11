#!/usr/bin/env bash
# Start command for the single Render web service: API (internal port 4000) + website ($PORT).
# The website proxies /api/* to the API, so the browser talks to one address.
set -euo pipefail
cd "$(dirname "$0")/.."

npm run db:deploy
npm run seed -w @ipo/database   # first deploy: fake sample data; later deploys: skipped

API_PORT=4000 node --max-old-space-size=220 apps/api/dist/main.js &
API_PID=$!
cd apps/web
node --max-old-space-size=220 ../../node_modules/next/dist/bin/next start -p "${PORT:-3000}" &
WEB_PID=$!
trap 'kill $API_PID $WEB_PID 2>/dev/null || true' TERM INT
wait -n $API_PID $WEB_PID
exit 1

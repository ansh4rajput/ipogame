#!/usr/bin/env bash
# One-command local start for macOS (also works on Linux).
# Usage:  ./start-mac.sh            first run: sets up everything with 1,000 fake accounts
#         ./start-mac.sh --reset    wipe the test database and reseed
# Stop with Ctrl+C.
set -euo pipefail
cd "$(dirname "$0")"

say() { printf "\n\033[1;34m▶ %s\033[0m\n" "$*"; }
fail() { printf "\n\033[1;31m✖ %s\033[0m\n" "$*"; exit 1; }

# ── 1. Check tools ──
command -v node >/dev/null || fail "Node.js is not installed. Install the LTS version from https://nodejs.org, then run this again."
NODE_MAJOR=$(node -p 'process.versions.node.split(".")[0]')
[ "$NODE_MAJOR" -ge 20 ] || fail "Node.js $NODE_MAJOR is too old. Install the LTS version (20 or newer) from https://nodejs.org."
if [ "${SKIP_DOCKER:-0}" != "1" ]; then
  command -v docker >/dev/null || fail "Docker Desktop is not installed. Install it from https://www.docker.com/products/docker-desktop/, open it once, then run this again."
  docker info >/dev/null 2>&1 || fail "Docker Desktop is installed but not running. Open Docker Desktop, wait until it says 'Running', then run this again."
fi

# ── 2. Settings file with random secrets (created once) ──
if [ ! -f .env ]; then
  say "Creating .env with fresh random secrets"
  cp .env.example .env
  JWT=$(node -e 'console.log(require("crypto").randomBytes(32).toString("hex"))')
  PAN=$(node -e 'console.log(require("crypto").randomBytes(32).toString("hex"))')
  # portable in-place edit (macOS and Linux)
  node -e '
    const fs=require("fs");let s=fs.readFileSync(".env","utf8");
    s=s.replace(/JWT_SECRET=.*/,"JWT_SECRET=\"'"$JWT"'\"").replace(/PAN_HASH_KEY=.*/,"PAN_HASH_KEY=\"'"$PAN"'\"");
    fs.writeFileSync(".env",s);'
fi
[ -f apps/web/.env.local ] || echo 'NEXT_PUBLIC_API_URL=http://localhost:4000/api' > apps/web/.env.local
set -a; . ./.env; set +a

# ── 3. Database ──
if [ "${SKIP_DOCKER:-0}" != "1" ]; then
  say "Starting the database (Docker)"
  docker compose up -d postgres
  for i in $(seq 1 40); do
    docker compose exec -T postgres pg_isready -U ipo -d ipo_management >/dev/null 2>&1 && break
    sleep 1
    [ "$i" = 40 ] && fail "Database did not start. Check Docker Desktop."
  done
fi

# ── 4. Install and build (skipped when already done) ──
if [ ! -d node_modules ]; then
  say "Installing packages (first run takes a few minutes)"
  npm install --no-audit --no-fund
fi
say "Preparing the database"
npm run db:generate --silent
npm run db:deploy --silent
npm run build:shared --silent

if [ "${1:-}" = "--reset" ]; then
  say "Resetting test data"
  npm run seed -w @ipo/database --silent -- --reset
else
  npm run seed -w @ipo/database --silent
fi

if [ ! -d apps/api/dist ] || [ ! -d apps/web/.next ] || [ "${REBUILD:-0}" = "1" ]; then
  say "Building the app (first run only)"
  npm run build -w @ipo/api --silent
  npm run build -w @ipo/web --silent
fi

# ── 5. Run ──
say "Starting API and website"
cleanup() { kill "${API_PID:-}" "${WEB_PID:-}" 2>/dev/null || true; }
trap cleanup EXIT INT TERM
node apps/api/dist/main.js > api.log 2>&1 &
API_PID=$!
(cd apps/web && npx next start -p 3000 > ../../web.log 2>&1) &
WEB_PID=$!

for i in $(seq 1 60); do
  curl -sf http://localhost:4000/api/health >/dev/null 2>&1 && curl -sf http://localhost:3000/login >/dev/null 2>&1 && break
  sleep 1
  kill -0 $API_PID 2>/dev/null || { tail -20 api.log; fail "API stopped. Details above (also in api.log)."; }
  [ "$i" = 60 ] && fail "The app did not start in time. See api.log and web.log."
done

cat <<EOF

  ✅  IPO Management is running:  http://localhost:3000

  Sign in (fake test data):
     Super Admin ......... admin@example.test     / ${SEED_ADMIN_PASSWORD:-ChangeMe!2026}
     Manager + finance ... manager1@example.test  / same password
     Manager, no finance . manager2@example.test  / same password

  Keep this window open while testing. Press Ctrl+C to stop.
EOF
command -v open >/dev/null && open http://localhost:3000 || true
wait $API_PID

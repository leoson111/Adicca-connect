#!/usr/bin/env bash
# Run ADICCA Connect for a trial inside GitHub Codespaces (or locally with PostgreSQL).
# Trial limits: no self-hosted TURN server (Codespaces cannot expose UDP), so
# connections rely on direct peer-to-peer via public STUN. Most home and mobile
# networks work; strict corporate networks may not.
set -euo pipefail
cd "$(dirname "$0")/.."

# Database: unless DATABASE_URL is given, run a private PostgreSQL as the current user
# (no sudo, no password) on port 5433, with its data in ~/.adicca-pg.
if [ -z "${DATABASE_URL:-}" ]; then
  PGPORT_TRIAL=5433
  PGDATA_TRIAL="$HOME/.adicca-pg"
  PGBIN="$(ls -d /usr/lib/postgresql/*/bin 2>/dev/null | sort -V | tail -1)"
  if [ -z "$PGBIN" ]; then
    echo "==> Installing PostgreSQL (first run only, about 1 minute)"
    if ! { sudo -n apt-get update -qq && sudo -n env DEBIAN_FRONTEND=noninteractive apt-get install -y -qq postgresql >/dev/null; }; then
      echo "!! PostgreSQL is not installed and could not be installed without a password."
      echo "   Delete this codespace and create a new one from the repository page."
      exit 1
    fi
    PGBIN="$(ls -d /usr/lib/postgresql/*/bin | sort -V | tail -1)"
  fi
  if [ ! -f "$PGDATA_TRIAL/PG_VERSION" ]; then
    echo "==> Creating the trial database"
    "$PGBIN/initdb" -D "$PGDATA_TRIAL" -U postgres --auth=trust -E UTF8 >/dev/null
  fi
  if ! (exec 3<>/dev/tcp/127.0.0.1/$PGPORT_TRIAL) 2>/dev/null; then
    echo "==> Starting PostgreSQL"
    "$PGBIN/pg_ctl" -D "$PGDATA_TRIAL" -l "$PGDATA_TRIAL/server.log" -w \
      -o "-p $PGPORT_TRIAL -k /tmp -c listen_addresses=localhost" start >/dev/null
  fi
  "$PGBIN/psql" -h localhost -p $PGPORT_TRIAL -U postgres -tAc "SELECT 1 FROM pg_database WHERE datname='adicca'" postgres | grep -q 1 || \
    "$PGBIN/createdb" -h localhost -p $PGPORT_TRIAL -U postgres adicca
  export DATABASE_URL="postgresql://postgres@localhost:$PGPORT_TRIAL/adicca"
fi
if [ ! -d node_modules ]; then npm ci; fi
# Rebuild whenever the code changed (for example after git pull).
REV="$(git rev-parse HEAD 2>/dev/null || echo none)"
if [ ! -f web/dist/index.html ] || [ ! -f server/dist/index.js ] || [ "$(cat .trial-build-rev 2>/dev/null)" != "$REV" ]; then
  echo "==> Building (about 30 seconds)"
  npm run build >/dev/null && echo "$REV" > .trial-build-rev
fi
(cd server && npx prisma migrate deploy)

if [ -n "${CODESPACE_NAME:-}" ]; then
  PUBLIC_URL="https://${CODESPACE_NAME}-8080.${GITHUB_CODESPACES_PORT_FORWARDING_DOMAIN:-app.github.dev}"
  gh codespace ports visibility 8080:public -c "$CODESPACE_NAME" >/dev/null 2>&1 || \
    echo "!! Could not make port 8080 public automatically. In the PORTS tab, right-click port 8080 > Port Visibility > Public."
else
  PUBLIC_URL="${PUBLIC_URL:-http://localhost:8080}"
fi

PASS_FILE=.trial-admin-password
[ -f "$PASS_FILE" ] || (head -c 18 /dev/urandom | base64 | tr -d '/+=' > "$PASS_FILE")
export SUPER_ADMIN_EMAIL="${SUPER_ADMIN_EMAIL:-admin@adicca.local}"
export SUPER_ADMIN_PASSWORD="${SUPER_ADMIN_PASSWORD:-$(cat "$PASS_FILE")}"

echo
echo "============================================================"
echo " ADICCA Connect trial"
echo " Dashboard:  ${PUBLIC_URL}/admin"
echo " Email:      ${SUPER_ADMIN_EMAIL}"
echo " Password:   ${SUPER_ADMIN_PASSWORD}"
echo " (the account is created on first start only)"
echo "============================================================"
echo

cd server
# Codespaces port forwarding presents WebSocket requests with Origin http://localhost:8080.
EXTRA_WS_ORIGINS="http://localhost:8080" PUBLIC_URL="$PUBLIC_URL" NODE_ENV=production TRUST_PROXY=true STATIC_DIR="$(pwd)/../web/dist" PORT=8080 node dist/index.js

#!/usr/bin/env bash
# Run ADICCA Connect for a trial inside GitHub Codespaces (or locally with PostgreSQL).
# Trial limits: no self-hosted TURN server (Codespaces cannot expose UDP), so
# connections rely on direct peer-to-peer via public STUN. Most home and mobile
# networks work; strict corporate networks may not.
set -euo pipefail
cd "$(dirname "$0")/.."

export DATABASE_URL="${DATABASE_URL:-postgresql://postgres:postgres@localhost:5432/adicca}"

# Start the local PostgreSQL that the codespace installs, and create the database once.
db_up() { (exec 3<>/dev/tcp/127.0.0.1/5432) 2>/dev/null; }
if ! db_up; then
  if ! command -v pg_ctlcluster >/dev/null 2>&1 && ! [ -d /usr/lib/postgresql ]; then
    echo "==> Installing PostgreSQL (first run only, about 1 minute)"
    sudo apt-get update -qq && sudo DEBIAN_FRONTEND=noninteractive apt-get install -y -qq postgresql >/dev/null
  fi
  echo "==> Starting PostgreSQL"
  sudo service postgresql start >/dev/null
  for _ in $(seq 1 30); do db_up && break; sleep 1; done
fi
if [[ "$DATABASE_URL" == postgresql://postgres:postgres@localhost:5432/adicca ]] && [ -S /var/run/postgresql/.s.PGSQL.5432 ] && command -v sudo >/dev/null; then
  sudo -u postgres psql -q -c "ALTER USER postgres PASSWORD 'postgres'" >/dev/null
  sudo -u postgres psql -tAc "SELECT 1 FROM pg_database WHERE datname='adicca'" | grep -q 1 || \
    sudo -u postgres createdb adicca
fi
if [ ! -d node_modules ]; then npm ci; fi
if [ ! -f web/dist/index.html ] || [ ! -f server/dist/index.js ]; then npm run build; fi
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
PUBLIC_URL="$PUBLIC_URL" NODE_ENV=production TRUST_PROXY=true STATIC_DIR="$(pwd)/../web/dist" PORT=8080 node dist/index.js

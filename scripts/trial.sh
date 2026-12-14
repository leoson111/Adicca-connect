#!/usr/bin/env bash
# Run ADICCA Connect for a trial inside GitHub Codespaces (or locally with PostgreSQL).
# Trial limits: no self-hosted TURN server (Codespaces cannot expose UDP), so
# connections rely on direct peer-to-peer via public STUN. Most home and mobile
# networks work; strict corporate networks may not.
set -euo pipefail
cd "$(dirname "$0")/.."

export DATABASE_URL="${DATABASE_URL:-postgresql://postgres:postgres@localhost:5432/adicca}"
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

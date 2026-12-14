#!/usr/bin/env bash
# Run ADICCA Connect for a trial inside GitHub Codespaces (or locally).
# Trial limits: no self-hosted TURN server (Codespaces cannot expose UDP), so
# connections rely on direct peer-to-peer via public STUN. Most home and mobile
# networks work; strict corporate networks may not. Sessions live in memory.
set -euo pipefail
cd "$(dirname "$0")/.."

if [ ! -d node_modules ]; then npm ci; fi
if [ ! -f web/dist/index.html ] || [ ! -f server/dist/index.js ]; then npm run build; fi

if [ -n "${CODESPACE_NAME:-}" ]; then
  PUBLIC_URL="https://${CODESPACE_NAME}-8080.${GITHUB_CODESPACES_PORT_FORWARDING_DOMAIN:-app.github.dev}"
  # Make the port reachable from phones and other computers.
  gh codespace ports visibility 8080:public -c "$CODESPACE_NAME" >/dev/null 2>&1 || \
    echo "!! Could not make port 8080 public automatically. In the PORTS tab, right-click port 8080 > Port Visibility > Public."
else
  PUBLIC_URL="${PUBLIC_URL:-http://localhost:8080}"
fi

PASS_FILE=.trial-admin-password
if [ -z "${ADMIN_PASSWORD:-}" ]; then
  [ -f "$PASS_FILE" ] || (head -c 18 /dev/urandom | base64 | tr -d '/+=' > "$PASS_FILE")
  ADMIN_PASSWORD="$(cat "$PASS_FILE")"
fi

echo
echo "============================================================"
echo " ADICCA Connect trial"
echo " Dashboard:      ${PUBLIC_URL}/admin"
echo " Admin password: ${ADMIN_PASSWORD}"
echo "============================================================"
echo

cd server
PUBLIC_URL="$PUBLIC_URL" ADMIN_PASSWORD="$ADMIN_PASSWORD" NODE_ENV=production TRUST_PROXY=true \
  STATIC_DIR="$(pwd)/../web/dist" PORT=8080 node dist/index.js

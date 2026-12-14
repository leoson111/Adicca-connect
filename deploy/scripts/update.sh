#!/usr/bin/env bash
# Upgrade to the latest code. Rollback: git checkout <previous-tag-or-commit> && ./scripts/update.sh
set -euo pipefail
cd "$(dirname "$0")/.."
PREV="$(git rev-parse HEAD)"
git pull --ff-only
if ! docker compose up -d --build; then
  echo "Build failed, rolling back to $PREV"; git checkout "$PREV"; docker compose up -d --build
fi
docker compose ps
echo "Note: active sessions are kept in memory and end when the app restarts."

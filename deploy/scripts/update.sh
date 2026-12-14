#!/usr/bin/env bash
# Upgrade to the latest code: backup, pull, rebuild, migrate (on app start).
# Rollback: ./scripts/update.sh <commit-or-tag>   (restore the pre-upgrade backup if a migration must be undone)
set -euo pipefail
cd "$(dirname "$0")/.."
PREV="$(git rev-parse HEAD)"
./scripts/backup.sh
if [ -n "${1:-}" ]; then git fetch --all --tags && git checkout "$1"; else git pull --ff-only; fi
if ! docker compose up -d --build; then
  echo "Update failed, rolling back to $PREV"; git checkout "$PREV"; docker compose up -d --build
fi
docker compose ps
echo "Previous version: $PREV"

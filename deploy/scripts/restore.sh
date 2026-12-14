#!/usr/bin/env bash
# Restore a backup made by backup.sh. Usage: ./scripts/restore.sh data/backups/adicca-<stamp>.sql.gz
# This REPLACES the current database contents. The app is stopped during the restore.
set -euo pipefail
cd "$(dirname "$0")/.."
FILE="${1:?usage: restore.sh <backup.sql.gz>}"
read -r -p "Replace the current database with $FILE? Type RESTORE to continue: " ok
[ "$ok" = "RESTORE" ] || { echo "Cancelled"; exit 1; }
docker compose stop app
docker compose exec -T db psql -U adicca -d postgres -c "DROP DATABASE IF EXISTS adicca WITH (FORCE);" -c "CREATE DATABASE adicca OWNER adicca;"
gunzip -c "$FILE" | docker compose exec -T db psql -U adicca -d adicca -q
docker compose start app
echo "Restored $FILE"

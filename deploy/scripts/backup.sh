#!/usr/bin/env bash
# Database backup: compressed pg_dump into deploy/data/backups. Keeps 14 daily and 8 weekly copies.
# Copy deploy/data/backups off the server too (for example with rclone or the provider's snapshot feature).
set -euo pipefail
cd "$(dirname "$0")/.."
mkdir -p data/backups
STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
FILE="data/backups/adicca-${STAMP}.sql.gz"
docker compose exec -T db pg_dump -U adicca -d adicca --no-owner | gzip -9 > "$FILE"
chmod 600 "$FILE"
if [ "$(date -u +%u)" = "7" ]; then cp "$FILE" "data/backups/weekly-adicca-${STAMP}.sql.gz"; fi
ls -1t data/backups/adicca-*.sql.gz 2>/dev/null | tail -n +15 | xargs -r rm -f
ls -1t data/backups/weekly-adicca-*.sql.gz 2>/dev/null | tail -n +9 | xargs -r rm -f
echo "$(date -u) backup ok: $FILE ($(du -h "$FILE" | cut -f1))"

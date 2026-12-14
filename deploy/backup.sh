#!/usr/bin/env bash
# Kerno backup: database (pg_dump, custom format) + uploaded files. Keeps the last KEEP_DAYS days.
# Usage (from anywhere): bash deploy/backup.sh
#   BACKUP_DIR  destination directory (default: <repo>/backups)
#   KEEP_DAYS   days of backups to keep (default: 14)
# Works with the Compose project in the repository root (including docker-compose.override.yml).
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
DEST="${BACKUP_DIR:-$ROOT/backups}"
KEEP_DAYS="${KEEP_DAYS:-14}"
STAMP="$(date +%F_%H%M)"
mkdir -p "$DEST"
chmod 700 "$DEST"
cd "$ROOT"
docker compose exec -T db sh -c 'pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Fc' > "$DEST/db_$STAMP.dump"
docker compose exec -T app tar czf - -C /data/uploads . > "$DEST/uploads_$STAMP.tgz"
find "$DEST" -maxdepth 1 \( -name 'db_*.dump' -o -name 'uploads_*.tgz' \) -mtime +"$KEEP_DAYS" -delete
echo "$(date '+%F %T') backup OK -> $DEST/db_$STAMP.dump ($(du -h "$DEST/db_$STAMP.dump" | cut -f1)) + uploads_$STAMP.tgz"

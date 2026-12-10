#!/usr/bin/env bash
# Backup del database (pg_dump formato custom, compresso) in backups/.
# Uso:
#   scripts/backup.sh                       # via container docker compose "db"
#   DATABASE_URL=postgres://... scripts/backup.sh   # via pg_dump locale
# Variabili: BACKUP_DIR (default backups), BACKUP_KEEP_DAYS (default 14), COMPOSE_PROJECT (default brigata)
set -euo pipefail

BACKUP_DIR="${BACKUP_DIR:-backups}"
KEEP_DAYS="${BACKUP_KEEP_DAYS:-14}"
STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
mkdir -p "$BACKUP_DIR"
chmod 700 "$BACKUP_DIR"
OUT="$BACKUP_DIR/brigata-$STAMP.dump"
# Si scrive su un file temporaneo e lo si rinomina solo a dump completato:
# un backup interrotto non lascia mai un .dump incompleto che sembri valido.
TMP="$OUT.tmp"
trap 'rm -f "$TMP"' EXIT
umask 077

if [[ -n "${DATABASE_URL:-}" ]]; then
  pg_dump --format=custom --compress=6 --no-owner --dbname="$DATABASE_URL" --file="$TMP"
else
  docker compose -p "${COMPOSE_PROJECT:-brigata}" exec -T db \
    pg_dump --format=custom --compress=6 --no-owner -U brigata -d brigata > "$TMP"
fi

if [[ ! -s "$TMP" ]]; then
  echo "ERRORE: backup vuoto ($OUT)" >&2
  exit 1
fi
chmod 600 "$TMP"
mv "$TMP" "$OUT"
echo "Backup creato: $OUT ($(du -h "$OUT" | cut -f1))"

find "$BACKUP_DIR" -name 'brigata-*.dump' -type f -mtime +"$KEEP_DAYS" -print -delete | sed 's/^/Rimosso (oltre la conservazione): /'

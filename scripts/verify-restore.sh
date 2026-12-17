#!/usr/bin/env bash
# Verifica che un backup sia ripristinabile: backup -> ripristino in un DB temporaneo ->
# confronto dei conteggi delle tabelle -> eliminazione del DB temporaneo.
# Richiede il container docker compose "db" in esecuzione.
set -euo pipefail

# shellcheck source=lib-backup-crypto.sh
source "$(dirname "$0")/lib-backup-crypto.sh"
trap cleanup_plain EXIT

PROJECT="${COMPOSE_PROJECT:-brigata}"
TMPDB="brigata_restore_check"
dc() { docker compose -p "$PROJECT" exec -T db "$@"; }

BACKUP_OUTPUT="$(BACKUP_DIR="${BACKUP_DIR:-backups}" "$(dirname "$0")/backup.sh")"
echo "$BACKUP_OUTPUT"
FILE="$(printf '%s\n' "$BACKUP_OUTPUT" | sed -n 's/^Backup creato: \(.*\) (.*/\1/p')"
MEDIA_FILE="$(printf '%s\n' "$BACKUP_OUTPUT" | sed -n 's/^Backup foto creato: \(.*\) (.*/\1/p')"
echo "Verifica di: $FILE"
plain_path "$FILE"; PLAIN="$PLAIN_RESULT"

dc dropdb -U brigata --if-exists "$TMPDB"
dc createdb -U brigata "$TMPDB"
trap 'cleanup_plain; dc dropdb -U brigata --if-exists "$TMPDB" >/dev/null 2>&1 || true' EXIT
dc pg_restore --no-owner -U brigata -d "$TMPDB" < "$PLAIN"

QUERY="SELECT relname, n FROM (SELECT c.relname, (xpath('/row/n/text()', query_to_xml(format('select count(*) as n from %I', c.relname), false, true, '')))[1]::text::bigint AS n FROM pg_class c JOIN pg_namespace ns ON ns.oid=c.relnamespace WHERE ns.nspname='public' AND c.relkind='r') t ORDER BY relname;"
ORIG="$(mktemp)"; REST="$(mktemp)"
trap 'cleanup_plain; rm -f "$ORIG" "$REST"; dc dropdb -U brigata --if-exists "$TMPDB" >/dev/null 2>&1 || true' EXIT
dc psql -U brigata -d brigata -At -c "$QUERY" > "$ORIG"
dc psql -U brigata -d "$TMPDB" -At -c "$QUERY" > "$REST"

if diff -u "$ORIG" "$REST"; then
  echo "OK: $(wc -l < "$ORIG") tabelle, conteggi identici tra database e ripristino."
else
  echo "ERRORE: i conteggi differiscono." >&2
  exit 1
fi

# Foto: l'archivio deve essere leggibile e contenere gli stessi file presenti ora nel volume.
if [[ -n "$MEDIA_FILE" ]]; then
  plain_path "$MEDIA_FILE"; MEDIA_PLAIN="$PLAIN_RESULT"
  tar tzf "$MEDIA_PLAIN" > /dev/null || { echo "ERRORE: archivio foto non leggibile: $MEDIA_FILE" >&2; exit 1; }
  IN_ARCHIVE="$(tar tzf "$MEDIA_PLAIN" | grep -vc '/$' || true)"
  if [[ -n "${MEDIA_DIR:-}" ]]; then
    LIVE="$(find "$MEDIA_DIR" -type f | wc -l)"
  else
    LIVE="$(docker compose -p "$PROJECT" exec -T app find /data/media -type f | wc -l)"
  fi
  if [[ "$IN_ARCHIVE" -eq "$LIVE" ]]; then
    echo "OK: archivio foto leggibile, $IN_ARCHIVE file (come nel volume)."
  else
    echo "ERRORE: l'archivio foto ha $IN_ARCHIVE file, il volume ne ha $LIVE." >&2
    exit 1
  fi
else
  echo "Foto: nessun archivio creato (nessuna foto, oppure container app non in esecuzione e MEDIA_DIR non impostata)."
fi

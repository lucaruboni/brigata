#!/usr/bin/env bash
# Verifica che un backup sia ripristinabile: backup -> ripristino in un DB temporaneo ->
# confronto dei conteggi delle tabelle -> eliminazione del DB temporaneo.
# Richiede il container docker compose "db" in esecuzione.
set -euo pipefail

PROJECT="${COMPOSE_PROJECT:-brigata}"
TMPDB="brigata_restore_check"
dc() { docker compose -p "$PROJECT" exec -T db "$@"; }

FILE="$(BACKUP_DIR="${BACKUP_DIR:-backups}" "$(dirname "$0")/backup.sh" | sed -n 's/^Backup creato: \(.*\) (.*/\1/p')"
echo "Verifica di: $FILE"

dc dropdb -U brigata --if-exists "$TMPDB"
dc createdb -U brigata "$TMPDB"
trap 'dc dropdb -U brigata --if-exists "$TMPDB" >/dev/null 2>&1 || true' EXIT
dc pg_restore --no-owner -U brigata -d "$TMPDB" < "$FILE"

QUERY="SELECT relname, n FROM (SELECT c.relname, (xpath('/row/n/text()', query_to_xml(format('select count(*) as n from %I', c.relname), false, true, '')))[1]::text::bigint AS n FROM pg_class c JOIN pg_namespace ns ON ns.oid=c.relnamespace WHERE ns.nspname='public' AND c.relkind='r') t ORDER BY relname;"
ORIG="$(mktemp)"; REST="$(mktemp)"
trap 'rm -f "$ORIG" "$REST"; dc dropdb -U brigata --if-exists "$TMPDB" >/dev/null 2>&1 || true' EXIT
dc psql -U brigata -d brigata -At -c "$QUERY" > "$ORIG"
dc psql -U brigata -d "$TMPDB" -At -c "$QUERY" > "$REST"

if diff -u "$ORIG" "$REST"; then
  echo "OK: $(wc -l < "$ORIG") tabelle, conteggi identici tra database e ripristino."
else
  echo "ERRORE: i conteggi differiscono." >&2
  exit 1
fi

#!/usr/bin/env bash
# Ripristino di un backup creato con backup.sh.
# Uso: scripts/restore.sh backups/brigata-XXXX.dump [database_destinazione]
# ATTENZIONE: sovrascrive il contenuto del database di destinazione (default: brigata).
set -euo pipefail

FILE="${1:?Indica il file .dump da ripristinare}"
TARGET="${2:-brigata}"
[[ -s "$FILE" ]] || { echo "File non trovato o vuoto: $FILE" >&2; exit 1; }

if [[ "${CONFIRM:-}" != "si" ]]; then
  read -r -p "Ripristinare $FILE nel database '$TARGET'? I dati attuali verranno sostituiti. Scrivi 'si': " ans
  [[ "$ans" == "si" ]] || { echo "Annullato."; exit 1; }
fi

if [[ -n "${DATABASE_URL:-}" ]]; then
  pg_restore --clean --if-exists --no-owner --dbname="$DATABASE_URL" "$FILE"
else
  docker compose -p "${COMPOSE_PROJECT:-brigata}" exec -T db \
    pg_restore --clean --if-exists --no-owner -U brigata -d "$TARGET" < "$FILE"
fi
echo "Ripristino completato in '$TARGET'."

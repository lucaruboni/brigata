#!/usr/bin/env bash
# Ripristino di un backup creato con backup.sh.
# Uso: scripts/restore.sh backups/brigata-XXXX.dump [database_destinazione]
# Se accanto al dump c'è l'archivio delle foto (brigata-XXXX-media.tar.gz) viene ripristinato anch'esso,
# sostituendo il contenuto di /data/media nel container app (o di MEDIA_DIR, se impostata).
# Backup cifrati (.dump.gpg / -media.tar.gz.gpg): vedi lib-backup-crypto.sh (serve la chiave privata nel portachiavi
# oppure BACKUP_GPG_PASSPHRASE_FILE); i file in chiaro temporanei vengono cancellati alla fine.
# ATTENZIONE: sovrascrive il contenuto del database di destinazione (default: brigata) e le foto.
set -euo pipefail

# shellcheck source=lib-backup-crypto.sh
source "$(dirname "$0")/lib-backup-crypto.sh"
trap cleanup_plain EXIT

FILE="${1:?Indica il file .dump da ripristinare}"
TARGET="${2:-brigata}"
[[ -s "$FILE" ]] || { echo "File non trovato o vuoto: $FILE" >&2; exit 1; }

if [[ "${CONFIRM:-}" != "si" ]]; then
  read -r -p "Ripristinare $FILE nel database '$TARGET'? I dati attuali verranno sostituiti. Scrivi 'si': " ans
  [[ "$ans" == "si" ]] || { echo "Annullato."; exit 1; }
fi

crypto_check
plain_path "$FILE"; DUMP="$PLAIN_RESULT"
if [[ -n "${DATABASE_URL:-}" ]]; then
  pg_restore --clean --if-exists --no-owner --dbname="$DATABASE_URL" "$DUMP"
else
  docker compose -p "${COMPOSE_PROJECT:-brigata}" exec -T db \
    pg_restore --clean --if-exists --no-owner -U brigata -d "$TARGET" < "$DUMP"
fi
echo "Ripristino completato in '$TARGET'."

BASE="${FILE%.gpg}"
MEDIA_ARCHIVE="${BASE%.dump}-media.tar.gz"
[[ "$FILE" == *.gpg ]] && MEDIA_ARCHIVE="$MEDIA_ARCHIVE.gpg"
PROJECT="${COMPOSE_PROJECT:-brigata}"
if [[ -s "$MEDIA_ARCHIVE" ]]; then
  plain_path "$MEDIA_ARCHIVE"; MEDIA_PLAIN="$PLAIN_RESULT"
  tar tzf "$MEDIA_PLAIN" > /dev/null || { echo "ERRORE: archivio foto non valido: $MEDIA_ARCHIVE" >&2; exit 1; }
  if [[ -n "${MEDIA_DIR:-}" ]]; then
    mkdir -p "$MEDIA_DIR"
    find "$MEDIA_DIR" -mindepth 1 -delete
    tar xzf "$MEDIA_PLAIN" --no-same-owner -C "$MEDIA_DIR"
    echo "Foto ripristinate in '$MEDIA_DIR'."
  elif docker compose -p "$PROJECT" ps --status running --services 2>/dev/null | grep -qx app; then
    docker compose -p "$PROJECT" exec -T app sh -c 'find /data/media -mindepth 1 -delete && tar xzf - --no-same-owner -C /data/media' < "$MEDIA_PLAIN"
    echo "Foto ripristinate in /data/media (container app)."
  else
    echo "Nota: container app non in esecuzione e MEDIA_DIR non impostata: le foto NON sono state ripristinate ($MEDIA_ARCHIVE)." >&2
  fi
else
  echo "Nessun archivio foto accanto al dump ($MEDIA_ARCHIVE): foto non toccate."
fi

#!/usr/bin/env bash
# Ripristino di un backup creato con backup.sh.
# Uso: scripts/restore.sh backups/brigata-XXXX.dump [database_destinazione]
# Se accanto al dump c'è l'archivio delle foto (brigata-XXXX-media.tar.gz) viene ripristinato anch'esso,
# sostituendo il contenuto di /data/media nel container app (o di MEDIA_DIR, se impostata).
# ATTENZIONE: sovrascrive il contenuto del database di destinazione (default: brigata) e le foto.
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

MEDIA_ARCHIVE="${FILE%.dump}-media.tar.gz"
PROJECT="${COMPOSE_PROJECT:-brigata}"
if [[ -s "$MEDIA_ARCHIVE" ]]; then
  tar tzf "$MEDIA_ARCHIVE" > /dev/null || { echo "ERRORE: archivio foto non valido: $MEDIA_ARCHIVE" >&2; exit 1; }
  if [[ -n "${MEDIA_DIR:-}" ]]; then
    mkdir -p "$MEDIA_DIR"
    find "$MEDIA_DIR" -mindepth 1 -delete
    tar xzf "$MEDIA_ARCHIVE" --no-same-owner -C "$MEDIA_DIR"
    echo "Foto ripristinate in '$MEDIA_DIR'."
  elif docker compose -p "$PROJECT" ps --status running --services 2>/dev/null | grep -qx app; then
    docker compose -p "$PROJECT" exec -T app sh -c 'find /data/media -mindepth 1 -delete && tar xzf - --no-same-owner -C /data/media' < "$MEDIA_ARCHIVE"
    echo "Foto ripristinate in /data/media (container app)."
  else
    echo "Nota: container app non in esecuzione e MEDIA_DIR non impostata: le foto NON sono state ripristinate ($MEDIA_ARCHIVE)." >&2
  fi
else
  echo "Nessun archivio foto accanto al dump ($MEDIA_ARCHIVE): foto non toccate."
fi

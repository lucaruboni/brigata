#!/usr/bin/env bash
# Backup del database (pg_dump formato custom, compresso) e delle foto delle ricette in backups/.
# Uso:
#   scripts/backup.sh                       # via container docker compose "db" (e "app" per le foto)
#   DATABASE_URL=postgres://... scripts/backup.sh   # via pg_dump locale
#   MEDIA_DIR=backend/media scripts/backup.sh       # foto da una cartella locale (sviluppo senza container app)
# Produce brigata-<data>.dump e, se ci sono foto, brigata-<data>-media.tar.gz (stessa data: vanno usati insieme).
# Le foto stanno nel volume "media" (/data/media nel container app); se il container app non è in esecuzione e
# MEDIA_DIR non è impostata, le foto non vengono salvate e lo script lo dice chiaramente.
# Variabili: BACKUP_DIR (default backups), BACKUP_KEEP_DAYS (default 14), COMPOSE_PROJECT (default brigata), MEDIA_DIR
# Cifratura opzionale (spenta di default): BACKUP_GPG_RECIPIENT o BACKUP_GPG_PASSPHRASE_FILE, vedi lib-backup-crypto.sh
# e docs/operazioni/backup-ripristino.md. I file cifrati finiscono in .dump.gpg e -media.tar.gz.gpg.
set -euo pipefail

# shellcheck source=lib-backup-crypto.sh
source "$(dirname "$0")/lib-backup-crypto.sh"
crypto_check
SUFFIX="$(crypto_suffix)"

BACKUP_DIR="${BACKUP_DIR:-backups}"
KEEP_DAYS="${BACKUP_KEEP_DAYS:-14}"
STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
mkdir -p "$BACKUP_DIR"
chmod 700 "$BACKUP_DIR"
OUT="$BACKUP_DIR/brigata-$STAMP.dump$SUFFIX"
# Si scrive su un file temporaneo e lo si rinomina solo a dump completato:
# un backup interrotto non lascia mai un .dump incompleto che sembri valido.
TMP="$BACKUP_DIR/brigata-$STAMP.dump.tmp"
trap 'rm -f "$TMP" "$OUT.tmp"' EXIT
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
if crypto_enabled; then
  encrypt_file "$TMP" "$OUT.tmp"
  TMP="$OUT.tmp"
fi
chmod 600 "$TMP"
mv "$TMP" "$OUT"
echo "Backup creato: $OUT ($(du -h "$OUT" | cut -f1))"
crypto_enabled && echo "Cifrato con GnuPG ($([[ -n "${BACKUP_GPG_RECIPIENT:-}" ]] && echo chiave pubblica || echo frase segreta))." || echo "ATTENZIONE: backup NON cifrato (imposta BACKUP_GPG_RECIPIENT o BACKUP_GPG_PASSPHRASE_FILE per cifrarlo)."

# --- foto delle ricette -----------------------------------------------------------------------------
MEDIA_OUT="$BACKUP_DIR/brigata-$STAMP-media.tar.gz$SUFFIX"
MEDIA_TMP="$BACKUP_DIR/brigata-$STAMP-media.tar.gz.tmp"
trap 'rm -f "$TMP" "$OUT.tmp" "$MEDIA_TMP" "$MEDIA_OUT.tmp"' EXIT
PROJECT="${COMPOSE_PROJECT:-brigata}"
if [[ -n "${MEDIA_DIR:-}" ]]; then
  if [[ -d "$MEDIA_DIR" ]]; then
    tar czf "$MEDIA_TMP" -C "$MEDIA_DIR" .
  else
    echo "Nota: MEDIA_DIR '$MEDIA_DIR' non esiste: nessuna foto da salvare."
  fi
elif docker compose -p "$PROJECT" ps --status running --services 2>/dev/null | grep -qx app; then
  docker compose -p "$PROJECT" exec -T app tar czf - -C /data/media . > "$MEDIA_TMP"
else
  echo "Nota: container app non in esecuzione e MEDIA_DIR non impostata: le foto NON sono state salvate."
fi
if [[ -s "$MEDIA_TMP" ]]; then
  # Archivio senza foto (solo directory): inutile, si scarta.
  if [[ "$(tar tzf "$MEDIA_TMP" | grep -vc '/$')" -gt 0 ]]; then
    if crypto_enabled; then
      encrypt_file "$MEDIA_TMP" "$MEDIA_OUT.tmp"
      MEDIA_TMP="$MEDIA_OUT.tmp"
    fi
    chmod 600 "$MEDIA_TMP"
    mv "$MEDIA_TMP" "$MEDIA_OUT"
    echo "Backup foto creato: $MEDIA_OUT ($(du -h "$MEDIA_OUT" | cut -f1))"
  else
    echo "Nessuna foto presente: archivio foto non creato."
  fi
fi

find "$BACKUP_DIR" \( -name 'brigata-*.dump' -o -name 'brigata-*-media.tar.gz' -o -name 'brigata-*.dump.gpg' -o -name 'brigata-*-media.tar.gz.gpg' \) -type f -mtime +"$KEEP_DAYS" -print -delete | sed 's/^/Rimosso (oltre la conservazione): /'

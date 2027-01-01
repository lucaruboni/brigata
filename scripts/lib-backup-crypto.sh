#!/usr/bin/env bash
# Cifratura opzionale dei backup (GnuPG). Da includere con: source "$(dirname "$0")/lib-backup-crypto.sh"
# Spenta di default. Due modalità (mai nel repository: indica solo il percorso di un file o l'id di una chiave):
#   BACKUP_GPG_RECIPIENT=<id o email della chiave pubblica>   chiave pubblica: sul server non serve alcun segreto
#                                                              (consigliata: la chiave privata resta altrove)
#   BACKUP_GPG_PASSPHRASE_FILE=/percorso/file                  cifratura simmetrica AES-256 con frase segreta in un file
#                                                              (permessi 600, fuori dal repository)
# I file cifrati prendono il suffisso .gpg (brigata-<data>.dump.gpg, brigata-<data>-media.tar.gz.gpg).
# Il ripristino riconosce il suffisso: serve la chiave privata nel portachiavi (modalità a chiave pubblica) o la
# stessa BACKUP_GPG_PASSPHRASE_FILE (modalità simmetrica).

crypto_enabled() { [[ -n "${BACKUP_GPG_RECIPIENT:-}" || -n "${BACKUP_GPG_PASSPHRASE_FILE:-}" ]]; }

crypto_check() {
  if [[ -n "${BACKUP_GPG_RECIPIENT:-}" && -n "${BACKUP_GPG_PASSPHRASE_FILE:-}" ]]; then
    echo "ERRORE: imposta solo una tra BACKUP_GPG_RECIPIENT e BACKUP_GPG_PASSPHRASE_FILE." >&2
    return 1
  fi
  if { crypto_enabled || [[ "${1:-}" == "decrypt" ]]; } && ! command -v gpg > /dev/null; then
    echo "ERRORE: gpg non è installato (necessario per la cifratura dei backup)." >&2
    return 1
  fi
  if [[ -n "${BACKUP_GPG_PASSPHRASE_FILE:-}" && ! -s "$BACKUP_GPG_PASSPHRASE_FILE" ]]; then
    echo "ERRORE: file della frase segreta non trovato o vuoto: $BACKUP_GPG_PASSPHRASE_FILE" >&2
    return 1
  fi
}

# crypto_suffix -> ".gpg" se la cifratura è attiva, altrimenti vuoto
crypto_suffix() { crypto_enabled && printf '.gpg' || true; }

# encrypt_file IN OUT: cifra IN in OUT (i dati sono già compressi: nessuna ulteriore compressione) e cancella IN
encrypt_file() {
  local in="$1" out="$2"
  if [[ -n "${BACKUP_GPG_RECIPIENT:-}" ]]; then
    gpg --batch --yes --quiet -z 0 --trust-model always --encrypt --recipient "$BACKUP_GPG_RECIPIENT" --output "$out" "$in"
  else
    gpg --batch --yes --quiet -z 0 --pinentry-mode loopback --passphrase-file "$BACKUP_GPG_PASSPHRASE_FILE" \
      --symmetric --cipher-algo AES256 --output "$out" "$in"
  fi
  [[ -s "$out" ]] || { echo "ERRORE: cifratura non riuscita: $out" >&2; return 1; }
  rm -f "$in"
}

# decrypt_file IN OUT: decifra un file .gpg in OUT (la frase segreta, se serve, da BACKUP_GPG_PASSPHRASE_FILE)
decrypt_file() {
  local in="$1" out="$2"
  if [[ -n "${BACKUP_GPG_PASSPHRASE_FILE:-}" ]]; then
    gpg --batch --yes --quiet --pinentry-mode loopback --passphrase-file "$BACKUP_GPG_PASSPHRASE_FILE" --decrypt --output "$out" "$in"
  else
    gpg --batch --yes --quiet --decrypt --output "$out" "$in"
  fi
  [[ -s "$out" ]] || { echo "ERRORE: decifratura non riuscita: $in" >&2; return 1; }
}

# plain_path FILE: imposta PLAIN_RESULT al percorso di una copia in chiaro (temporanea, permessi 600) se FILE è
# cifrato, altrimenti a FILE stesso. Non si usa in una sostituzione di comando $(...): l'elenco delle copie
# temporanee da cancellare (cleanup_plain, da agganciare a trap EXIT) deve restare nella shell chiamante.
PLAIN_TMP_FILES=()
PLAIN_RESULT=""
plain_path() {
  local f="$1" tmp
  PLAIN_RESULT="$f"
  if [[ "$f" == *.gpg ]]; then
    crypto_check decrypt || return 1
    tmp="$(umask 077; mktemp "${TMPDIR:-/tmp}/brigata-plain.XXXXXX")"
    PLAIN_TMP_FILES+=("$tmp")
    decrypt_file "$f" "$tmp" || return 1
    PLAIN_RESULT="$tmp"
  fi
}
cleanup_plain() { [[ ${#PLAIN_TMP_FILES[@]} -eq 0 ]] || rm -f "${PLAIN_TMP_FILES[@]}"; }

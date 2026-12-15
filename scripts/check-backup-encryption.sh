#!/usr/bin/env bash
# Prova locale (senza database né container) della cifratura opzionale dei backup: usa pg_dump/pg_restore finti,
# una cartella foto di prova e un portachiavi GnuPG temporaneo. Non scrive nulla fuori da una cartella temporanea.
# Uso: scripts/check-backup-encryption.sh
set -euo pipefail

HERE="$(cd "$(dirname "$0")" && pwd)"
command -v gpg > /dev/null || { echo "gpg non installato: prova saltata." >&2; exit 0; }
W="$(mktemp -d)"
trap 'for h in gnupg gnupg-server gnupg-restore; do gpgconf --homedir "$W/$h" --kill gpg-agent >/dev/null 2>&1 || true; done; rm -rf "$W"' EXIT
export GNUPGHOME="$W/gnupg" && mkdir -m 700 "$GNUPGHOME"
mkdir -p "$W/bin" "$W/media/recipes/1"
printf 'FOTO-FITTIZIA' > "$W/media/recipes/1/a.jpg"

# pg_dump finto: scrive un contenuto riconoscibile nel file indicato; pg_restore finto: salva ciò che riceve
cat > "$W/bin/pg_dump" <<'SH'
#!/usr/bin/env bash
for a in "$@"; do case "$a" in --file=*) printf 'DATI-RISERVATI-DEL-DB' > "${a#--file=}";; esac; done
SH
cat > "$W/bin/pg_restore" <<'SH'
#!/usr/bin/env bash
for a in "$@"; do last="$a"; done
cat "$last" > "$RESTORED_OUT"
SH
chmod +x "$W/bin/pg_dump" "$W/bin/pg_restore"
export PATH="$W/bin:$PATH" DATABASE_URL=postgres://finto RESTORED_OUT="$W/restored.out" MEDIA_DIR="$W/media" CONFIRM=si
ok() { echo "OK: $1"; }
fail() { echo "ERRORE: $1" >&2; exit 1; }

# 0) senza cifratura: nessun cambiamento (file .dump in chiaro) e avviso esplicito
B0="$W/b0"; out="$(BACKUP_DIR="$B0" "$HERE/backup.sh")"
echo "$out" | grep -q "NON cifrato" || fail "manca l'avviso di backup non cifrato"
ls "$B0"/brigata-*.dump > /dev/null || fail "backup in chiaro non creato"
grep -q DATI-RISERVATI "$B0"/brigata-*.dump && ok "senza cifratura il backup resta in chiaro (comportamento di prima)"

# 1) frase segreta (simmetrica)
printf 'frase-di-prova-non-segreta-0123456789' > "$W/pass" && chmod 600 "$W/pass"
B1="$W/b1"; BACKUP_GPG_PASSPHRASE_FILE="$W/pass" BACKUP_DIR="$B1" "$HERE/backup.sh" > "$W/o1"
D1="$(ls "$B1"/brigata-*.dump.gpg)"; M1="$(ls "$B1"/brigata-*-media.tar.gz.gpg)"
ls "$B1" | grep -E '\.(dump|tar\.gz)$|\.tmp$' && fail "restano file in chiaro o temporanei"
grep -q DATI-RISERVATI "$D1" && fail "il dump cifrato contiene il testo in chiaro"
[[ "$(stat -c %a "$D1")" == 600 && "$(stat -c %a "$B1")" == 700 ]] || fail "permessi non 600/700"
ok "frase segreta: .dump.gpg e media .gpg creati, nessun file in chiaro, permessi 600/700"
rm -rf "$W/media.restored"; : > "$RESTORED_OUT"
BACKUP_GPG_PASSPHRASE_FILE="$W/pass" MEDIA_DIR="$W/media.restored" "$HERE/restore.sh" "$D1" > /dev/null
[[ "$(cat "$RESTORED_OUT")" == "DATI-RISERVATI-DEL-DB" ]] || fail "dump ripristinato diverso"
[[ "$(cat "$W/media.restored/recipes/1/a.jpg")" == "FOTO-FITTIZIA" ]] || fail "foto ripristinate diverse"
ls "${TMPDIR:-/tmp}"/brigata-plain.* 2>/dev/null && fail "copia in chiaro temporanea non cancellata"
ok "frase segreta: ripristino di dump e foto identico, copie temporanee cancellate"
printf 'frase-sbagliata' > "$W/wrong"
if BACKUP_GPG_PASSPHRASE_FILE="$W/wrong" "$HERE/restore.sh" "$D1" > /dev/null 2>&1; then fail "ripristino riuscito con frase sbagliata"; fi
ok "frase sbagliata: ripristino rifiutato"

# 2) chiave pubblica (sul server solo la chiave pubblica; la privata serve soltanto al ripristino)
gpg --batch --quiet --pinentry-mode loopback --passphrase '' --quick-generate-key "Brigata Prova <prova@example.org>" default default never 2> /dev/null
gpg --batch --quiet --export prova@example.org > "$W/pub.gpg"
gpg --batch --quiet --pinentry-mode loopback --passphrase '' --export-secret-keys prova@example.org > "$W/sec.gpg"
gpg --batch --quiet --yes --delete-secret-and-public-key "$(gpg --list-keys --with-colons prova@example.org | awk -F: '/^fpr/{print $10; exit}')" 2> /dev/null
export GNUPGHOME="$W/gnupg-server"; mkdir -m 700 "$GNUPGHOME"; gpg --batch --quiet --import "$W/pub.gpg" 2> /dev/null
B2="$W/b2"; BACKUP_GPG_RECIPIENT=prova@example.org BACKUP_DIR="$B2" "$HERE/backup.sh" > /dev/null
D2="$(ls "$B2"/brigata-*.dump.gpg)"
if gpg --batch --quiet --decrypt "$D2" > /dev/null 2>&1; then fail "il server riesce a decifrare con la sola chiave pubblica"; fi
ok "chiave pubblica: backup creato e NON decifrabile sul server (manca la chiave privata)"
export GNUPGHOME="$W/gnupg-restore"; mkdir -m 700 "$GNUPGHOME"; gpg --batch --quiet --import "$W/sec.gpg" 2> /dev/null
: > "$RESTORED_OUT"; MEDIA_DIR="$W/media.restored2" "$HERE/restore.sh" "$D2" > /dev/null
[[ "$(cat "$RESTORED_OUT")" == "DATI-RISERVATI-DEL-DB" && -s "$W/media.restored2/recipes/1/a.jpg" ]] || fail "ripristino con chiave privata non riuscito"
ok "chiave pubblica: ripristino con la chiave privata (altra macchina) identico"

# 3) configurazioni errate
if BACKUP_GPG_RECIPIENT=x BACKUP_GPG_PASSPHRASE_FILE="$W/pass" BACKUP_DIR="$W/b3" "$HERE/backup.sh" > /dev/null 2>&1; then fail "accettate entrambe le modalità"; fi
if BACKUP_GPG_PASSPHRASE_FILE="$W/inesistente" BACKUP_DIR="$W/b4" "$HERE/backup.sh" > /dev/null 2>&1; then fail "accettato file frase inesistente"; fi
ok "configurazioni incoerenti rifiutate prima di creare il backup"
echo "Tutte le prove di cifratura dei backup superate."

#!/usr/bin/env bash
# Controllo prima del push: file sensibili tracciati da git e pattern di credenziali evidenti.
set -euo pipefail
cd "$(git rev-parse --show-toplevel)"
fail=0

bad_files="$(git ls-files | grep -Ei '(^|/)\.env($|\.)|\.(sql|dump|sql\.gz|pem|key|p12|pfx|log|sqlite3)$|(^|/)backups/|id_rsa|id_ed25519' | grep -v '\.env\.example$' || true)"
if [ -n "$bad_files" ]; then
  echo "File sensibili tracciati:"; echo "$bad_files"; fail=1
fi

patterns='AKIA[0-9A-Z]{16}|gh[pousr]_[A-Za-z0-9]{36,}|github_pat_[A-Za-z0-9_]{40,}|-----BEGIN [A-Z ]*PRIVATE KEY-----|xox[baprs]-[A-Za-z0-9-]{10,}|sk_live_[A-Za-z0-9]{20,}|AIza[0-9A-Za-z_-]{35}'
hits="$(git grep -nIE "$patterns" -- . ':!scripts/check-secrets.sh' || true)"
if [ -n "$hits" ]; then
  echo "Possibili credenziali:"; echo "$hits"; fail=1
fi

if [ "$fail" -ne 0 ]; then
  echo "Controllo segreti: FALLITO" >&2; exit 1
fi
echo "Controllo segreti: nessun file sensibile o credenziale evidente nei file tracciati."

#!/usr/bin/env bash
# Eseguito SUL SERVER dal workflow di deploy (o a mano): scripts/remote-deploy.sh <percorso> <ref>
set -euo pipefail
APP_DIR="$1"; REF="$2"
# Il ref arriva dal workflow: accettiamo solo nomi di branch/tag/commit, mai opzioni di git.
if [[ ! "$REF" =~ ^[A-Za-z0-9][A-Za-z0-9._/-]*$ ]]; then
  echo "Ref non valido: $REF" >&2
  exit 2
fi
cd "$APP_DIR"
# Stesso nome d'immagine usato da docker-compose.yml (BRIGATA_IMAGE nel .env, default brigata:local).
IMAGE="${BRIGATA_IMAGE:-$(sed -n 's/^BRIGATA_IMAGE=//p' .env 2>/dev/null | tail -n 1)}"
IMAGE="${IMAGE:-brigata:local}"
COMPOSE="docker compose -f docker-compose.yml -f docker-compose.prod.yml --profile app"

PREV_REF="$(git rev-parse HEAD)"
echo "Versione attuale: $PREV_REF -> richiesta: $REF"

echo "1/5 Backup del database prima del deploy"
BACKUP_DIR="$APP_DIR/backups" scripts/backup.sh

echo "2/5 Aggiornamento del codice"
git fetch --tags --prune origin
TARGET="$(git rev-parse --verify --end-of-options "$REF^{commit}")"
git checkout --detach "$TARGET"

echo "3/5 Build e avvio (migrazioni eseguite all'avvio del container)"
docker tag "$IMAGE" brigata:previous 2>/dev/null || true
$COMPOSE build app
$COMPOSE up -d

echo "4/5 Health check"
ok=0
for i in $(seq 1 30); do
  if $COMPOSE exec -T app python -c "import urllib.request,sys; sys.exit(0 if urllib.request.urlopen('http://127.0.0.1:8000/healthz', timeout=4).status==200 else 1)"; then
    ok=1; break
  fi
  sleep 4
done

if [ "$ok" = 1 ]; then
  echo "5/5 Deploy completato: $REF"
  exit 0
fi

echo "Health check fallito: rollback al codice precedente ($PREV_REF)." >&2
git checkout --detach "$PREV_REF"
if docker image inspect brigata:previous >/dev/null 2>&1; then
  docker tag brigata:previous "$IMAGE"
fi
$COMPOSE up -d
echo "ATTENZIONE: se la nuova versione ha applicato migrazioni non retrocompatibili, ripristina il backup" >&2
echo "appena creato con scripts/restore.sh (vedi docs/operazioni/deployment.md)." >&2
exit 1

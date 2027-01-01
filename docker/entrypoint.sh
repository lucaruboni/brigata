#!/bin/sh
# Avvio del container: attende il database, applica le migrazioni, carica il catalogo, avvia gunicorn.
set -eu

wait_for_db() {
  python - <<'PY'
import os, sys, time
import psycopg
import dj_database_url
cfg = dj_database_url.parse(os.environ["DATABASE_URL"])
for attempt in range(60):
    try:
        psycopg.connect(host=cfg["HOST"], port=cfg["PORT"] or 5432, user=cfg["USER"],
                        password=cfg["PASSWORD"], dbname=cfg["NAME"], connect_timeout=3).close()
        sys.exit(0)
    except Exception:
        time.sleep(2)
print("Database non raggiungibile", file=sys.stderr)
sys.exit(1)
PY
}

case "${1:-web}" in
  web)
    wait_for_db
    python manage.py migrate --noinput
    python manage.py createcachetable
    if [ -z "${DJANGO_EMAIL_BACKEND:-}" ]; then
      echo "ATTENZIONE: DJANGO_EMAIL_BACKEND non impostato, le email di recupero password finiscono solo nei log." >&2
    fi
    if python manage.py help load_catalog >/dev/null 2>&1; then
      python manage.py load_catalog
    fi
    exec gunicorn brigata.wsgi:application \
      --bind "0.0.0.0:${PORT:-8000}" \
      --workers "${GUNICORN_WORKERS:-3}" \
      --threads "${GUNICORN_THREADS:-4}" \
      --timeout 60 \
      --access-logfile - \
      --forwarded-allow-ips="${FORWARDED_ALLOW_IPS:-127.0.0.1}"
    ;;
  migrate)
    wait_for_db
    python manage.py migrate --noinput
    exec python manage.py createcachetable
    ;;
  *)
    exec "$@"
    ;;
esac

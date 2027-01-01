# syntax=docker/dockerfile:1
# Immagine unica: build del frontend (PWA) + backend Django servito da gunicorn/WhiteNoise.

FROM node:22-alpine AS frontend
WORKDIR /app/frontend
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY frontend/ ./
RUN npm run build

FROM python:3.12-slim AS runtime
ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    BRIGATA_FRONTEND_DIST=/app/frontend/dist \
    BRIGATA_MEDIA_ROOT=/data/media \
    GUNICORN_WORKERS=3 \
    PORT=8000
WORKDIR /app/backend
RUN groupadd --system brigata && useradd --system --gid brigata --create-home --home-dir /home/brigata brigata
COPY backend/requirements.txt ./requirements.txt
RUN pip install --no-cache-dir -r requirements.txt
COPY backend/ ./
COPY --from=frontend /app/frontend/dist /app/frontend/dist
COPY docker/entrypoint.sh /entrypoint.sh
RUN chmod 0755 /entrypoint.sh \
    && DJANGO_SECRET_KEY=solo-per-collectstatic-durante-la-build-mai-usata-a-runtime-0123456789 DJANGO_DEBUG=0 DATABASE_URL=postgres://x:x@localhost/x \
       python manage.py collectstatic --noinput \
    && chmod -R a+rX,go-w /app
# Foto delle ricette: cartella scrivibile dall'app, montata come volume (inclusa nei backup).
RUN mkdir -p /data/media && chown brigata:brigata /data/media && chmod 0750 /data/media
# Il codice resta di proprietà di root e non è scrivibile dall'utente dell'app:
# un'eventuale esecuzione di codice non può modificare l'applicazione installata.
USER brigata
EXPOSE 8000
HEALTHCHECK --interval=30s --timeout=5s --start-period=40s --retries=3 \
  CMD python -c "import urllib.request,sys; sys.exit(0 if urllib.request.urlopen('http://127.0.0.1:8000/healthz', timeout=4).status==200 else 1)"
ENTRYPOINT ["/entrypoint.sh"]
CMD ["web"]

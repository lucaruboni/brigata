# Deployment

> Stato attuale: **nessun ambiente remoto è stato ancora distribuito.** Pipeline e istruzioni sono pronte;
> servono un server e i segreti indicati sotto.

## 1. Ambiente locale riproducibile

Requisiti: Docker + Compose, Python 3.12, Node 22+.

```bash
git clone https://github.com/lucaruboni/brigata.git && cd brigata
docker compose up -d db                       # PostgreSQL 17 su 127.0.0.1:5432

cd backend
python3 -m venv .venv
.venv/bin/pip install -r requirements.txt -r requirements-dev.txt
export DJANGO_DEBUG=1
.venv/bin/python manage.py migrate
.venv/bin/python manage.py load_catalog       # catalogo comune di ingredienti
.venv/bin/python manage.py runserver 8000

cd ../frontend
npm ci
npm run dev                                   # http://localhost:5173 (proxy /api -> :8000)
```

Dati dimostrativi: dalla schermata iniziale "Prova con dati dimostrativi", oppure
`manage.py seed_demo --email tua@email`.

### App completa come in produzione (un solo container)

```bash
cp .env.example .env    # imposta DJANGO_SECRET_KEY e POSTGRES_PASSWORD
docker compose --profile app up -d --build
curl http://127.0.0.1:8000/healthz
```

## 2. Staging e produzione su VPS

1. Server Linux con Docker. Firewall: aperte solo le porte 22, 80 e 443.
2. Utente di deploy senza password, con accesso SSH solo tramite chiave, membro del gruppo `docker`.
3. `git clone` del repository in `DEPLOY_PATH`, poi crea `.env` dal modello con:
   - `DJANGO_SECRET_KEY` casuale (`python3 -c "import secrets; print(secrets.token_urlsafe(50))"`);
   - `POSTGRES_PASSWORD` casuale;
   - `DJANGO_ALLOWED_HOSTS=brigata.example.org` e `DJANGO_CSRF_TRUSTED_ORIGINS=https://brigata.example.org`;
   - `DJANGO_HSTS_SECONDS=31536000` (`DJANGO_SECURE=1`, `DJANGO_SSL_REDIRECT=0` e `BRIGATA_NUM_PROXIES=1`
     sono già imposti da `docker-compose.prod.yml`: il redirect a HTTPS lo fa Caddy);
   - `DJANGO_ADMIN_URL` con un percorso non ovvio (es. `gestione-7f3k/`);
   - `BRIGATA_PUBLIC_URL=https://brigata.example.org`, SMTP reale per il recupero password. Con `EMAIL_HOST`
     impostato la registrazione passa alla conferma via email (nessuna indicazione se l'indirizzo esiste già):
     `BRIGATA_REGISTRATION_EMAIL_CONFIRMATION=0` la disattiva;
     **Senza SMTP la registrazione rivela se un'email ha già un account** (errore 400 solo per gli indirizzi
     esistenti: senza posta non si può confermare l'indirizzo). Per non rivelare gli account configura l'SMTP; senza,
     il rischio è ridotto da un limite di 30 registrazioni all'ora per IP (`BRIGATA_REGISTER_THROTTLE`);
   - facoltativo: backup cifrati (`BACKUP_GPG_RECIPIENT` o `BACKUP_GPG_PASSPHRASE_FILE`, vedi `backup-ripristino.md`);
   - `BRIGATA_DOMAIN=brigata.example.org`.
   Il file `.env` ha permessi `600` e non entra mai nel repository.
   Dopo l'aggiornamento da una versione precedente (con foto già caricate) esegui una volta
   `docker compose exec app python manage.py make_photo_copies`: crea le copie ridotte delle foto usate dalle
   esportazioni. Le nuove foto le hanno già; senza il comando l'esportazione di molte foto vecchie le crea al volo,
   ma solo per le prime 40 per richiesta (le altre usano la foto originale, più pesante e più lenta).
4. Record DNS A/AAAA del dominio verso il server.
5. Avvio: `docker compose -f docker-compose.yml -f docker-compose.prod.yml --profile app up -d --build`.
   Caddy ottiene e rinnova i certificati HTTPS da solo (`docker/Caddyfile`), applica la Content Security
   Policy e limita le richieste a 5 MB (85 MB solo per l'importazione di un ricettario Word e per le foto delle
   ricette). Le foto stanno nel volume Docker `media` (`/data/media`, variabile `BRIGATA_MEDIA_ROOT`). All'avvio il container esegue le migrazioni e `createcachetable`
   (la cache su database condivide tra i worker i limiti di frequenza su accesso e membri).
   Con `DJANGO_DEBUG=0` l'app rifiuta di partire con una `DJANGO_SECRET_KEY` corta o d'esempio.
6. Primo amministratore: registrati dall'app; l'admin Django (`/<DJANGO_ADMIN_URL>`) richiede
   `docker compose exec app python manage.py createsuperuser`.
7. Backup giornaliero (cron dell'utente di deploy):
   `0 3 * * * cd $DEPLOY_PATH && scripts/backup.sh && rclone copy backups remoto:brigata-backups`
   (lo strumento di copia fuori dal server è a scelta). Il backup comprende anche le foto delle ricette
   (`brigata-<data>-media.tar.gz`, vedi `backup-ripristino.md`). Test di ripristino mensile: `scripts/verify-restore.sh`.

Per lo **staging** sulla stessa macchina usa un secondo checkout, un `.env` separato, il progetto compose
`-p brigata-staging`, una porta e un sottodominio diversi. **Non usare mai dati reali in staging**: usa
l'ambiente dimostrativo.

### Istanza privata di prova (VPN)

Per far provare l'app senza aprirla su internet si può servire il container solo dentro una VPN (es. Tailscale con
`tailscale serve`, che fornisce anche l'HTTPS) invece che con Caddy: porta dell'app legata a `127.0.0.1`,
`DJANGO_SECURE=1`, `DJANGO_SSL_REDIRECT=0`, `BRIGATA_NUM_PROXIES=1`, `DJANGO_ALLOWED_HOSTS` e
`DJANGO_CSRF_TRUSTED_ORIGINS` con il nome dell'host nella VPN (porta compresa nell'origine). Se lo stesso host serve
altri siti su altre porte lascia `DJANGO_HSTS_SECONDS=0`: l'HSTS vale per tutto l'host.
Su un'istanza così si può attivare l'**accesso di prova** con `BRIGATA_TRIAL_LOGIN_EMAIL=<email di un account
esistente>`: la pagina di accesso mostra «Entra con l'account di prova» e chiunque raggiunga l'istanza entra in
quell'account senza password (non funziona con account staff o superutente). **Mai su un'istanza pubblica.**

## 3. Deploy da GitHub Actions

Workflow `Deploy` (`.github/workflows/deploy.yml`), avviato a mano scegliendo ambiente e tag.
Per ogni GitHub Environment (`staging`, `production`) configura:

| Segreto | Contenuto |
|---|---|
| `DEPLOY_HOST` | host o IP del server |
| `DEPLOY_USER` | utente di deploy |
| `DEPLOY_SSH_KEY` | chiave privata dedicata (solo per il deploy) |
| `DEPLOY_KNOWN_HOSTS` | output di `ssh-keyscan -t ed25519 HOST` verificato |
| `DEPLOY_PATH` | percorso del checkout sul server |

Su `production` attiva *Required reviewers* (Settings → Environments) per l'approvazione manuale.
I segreti degli environment non sono disponibili ai workflow avviati da pull request esterne.

Sequenza eseguita da `scripts/remote-deploy.sh`:
1. **backup** del database;
2. checkout del tag;
3. build e riavvio (le migrazioni si applicano all'avvio del container);
4. **health check** su `/healthz` con tentativi ripetuti;
5. se l'health check fallisce: **rollback** a codice e immagine precedenti.

## 4. Rollback e limiti delle migrazioni

- Il rollback automatico ripristina **codice e immagine**, non lo schema del database.
- Le migrazioni devono essere **additive e retrocompatibili** quando possibile: aggiungere colonne nullable o
  con default, e rimuovere campi in un rilascio successivo, così la versione precedente funziona con il nuovo schema.
- Le migrazioni non retrocompatibili (rinomine, rimozioni, trasformazioni di dati) vanno indicate nelle note di
  rilascio. Il rollback in quel caso richiede il **ripristino del backup** fatto prima del deploy
  (`scripts/restore.sh backups/brigata-<timestamp>.dump`), con perdita dei dati inseriti dopo il deploy.
- Prima di una release con migrazioni rischiose: esegui `scripts/verify-restore.sh` e prova la migrazione su una
  copia del database in staging.

## 5. Health check e log

- `GET /healthz` → `{"status": "ok", "db": "ok"}` (200) oppure 503: usato da Docker, deploy e monitoraggio esterno.
- Log su stdout (`docker compose logs app`). Non contengono password né corpi delle richieste; gli access log di
  gunicorn contengono percorso, stato e IP.

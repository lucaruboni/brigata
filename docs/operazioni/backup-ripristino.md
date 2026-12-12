# Backup e ripristino

| Script | Funzione |
|---|---|
| `scripts/backup.sh` | `pg_dump` in formato custom compresso in `backups/brigata-<UTC>.dump` (permessi 600) **e**, se ci sono foto, `backups/brigata-<UTC>-media.tar.gz`; rotazione di entrambi oltre `BACKUP_KEEP_DAYS` (default 14) |
| `scripts/restore.sh FILE [db]` | ripristino, con conferma esplicita (`CONFIRM=si` per uso non interattivo); ripristina anche l'archivio foto accanto al dump, se esiste |
| `scripts/verify-restore.sh` | backup → ripristino in `brigata_restore_check` → confronto dei conteggi di tutte le tabelle → eliminazione del DB temporaneo; controlla anche che l'archivio foto sia leggibile e contenga lo stesso numero di file del volume |

Gli script funzionano con il container compose `db` oppure con `DATABASE_URL` e `pg_dump`/`pg_restore` locali.

## Foto delle ricette

Le foto delle ricette **non sono nel database**: sono file JPEG nel volume Docker `media` (montato in `/data/media`
nel container `app`, variabile `BRIGATA_MEDIA_ROOT`). Un backup del solo database perde le foto, quindi:

- `scripts/backup.sh` salva le foto con `docker compose exec app tar …` quando il container `app` è in esecuzione.
  Senza container (sviluppo) indica la cartella con `MEDIA_DIR=backend/media scripts/backup.sh`. Se non può salvarle
  lo dice esplicitamente («le foto NON sono state salvate»): non è un errore silenzioso.
- Dump e archivio foto hanno la **stessa data** nel nome e vanno conservati e ripristinati insieme.
- `scripts/restore.sh backups/brigata-<data>.dump` ripristina anche `brigata-<data>-media.tar.gz` se presente
  (svuota prima `/data/media`, o `MEDIA_DIR`, per riportarlo allo stato del backup).
- Le foto sono ridimensionate (lato lungo 1600 px, ~200-400 KB l'una) più una miniatura da ~15 KB: 1 000 ricette con
  foto occupano circa 300 MB.
- Se perdi solo il volume `media`, le ricette restano valide e mostrano «nessuna foto»: si possono ricaricare.

## Politica consigliata

- **Frequenza**: giornaliera (cron) e **sempre prima di ogni deploy** (automatico in `scripts/remote-deploy.sh`).
- **Conservazione**: 14 giornalieri sul server e copie settimanali fuori dal server per 3 mesi.
- **Fuori dal server**: copia cifrata su object storage o su un altro computer. Un backup che resta solo sul
  server non protegge dalla perdita del server.
- **Test**: `scripts/verify-restore.sh` almeno una volta al mese e prima delle release con migrazioni rischiose.
- I backup contengono i dati della struttura (ricette, fornitori, ordini, email degli utenti): trattali come
  dati riservati.

## Verifica eseguita

Il 09/12/2026 `scripts/verify-restore.sh` è stato eseguito sul database locale di sviluppo:
`OK: 34 tabelle, conteggi identici tra database e ripristino.`

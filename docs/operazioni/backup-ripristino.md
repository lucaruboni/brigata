# Backup e ripristino

| Script | Funzione |
|---|---|
| `scripts/backup.sh` | `pg_dump` in formato custom compresso in `backups/brigata-<UTC>.dump` (permessi 600), rotazione oltre `BACKUP_KEEP_DAYS` (default 14) |
| `scripts/restore.sh FILE [db]` | ripristino, con conferma esplicita (`CONFIRM=si` per uso non interattivo) |
| `scripts/verify-restore.sh` | backup → ripristino in `brigata_restore_check` → confronto dei conteggi di tutte le tabelle → eliminazione del DB temporaneo |

Gli script funzionano con il container compose `db` oppure con `DATABASE_URL` e `pg_dump`/`pg_restore` locali.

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

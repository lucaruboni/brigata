# Brigata

**Pianificazione dei menu e ordini ai fornitori per le cucine d'albergo.**

Lo chef compone il menu (giornaliero o ciclico di 7, 8, 15 o N giorni), inserisce coperti e porzioni previste o
confermate, e vede subito **cosa serve, quanto e da quale fornitore**. Poi genera ordini raggruppati per
fornitore e data di consegna. Ogni quantità è riconducibile alle ricette che la generano. Non servono fogli di
calcolo esterni né servizi AI a pagamento: i calcoli sono deterministici e spiegati.

> Stato: **MVP 0.1** in sviluppo attivo. Software fornito senza garanzie (vedi [LICENSE](LICENSE)).
> Non sostituisce verifiche professionali su allergeni o sicurezza alimentare.

## Cosa fa

- **Onboarding guidato** in 6 passi, salvato a ogni passo e riprendibile, con percorso rapido o completo e un
  **ambiente dimostrativo** separato con dati fittizi.
- **Fornitori** con categorie, giorni di consegna, anticipo, orario limite e minimo d'ordine.
- **Ingredienti generici** (es. "panna da cucina") distinti dai **prodotti acquistabili** (es. "panna 1 l di
  Latticini Rossi"). Supporta alternative esplicite e un prodotto preferito, confezioni, contenuto sgocciolato,
  multipli, prezzi e resa. Gli ingredienti si inseriscono a mano, da CSV o da un catalogo comune italiano.
- **Ricette versionate**: le modifiche non alterano gli ordini confermati.
- **Menu ciclici** applicati alle date reali, con eccezioni sui singoli giorni.
- **Porzioni** in tre modalità: confermate, stimate (coperti e percentuali) o miste. La stima copre solo i
  coperti non ancora assegnati.
- **Fabbisogni**: margine prudenziale, resa e confezioni sono tre calcoli distinti. Le scorte manuali e gli
  arrivi confermati sono distribuiti nel tempo, senza doppi conteggi. Le consegne seguono i giorni del
  fornitore. Le eccedenze e i costi sono visibili; un prezzo mancante non vale mai zero. Il pannello
  **"Perché questa quantità?"** mostra il dettaglio di ogni calcolo.
- **Ordini** per fornitore e consegna: bozza → confermato → inviato (registrato a mano) → ricevuto, anche in
  parte. Un ordine confermato viene fotografato e il sistema mostra le differenze se il fabbisogno cambia.
  Esportazione CSV, stampa/PDF e testo da copiare in email o messaggi. **Nessun invio automatico.**
- **PWA** installabile su Android, iPhone/iPad e desktop, con stato della connessione visibile. Il sistema
  non mostra mai "salvato" se il server non ha ricevuto i dati.

## Documentazione

| Per chi | Documento |
|---|---|
| Chef e cucina | [Guida rapida](docs/guida-rapida.md) · [Riempire Brigata con i CSV](docs/guida-csv.md) · [Installare l'app](docs/installazione-pwa.md) |
| Prodotto | [Storie utente e criteri di accettazione](docs/prodotto/storie-utente.md) |
| Calcoli | [Regole di calcolo](docs/calcolo-fabbisogni.md) |
| Sviluppo | [Contratto API](docs/api-contratto.md) · [Decisioni architetturali](docs/adr/README.md) · [CONTRIBUTING](CONTRIBUTING.md) · [Regole per agenti AI](AGENTS.md) |
| Operazioni | [Deployment e rollback](docs/operazioni/deployment.md) · [Backup e ripristino](docs/operazioni/backup-ripristino.md) · [Hosting e costi](docs/operazioni/hosting-costi.md) · [Rilasci](docs/operazioni/release.md) |
| Dati | [Fonti dati e attribuzioni](docs/fonti-dati.md) · [Conservazione e cancellazione](docs/dati-e-privacy.md) |
| Sicurezza | [SECURITY](SECURITY.md) |

## Avvio rapido (sviluppo)

```bash
docker compose up -d db
cd backend && python3 -m venv .venv && .venv/bin/pip install -r requirements.txt -r requirements-dev.txt
DJANGO_DEBUG=1 .venv/bin/python manage.py migrate && DJANGO_DEBUG=1 .venv/bin/python manage.py load_catalog
DJANGO_DEBUG=1 .venv/bin/python manage.py runserver 8000
# in un altro terminale
cd frontend && npm ci && npm run dev     # http://localhost:5173
```

App completa in un container: `cp .env.example .env` (imposta i segreti), poi
`docker compose --profile app up -d --build` → http://127.0.0.1:8000.

## Architettura in breve

Monolite modulare **Django 5.2 + Django REST Framework + PostgreSQL 17**. La PWA **React + TypeScript + Vite**
è servita dalla stessa origine. Unica immagine Docker. CI su GitHub Actions. Motivazioni nelle [ADR](docs/adr/README.md).

```
backend/apps/core         strutture, utenti, ruoli, isolamento, audit, unità di misura
backend/apps/catalog      fornitori, ingredienti, prodotti, catalogo comune
backend/apps/recipes      ricette e versioni
backend/apps/menus        cicli e servizi su date reali
backend/apps/procurement  motore di calcolo (engine/), piano, scorte, ordini, ricezioni
frontend/                 PWA
e2e/                      test end-to-end Playwright
```

## Licenza

[GNU AGPL-3.0](LICENSE). Se offri Brigata modificato come servizio in rete, devi rendere disponibile il codice
delle modifiche ai suoi utenti.

# Changelog

Formato [Keep a Changelog](https://keepachangelog.com/it/1.1.0/), versionamento [SemVer](https://semver.org/lang/it/).

## [Unreleased]

### Sicurezza
- Rilettura della riga sotto blocco prima di ogni modifica: nessuna sovrascrittura silenziosa con modifiche concorrenti.
- Generazione degli ordini serializzata per struttura: niente bozze duplicate da richieste parallele.
- Input malformati (id non ASCII, date non valide, corpi JSON non oggetto, CSV corrotti) rispondono 400 invece di 500.
- `/healthz` raggiungibile anche dietro il redirect HTTPS; limite di frequenza su `members/`; cache su database
  condivisa tra i worker; IP reale dietro Caddy (`BRIGATA_NUM_PROXIES`).
- L'app non parte in produzione con una `DJANGO_SECRET_KEY` corta o d'esempio; percorso dell'admin configurabile;
  link di recupero password validi un'ora.
- Caddy: Content Security Policy, Permissions-Policy, limite di 5 MB sulle richieste. Codice dell'immagine Docker
  non scrivibile dall'utente dell'app.
- Backup scritti in modo atomico; deploy remoto che accetta solo ref validi.
- Il frontend svuota la cache dei dati a ogni accesso.

## [0.1.0] - 2026-12-09

Prima versione (MVP).

### Aggiunto
- Strutture con isolamento dei dati, ruoli (amministratore, responsabile cucina, operatore), registrazione,
  accesso e recupero account.
- Onboarding guidato in 6 passi, salvato progressivamente, con percorso rapido o completo e ambiente dimostrativo separato.
- Fornitori con categorie, giorni di consegna, anticipo e orario limite; ingredienti generici e prodotti
  acquistabili con confezioni, contenuto utilizzabile, multipli, prezzi e resa; import CSV; catalogo comune
  originale di ingredienti in italiano.
- Ricette con versioni immutabili; menu ciclici (giornaliero, 7, 8, 15, N giorni) applicabili alle date, con eccezioni.
- Porzioni in modalità confermata, stimata e mista; margine prudenziale.
- Motore deterministico dei fabbisogni: resa, conversioni sicure, scorte e arrivi su linea temporale,
  consegne per fornitore, confezioni ed eccedenze, costi con totali parziali dichiarati.
- Ordini in bozza per fornitore e consegna, stati, fotografia alla conferma, differenze, ricezioni,
  esportazione CSV, stampa/PDF, testo copiabile.
- PWA installabile, stato della connessione, pagina offline.
- CI (lint, tipi, test, motore, isolamento, build, E2E, dipendenze e segreti), Docker, backup e ripristino.

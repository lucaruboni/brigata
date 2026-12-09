# Changelog

Formato [Keep a Changelog](https://keepachangelog.com/it/1.1.0/), versionamento [SemVer](https://semver.org/lang/it/).

## [Unreleased]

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

# Changelog

Formato [Keep a Changelog](https://keepachangelog.com/it/1.1.0/), versionamento [SemVer](https://semver.org/lang/it/).

## [Unreleased]

### Aggiunto
- **Contesto sulle righe della bozza**: sotto il nome di ogni riga, in piccolo, «Scorta 3 kg (12/12) · Ultimo 4 conf. il
  10/12 · 4 sett.: 12 conf. in 3 ordini · In arrivo 2 conf.» (scorta «sconosciuta» se mai contata, diversa da 0). Nuovo
  `GET /api/s/{id}/orders/{id}/context/` di sola lettura, a numero fisso di query; è un aiuto alla lettura, non
  cambia le quantità e non suggerisce ordini. Se non si carica, l'ordine resta modificabile con un avviso.
- **Ordini più chiari**: nel dettaglio dell'ordine le date e le note della bozza stanno nella testata (modificabili
  sul posto, niente blocco «Dati della bozza») e le righe da ordinare vengono subito dopo, con nome grande e
  **−** / **+** accanto alla quantità (passo = multiplo d'acquisto del prodotto, altrimenti 1; il numero resta
  scrivibile; salvataggi in coda, nessuna modifica persa; a 0 la riga resta, si toglie solo con «Togli»). Azioni ed
  esportazioni sono sotto le righe. Su schermo largo l'elenco ordini sta a sinistra dell'ordine aperto (`/ordini/:id`).
- **Magazzino** (ex «Scorte», `/magazzino`; `/scorte` rimanda alla nuova pagina): vista **Tabella** ordinabile
  (Ingrediente, Categoria, Scorta, Unità, Contata il, In arrivo) commutabile con la lista e ricordata, conteggio
  compatto con − / +. Nuovo `GET /api/s/{id}/stock-counts/overview/` (sola lettura) con ultimo conteggio e quantità
  in arrivo da ordini confermati/inviati.
- Guida ai file CSV per prodotti e ricette (`docs/guida-csv.md`), con un test che verifica che i suoi esempi restino importabili.
- **Buffet**: nuova opzione «Buffet» per i piatti dei servizi e dei menu ciclici, con la quota di ospiti che ne
  prende una porzione (vuota = ripartita in parti uguali fra i piatti a buffet della portata, con avviso
  informativo). I piatti a buffet sono sempre stimati, anche nella modalità «Scelta anticipata» (ex «Confermato»), e
  non chiedono quantità confermate. Nuova modalità di servizio e predefinita della struttura **Solo buffet**: ogni
  piatto è calcolato come buffet. Il «Perché» mostra la formula (es. «Buffet: 80 partecipanti × 50% = 40 porzioni,
  + margine 5% = 42»). Regole in `docs/calcolo-fabbisogni.md` §1-bis.
- **Opzioni buffet per struttura** (Impostazioni → Buffet, tutte spente di default): *minimo in esposizione* per
  piatto, *grammi a testa* per portata (porzioni dal peso della porzione della ricetta), *avanzi e quota proposta*
  (porzioni avanzate registrate a servizio concluso; quota proposta = media degli ultimi 5 servizi, solo suggerimento
  con «Usa»), *banchi e teglie* (banco per piatto, porzioni per teglia nella ricetta, scheda «Produzione buffet» a
  schermo e in PDF). I menu ciclici copiano banco, minimo e grammi a testa. Nuovi avvisi `buffet_shares_over_100` e
  `buffet_portion_weight_missing`. Migrazioni `core`, `menus`, `recipes` 0003.
- **Ricettario personale dello chef** («Il mio ricettario»): una struttura speciale con ricette, preparazioni di base,
  foto, ingredienti (senza prodotti) e menu ciclici che segue lo chef da un albergo all'altro. Fornitori, prodotti,
  servizi, piano, ordini, scorte e onboarding non esistono lì (API 404), niente inviti di altri membri.
  `POST /api/me/ricettario-personale/` (idempotente); `me/` e `/api/structures/` indicano il tipo.
- **Copia fra strutture** `POST /api/s/{id}/copy-from/` con anteprima: «Porta in un albergo», «Salva nel mio
  ricettario» e «Importa dal mio ricettario». Le basi usate si aggiungono da sole, gli ingredienti si riconoscono per
  codice catalogo, nome o sinonimo (altrimenti si creano, mai prodotti né prezzi), conflitti di nome con scelta per
  riga (usa quella esistente, nuova versione, copia), foto duplicate, una sola transazione, `Idempotency-Key`.
- **Importazione CSV delle ricette**: colonne facoltative `porzioni_teglia` ed `etichetta_teglia` (teglie per la scheda
  «Produzione buffet»), validate; il modello CSV le contiene e la scheda PDF da stampare ha i campi «Per il buffet».
- **Demo con buffet**: l'ambiente dimostrativo comprende una colazione a buffet («Solo buffet») con quote, minimo in
  esposizione, banchi, grammi a testa per i dessert e teglie nelle ricette, con le opzioni buffet già accese.
- **Provenienza delle ricette copiate**: la versione ha una `note` in sola lettura («Copiata da «<sorgente>» il <data>»)
  scritta dalla copia fra strutture; compare come riga grigia sotto il titolo della ricetta e nello storico delle
  versioni. Migrazione `recipes` 0004.
- PDF degli ordini per i fornitori (senza prezzi), da condividere a mano o scaricare; pagina dedicata con
  l'anteprima del PDF (pdf.js, disegnato su canvas anche su telefono) e azioni «Invia al fornitore» / «Scarica».
- Catalogo comune ampliato da 245 a 1621 ingredienti (dataset v1.1.0: 603 voci nuove tra tagli di carne, pesce,
  formaggi, verdure, colazione, pasticceria, cucina internazionale e materiali di consumo). Dataset aperto CC0 1.0
  (validatore ed export JSON, verifica in CI), pubblicato in
  <https://github.com/lucaruboni/brigata-ingredienti> (release v1.1.0).
- Foglio unico fornitori/prodotti: modello CSV per Excel con i fornitori della struttura, foglio PDF da stampare
  con i soli campi obbligatori (niente prezzi), import di più fornitori in un file (colonna `fornitore`, fornitori
  nuovi creati), anteprima automatica raggruppata per fornitore. Nel wizard è la scelta consigliata.
- Interfaccia ridisegnata in bianco e nero, a schermo intero, con navigazione a stack e gesti di swipe.
- Pianifica ridisegnata con liste e tabelle compatte al posto delle card (ispirata alle Human Interface Guidelines
  Apple): controllo segmentato Menu/Fabbisogni/Ordini, giorno con frecce e calendario, righe piatto con editor in linea,
  fabbisogni in tabella con intestazioni di colonna, su desktop colonne a scorrimento indipendente.
- Riepilogo «Da ordinare» in PDF dai Fabbisogni: un'unica tabella per fornitore con gli ingredienti da acquistare
  nel periodo, da vedere in anteprima, stampare o scaricare. È un promemoria interno, distinto dai PDF degli ordini.
- Indizi toccabili sui campi dei moduli, calcolati dai dati già presenti (nessuna AI, nessun servizio esterno):
  nel prodotto unità d'acquisto, multiplo e confezioni usate da quel fornitore, nomi, confezioni e ultimi prezzi
  dello stesso ingrediente presso altri fornitori, resa dell'ingrediente, ultimi codici del fornitore; nel fornitore
  giorni di consegna, anticipo, orario limite e minimo d'ordine più usati; nella ricetta quantità e unità usate per
  quell'ingrediente in altre ricette; nell'ordine manuale le prossime date di consegna del fornitore.
- Ricettario con **preparazioni di base** (sotto-ricette): una ricetta può contenere un'altra ricetta a peso/volume
  («400 g di Pasta frolla») o a dosi («1 dose»); il calcolo dei fabbisogni la espande e il «Perché» mostra il percorso
  (es. «Crostata → Pasta frolla → Burro»). Cicli vietati, massimo 5 livelli. Righe non quantificate («q.b.», «una
  presa») mostrate nel ricettario ma escluse dagli ordini, con avviso.
- Procedimento con editor (grassetto, corsivo, sottolineato, elenchi, sottotitoli), salvato come HTML ristretto e
  sanificato; foto delle ricette (ridimensionate, miniature, servite solo ai membri della struttura).
- Pagina **Ricettario**: lettura a tutto schermo con indice, swipe tra le ricette e collegamenti alle basi;
  esportazione in **Word (.docx)** e **PDF**; importazione da Word (sia un Word esportato da Brigata, con anteprima
  delle differenze, sia un ricettario libero: titoli anche in caselle di testo, righe «Gr 250 di…», gruppi «Per la
  frolla:» proposti come basi, prima immagine come foto, porzioni dal testo o stimate dal peso) e da **CSV** con
  modello da scaricare e foglio da stampare.
- Backup e ripristino includono l'archivio delle foto.

### Modificato
- Fabbisogni senza costo stimato (né totale, né per riga o fornitore): al suo posto il numero di ingredienti da
  ordinare. I costi restano negli ordini.
- Pianifica: Fabbisogni e Ordini uniti in un'unica vista «Da ordinare» (una riga per fornitore con consegna, termine
  d'ordine e numero di prodotti; aperta mostra ogni consegna con la sua azione e gli ingredienti con le quantità di
  quella consegna).
- Pianifica: tolta la striscia dei giorni della settimana; restano «Oggi», frecce giorno prima/dopo e calendario.
- Ordini e Fornitori nello stesso stile compatto di Pianifica: elenco ordini raggruppato per consegna o per
  fornitore (tabella su desktop, righe compatte su telefono), dettaglio ordine con metadati in una riga e righe in
  tabella, fornitori con elenco a sinistra e prodotti in tabella.
- Moduli fornitore e prodotto (e importazione del foglio) nello stesso stile compatto: sezioni raggruppate con righe
  divise, etichetta a sinistra e valore a destra, aiuti più brevi; anche nel wizard iniziale. Le caselle dei campi
  brevi hanno tutte la stessa larghezza, con l'unità («kg», «%», «€») dentro la casella.

### Corretto
- Importazione da Word: un sottotitolo senza i due punti («Per la frolla», «Per il ripieno») seguito da ingredienti apre un gruppo invece di spingere tutte le righe nel procedimento; «Procedimento» da solo su una riga non finisce nel testo.
- Anteprima PDF nitida: il foglio era disegnato a 280 px e poi allargato (sfocato). Ora è disegnato almeno al
  doppio dei pixel mostrati e ridisegnato al cambio di larghezza; «Ingrandisci» raddoppia il foglio per leggerlo
  sul telefono.
- I dialoghi sono montati in un portal sopra ogni contenitore: nel wizard la finestra «Nuovo ingrediente» non
  resta più nascosta dietro il wizard.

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
- Foto delle ricette: la copia ridotta per le esportazioni nasce al caricamento, all'importazione Word e nella copia
  fra strutture (prima solo alla prima esportazione: con 1000 ricette il PDF superava il timeout del server). Per le
  foto già presenti: `manage.py make_photo_copies`; l'esportazione ridimensiona al massimo 150 foto per richiesta (S-18).
- Aggiunta di un membro per email: limite di 20/ora per utente e registro dei tentativi senza account (S-19).
  Registrazione: limite di 30/ora per IP (S-20). Messaggio in italiano per l'errore 429.

## [0.1.0] - 2026-12-09

Prima versione (MVP).

### Aggiunto
- Guida ai file CSV per prodotti e ricette (`docs/guida-csv.md`), con un test che verifica che i suoi esempi restino importabili.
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

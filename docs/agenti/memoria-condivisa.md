# Memoria condivisa degli agenti AI

Fonte comune per tutti gli agenti (e le persone) che lavorano sul repository, anche da sessioni o `git worktree`
diversi. Due livelli:

1. **Questo file** (nel repository): decisioni stabili, convenzioni, risorse locali assegnate. Si aggiorna nella
   stessa PR della modifica che lo rende necessario. **Mai** dati reali, segreti, dati personali, strategie
   commerciali o contenuti di ricettari privati.
2. **Registro dei lavori in corso** (fuori dal versionamento): `.agenti/lavori/` nella cartella principale del
   repository (`/home/luca/progetti/ordini_hotel/.agenti/lavori/` in questa macchina; dai worktree si usa il
   percorso assoluto). Un file Markdown per lavoro attivo.

## Protocollo

- **Prima di iniziare**: leggere questo file, `AGENTS.md` e tutti i file in `.agenti/lavori/`. Se un lavoro attivo
  tocca gli stessi file, non procedere: chiedere al coordinatore.
- **All'avvio**: creare `.agenti/lavori/<data>-<breve-nome>.md` con il modello sotto.
- **Durante**: aggiornare *Stato* quando cambia qualcosa di rilevante (es. migrazione creata, porta occupata).
- **Alla fine** (lavoro integrato o abbandonato): spostare le decisioni stabili in questo file, poi cancellare il
  proprio file del registro e liberare porte e database (`DROP DATABASE`).
- Un file del registro più vecchio di 24 ore senza aggiornamenti è da considerare **orfano**: il coordinatore
  verifica (processi, worktree) prima di riassegnare le risorse.

Modello per il registro:

```markdown
# <titolo>
- Ruolo/agente: …            - Avviato: AAAA-MM-GG HH:MM
- Branch/worktree: …         - Porta E2E: …   - Database: …
- File/cartelle di competenza: …
- Migrazioni create: …
- Stato: …
```

## Risorse locali (macchina di sviluppo)

| Risorsa | Uso |
|---|---|
| `127.0.0.1:8000` + `:5173` | server di sviluppo dell'utente (dal worktree stabile): **non toccare** |
| database `brigata` | dati di sviluppo dell'utente: **non usare** per test, mai migrare senza backup |
| porte `8040`–`8049` | istanze E2E/gunicorn degli agenti: una per lavoro, annotata nel registro |
| database `brigata_e2e_<lavoro>` / `test_brigata_<ruolo>` | uno per lavoro, da eliminare alla fine |
| `backups/` | copie del database (non versionate, permessi 600) |

Spazio disco limitato: niente `node_modules` duplicati nei worktree (collegamento simbolico a quello principale),
cancellare build e worktree finiti.

## Decisioni stabili

- Licenza AGPL-3.0. Interfaccia in italiano, stile bianco e nero, linee nette, elenchi e tabelle compatti.
- Calcolo dei fabbisogni deterministico e spiegabile, nessuna AI a pagamento (`calcolo-fabbisogni.md`).
- Contratto API in `api-contratto.md`; ricettario in `ricettario.md`; ricettario personale e copia fra strutture in
  `ricettario-personale.md`.
- Migrazioni dei modelli condivisi (`core`, `menus`) le crea il coordinatore prima di avviare lavori paralleli,
  così due branch non generano lo stesso numero di migrazione.
- Dati reali (ricettari di persone, listini, ordini veri) mai nel repository né nei test: solo nell'account del
  proprietario. Dataset dimostrativi esclusivamente fittizi.
- Nessun invio automatico ai fornitori; nessun nome degli ospiti; nessuna certificazione su allergeni.
- Commit con l'email noreply del proprietario; mai push forzati su `main`; CI verde prima dell'integrazione.
- Dopo ogni build del frontend, riavviare gunicorn di prova (WhiteNoise indicizza i file all'avvio).
- Prima di ogni push, oltre a test e lint, eseguire anche il controllo di produzione che fa la CI (pytest non lo copre):
  `cd backend && DJANGO_DEBUG=0 DJANGO_SECRET_KEY=solo-controllo-locale-0123456789abcdefghijklmnopqrstuvwxyz
  DJANGO_ALLOWED_HOSTS=brigata.example.org DJANGO_HSTS_SECONDS=31536000 .venv/bin/python manage.py check --deploy
  --fail-level WARNING`. Due campi con lo stesso nome e scelte diverse (es. `kind`) richiedono una voce in
  `SPECTACULAR_SETTINGS["ENUM_NAME_OVERRIDES"]`.
- Con la macchina carica (più agenti che eseguono test insieme) alcuni test Vitest possono superare i 5 s: prima di
  considerarli rotti, rieseguire il solo file.
- E2E: dopo un salvataggio dall'interfaccia non rileggere subito via API. Un pulsante che sparisce o si disattiva
  può farlo già *durante* il salvataggio: usare `page.waitForResponse(...)` intorno al clic oppure `expect.poll(...)`
  (così falliva a volte `buffet.spec.ts` in CI). Per trovare test instabili: `--repeat-each=8 --workers=4`.
- `npm run lint` è solo ESLint: la formattazione si controlla a parte con `npm run format:check` (Prettier), che la CI
  esegue nel job frontend. Prima di ogni push vanno lanciati tutti e due.
- `gitleaks` (CI, job «Dipendenze e segreti») guarda tutta la cronologia: password fittizie nei test possono dare falsi
  positivi; dopo averle verificate si aggiunge l'impronta (`commit:file:regola:riga`) a `.gitleaksignore`.
- Buffet: i piatti `serving=buffet` (o ogni piatto in `solo_buffet`) sono sempre stimati; le opzioni extra (minimo in
  esposizione, grammi a testa, avanzi/quota proposta, banchi e teglie) sono interruttori per struttura, spenti di default;
  la quota proposta dagli avanzi è solo un suggerimento, mai applicata da sola (`calcolo-fabbisogni.md` §1-bis).
- Cicli: il percorso «Nuovo ciclo guidato» ha 4 passi (Nome e durata, Portate, Giorni, Controllo; `?passo=` con
  `useWizardStep`, `?giorno=`). Il ciclo si **crea alla fine di «Portate» con `active: false`** (insieme ai piatti uguali
  tutti i giorni, con `replace`) e diventa attivo con «Fine»; un ciclo a metà resta nell'elenco come «da finire»
  (`/cicli/nuovo?ciclo=<id>&passo=3`). La pagina dei giorni (`CycleDaysFlow`, logica pura in `daysModel.ts`, ricerca in
  `dishSearch.ts`, ricette nuove in `newRecipes.ts`) è la stessa di «Compila velocemente»: salva sul server a ogni cambio
  di giorno (`bulk` per coppie giorno/servizio intere, a blocchi) e tiene ciò che non è ancora sul server in
  `localStorage` (`brigata:compila-ciclo:<sid>:<ciclo>`; la bozza dei primi due passi in `brigata:wizard-ciclo:<sid>`).
  Regola del confronto: ogni giorno modificato qui ricorda la **base** da cui è partito; un aggiornamento in sottofondo
  non fa mai sembrare modificato un giorno non toccato e, se il server cambia sotto un giorno modificato qui, si chiede
  quale versione tenere (mai si cancella il lavoro di un altro); anche il salvataggio rilegge il ciclo prima di scrivere, perché
  l'aggiornamento in sottofondo può essere vecchio di minuti. I piatti «nuovi» (nomi non in ricettario) si creano
  alla fine, una volta per nome, con il solo nome (il server accetta ricette senza ingredienti); i numeri delle portate
  non sono un concetto del backend (si deducono dal ciclo o restano sul telefono). Le quote in parti uguali messe dal
  percorso si ricalcolano quando cambia il numero di piatti di una portata; quelle scelte dallo chef non si toccano.
- Menu del giorno stampato per gli ospiti: solo nomi dei piatti, `Recipe.menu_marks` scritti dallo chef e testi della
  struttura (`menu_title`, `menu_alternatives_title`, `menu_footer`). Mai prezzi, quantità, ospiti né allergeni/diete
  calcolati dall'app. Massimo 31 giorni per richiesta; PDF con ambito di throttling `heavy`.
- Ordine guidato («Prepara gli ordini», `/s/:sid/ordini/prepara`, 4 passi): giorni, lista senza fornitori
  (`GET plan/shopping-list/`, stessa base del motore, §4-bis di `calcolo-fabbisogni.md`), da chi comprare, controllo e
  invio. Entrando nel passo 4 le bozze si creano da sole (`generate-orders/` con ogni voce attiva esplicita in `choices`)
  e si correggono lì. Il più conveniente è solo proposto («Prendi»), mai scelto dall'app; mai un altro fornitore in
  silenzio. La bozza del percorso è in `localStorage` (`brigata.ordine-guidato.<sid>`, versione 2).
- Invio al fornitore: un solo foglio (`orders/SendSheet.tsx`, aperto con `useSendSheet`) in Ordini, dettaglio, PDF e
  percorso guidato. Il foglio stesso, prima di confermare (`orders/transition/`, in blocco), salva le quantità sullo
  schermo e controlla che il server abbia le stesse: chi mostra righe modificabili le registra con `useShownLine`, chi
  ha modifiche da salvare a mano usa `useSendBlocker` (`orders/shownLines.ts`). Il foglio aggiunge un passo alla
  cronologia: «indietro» del telefono lo chiude senza cambiare pagina. `wa.me` porta solo testo; il PDF passa da
  `navigator.share` dentro un tocco. «Inviato» si segna solo dopo «Sì, inviato»; la domanda resta in `localStorage`
  perché il telefono può ricaricare la pagina mentre si è in WhatsApp.
- Quantità e confezioni scritte in un solo modo: `line_quantity` (backend, `exports.py`) e `lib/packs.ts` (frontend).
- Provare i percorsi anche con un listino vero (decine di prodotti per ingrediente), non solo con i dati demo: la prima
  versione di «Da chi compro» era giusta nei test e lunga dieci schermate con i dati dell'albergo.
- «Pianifica il servizio» (`/s/:sid/pianifica/servizio`, `features/plan/ServiceWizardPage.tsx` + `servizio/`): due passi
  (`?passo=2`): «Coperti e piatti» e «Menu da stampare». Un servizio esistente salva i coperti da solo (`useQtySaver`,
  `row_version` dall'ultima risposta); uno da creare nasce solo andando avanti, con i coperti scritti; il percorso non
  invia mai `planning_mode`. Un servizio senza piatti si riempie da ciclo o copia (contratto: `apply`/`duplicate`). Il
  PDF e la stampa del menu seguono una regola sola, decisa dal server (`layout` di ogni giorno in `plan/menu/`: tutto
  il giorno su una pagina con corpo ≥ 11 pt, altrimenti una pagina per servizio); il CSS di stampa
  (`styles/wizard-servizio.css`) ne riprende le misure e l'E2E «stampa» conta le pagine con 21 piatti e una nota di 4 righe.

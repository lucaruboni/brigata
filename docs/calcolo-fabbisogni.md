# Regole di calcolo: porzioni, fabbisogni, ordini

Il motore è **deterministico**: stessi dati → stesso risultato. Non usa servizi AI.
Implementazione: `backend/apps/procurement/engine/` (funzioni pure, senza database) e
`backend/apps/procurement/planning.py` (raccolta dati dal database).
Tutta l'aritmetica usa `Decimal`. Le quantità mostrate sono arrotondate a 3 decimali
solo in visualizzazione.

## 1. Porzioni per servizio

Per ogni servizio (data + colazione/pranzo/cena) e per ogni **portata** (antipasto, primo, …):

- **Partecipanti alla portata** `P = arrotonda(coperti × partecipazione% / 100)`
  (partecipazione predefinita 100%; arrotondamento al più vicino, .5 per eccesso).
- Un piatto è **alternativo** (gli ospiti scelgono fra i piatti alternativi della portata)
  oppure **servito a tutti** (ogni partecipante lo riceve).
- Piatti *serviti a tutti*: porzioni = `P` (o le porzioni confermate, se indicate).
- Piatti *alternativi*, secondo la modalità del servizio:
  - **confermato**: porzioni = quantità confermate per piatto. Una quantità mancante
    è segnalata (`dish_missing_confirmed`) e vale 0 nel calcolo.
  - **stima**: `P` viene ripartito tra le alternative secondo le percentuali.
  - **misto**: `C` = somma dei confermati; `R = P − C` restanti; `R` viene ripartito
    secondo le percentuali e sommato ai confermati di ciascun piatto.
    La distribuzione **non** viene applicata di nuovo all'intero numero di coperti.
    Se `C > P` viene segnalato e `R = 0`.
- **Ripartizione con resti maggiori** (metodo di Hamilton): ogni alternativa riceve
  la parte intera di `R × quota`; le unità mancanti vanno alle parti frazionarie più
  grandi (a parità, ordine dei piatti). Così la somma è esattamente `R`.
  Se le percentuali non sommano a 100 il servizio è segnalato (`shares_inconsistent`)
  e ogni piatto è arrotondato singolarmente (il totale può differire da `R`).
- **Nessuna percentuale nella portata**: se **nessuna** alternativa della portata ha la percentuale, le alternative
  valgono in parti uguali (`100 / n` ciascuna, poi resti maggiori: 100 su 3 piatti → 34, 33, 33), con avviso
  informativo `share_default`. Se almeno una ha la percentuale, quelle mancanti valgono 0% (`share_missing`) come
  sopra: una scelta parziale dello chef non viene completata dall'app.
- **Margine prudenziale** (servizio, altrimenti predefinito della struttura):
  `porzioni pianificate = ⌈porzioni × (1 + margine/100)⌉` (arrotondate per eccesso
  alla porzione intera).

Esempi (casi D, E): 100 coperti, secondi alternativi 60/40 → 60 e 40.
Modalità mista con 20+10 confermati → restano 70 → 42 e 28 → totali 62 e 38.

### 1-bis. Buffet

Al buffet ogni ospite si serve da solo e può prendere più piatti: non esiste una scelta fra alternative.

- Un piatto può essere servito **a buffet** (`serving = "buffet"`) in qualunque modalità, anche
  **confermato** («prenotato»): gli ospiti prenotano le alternative, il buffet accanto è sempre stimato.
- `quota%` del piatto a buffet (campo `share_percent`) = percentuale dei partecipanti alla portata che
  ne prende **una porzione** di riferimento. Le quote dei piatti a buffet sono **indipendenti**: la loro
  somma può essere diversa da 100 (es. 4 contorni al 50% = 2 porzioni a testa) e non genera
  `shares_inconsistent`. Le quote delle alternative della stessa portata restano separate.
- Quota mancante → `100 / numero di piatti a buffet della portata` (in totale una porzione a testa),
  con avviso informativo `buffet_share_default`.
- `porzioni = ⌈P × quota% / 100⌉` (per eccesso: al buffet non si deve restare senza).
  Se sono indicate porzioni confermate per il piatto, si usano quelle (come per «servito a tutti»).
- Poi il **margine prudenziale** come per gli altri piatti: `⌈porzioni × (1 + margine/100)⌉`.
- Modalità di servizio **solo buffet** (`planning_mode = "solo_buffet"`): **tutti** i piatti del servizio
  sono calcolati come buffet, qualunque sia il loro `serving`; servono i coperti (`covers_missing` se
  mancano). Le quantità confermate (`confirmed_portions`) di **qualsiasi** piatto non si usano e le
  percentuali delle alternative sono lette come quote buffet (nessun `shares_inconsistent`,
  `share_missing` o `confirmed_exceed_covers`). Il piatto risulta `serving = "buffet"` nel piano.
- La spiegazione mostra la formula, es. «Buffet: 80 partecipanti × 50% = 40 porzioni, + margine 5% = 42»
  (se il prodotto non è intero: «80 partecipanti × 33,33% = 26,67 → 27 porzioni»). Compare in `explanation` del piatto
  e in `portions_note` delle fonti del «Perché».
- Il calcolo con la quota mancante è esatto (`⌈P / n⌉`): 70 partecipanti su 7 piatti danno 10 porzioni, non 11.

#### Opzioni buffet (per struttura, ognuna si attiva nelle impostazioni)

Valgono solo per i piatti a buffet (`serving = "buffet"` o qualunque piatto in `solo_buffet`) e solo se
l'opzione della struttura è attiva; a opzione spenta i dati restano salvati ma non contano.

**a) Minimo in esposizione** (`buffet_min_display`, campo `min_portions` del piatto):
`porzioni finali = max(⌈porzioni × (1 + margine/100)⌉, minimo)`. Il minimo non si applica se mancano i
coperti. La spiegazione aggiunge «, minimo in esposizione 30 → 30» solo quando il minimo prevale.
Esempio: 80 coperti, quota 10% → 8, margine 5% → 9, minimo 30 → **30**.

**b) Grammi a testa** (`buffet_grams_per_head`, campo `grams_per_head` della portata del servizio o del ciclo):
se la portata ha `G` grammi a testa, i grammi del piatto sono `P × G × w`, con `w` = quota% / 100 del piatto.
Le quote mancanti si dividono in parti uguali la parte restante (100% − somma delle quote indicate); se le
quote indicate superano il 100% si usano normalizzate (somma 100%) e i piatti senza quota non ricevono nulla
(avviso `buffet_shares_over_100`). `porzioni = ⌈grammi / peso della porzione⌉`, con
peso della porzione = somma delle righe a massa (g/kg, sotto-ricette espanse) / porzioni di riferimento
della ricetta (arrotondato a 0,01 g; righe a volume o a pezzi non contano). Peso non calcolabile →
avviso `buffet_portion_weight_missing` e per quel piatto vale la regola della quota. Senza `G` vale la quota.
Esempio: 80 coperti, 150 g a testa, tre contorni 50/30/(mancante → 20) con porzioni da 120/100/200 g →
12 000 g → 6 000 ÷ 120 = **50**, 3 600 ÷ 100 = **36**, 2 400 ÷ 200 = **12** porzioni. La spiegazione:
«Buffet: 80 partecipanti × 150 g × 50% = 6000 g ÷ 120 g a porzione = 50 porzioni, + margine 5% = 53».

**c) Avanzi e quota che impara** (`buffet_learn_leftovers`, campo `leftover_portions` del piatto): a servizio
concluso (oggi o passato, solo piatti a buffet) si registrano le porzioni avanzate. Per ogni piatto a buffet
la **quota proposta** è la media, sugli ultimi 5 servizi precedenti con avanzi registrati (stessa ricetta e
portata, servizio in cui il piatto era a buffet, partecipanti > 0), di
`(porzioni pianificate finali − avanzate) / partecipanti × 100`, arrotondata a 1 decimale e limitata a 0–100.
Le porzioni pianificate di un servizio passato sono ricalcolate con i dati attuali. È **solo un
suggerimento** (`suggested_share_percent`, con `suggestion_basis`: data, pianificate, avanzate, partecipanti):
non modifica mai le quote. Esempio: 100 partecipanti, 50 pianificate, avanzi 10/20/30 → consumo 40/30/20 → **30%**.

**d) Banchi e teglie** (`buffet_trays`): il campo `station` («banco») raggruppa i piatti a buffet nella scheda
«Produzione buffet» (senza banco: la portata). Per ogni piatto: porzioni finali da preparare,
`teglie = ⌈porzioni / porzioni per teglia⌉` (`portions_per_tray` e `tray_label` della ricetta) e peso =
porzioni × peso della porzione, se calcolabile; totale del servizio (parziale se manca qualche peso).
La scheda non fa alcuna indicazione sugli allergeni.

Esempio: 80 coperti, contorni a buffet senza quote (3 piatti) → `⌈80 × 33,33%⌉ = 27` porzioni ciascuno;
con quote 60/50/40 → 48, 40, 32 (120 porzioni: in media 1,5 contorni a testa).

## 2. Dalla porzione all'ingrediente

Per ogni riga di ricetta (versione collegata al piatto del servizio):

- `quantità per porzione = quantità riga / porzioni di riferimento della versione`
- `fabbisogno netto prima del margine = quantità per porzione × porzioni`
- `fabbisogno netto = quantità per porzione × porzioni pianificate`
- **Resa** (quota utilizzabile del prodotto acquistato): resa del prodotto selezionato se
  indicata, altrimenti resa dell'ingrediente, predefinita 100%.
  - Riga **netta** → `fabbisogno lordo = netto / (resa/100)`.
  - Riga **lorda** (già riferita al prodotto acquistato) → resa **non** applicata.
  Esempio (caso B): 4,4 kg netti con resa 80% → 5,5 kg lordi.
- Margine, resa e confezioni sono tre concetti distinti: non esiste un campo "scarto".

## 2-bis. Sotto-ricette (preparazioni di base) e righe non quantificate

Specifica completa in `ricettario.md`. Prima del calcolo ogni ricetta è **espansa** (funzione pura):

- una riga che rimanda a una sotto-ricetta usa la **versione corrente** della base;
- `fattore = quantità` se l'unità è `dose`; altrimenti `fattore = quantità convertita / resa della dose`
  (resa dichiarata sulla versione della base, oppure somma delle sue righe se tutte massa o tutte volume);
- ogni riga della base entra nella ricetta madre con `quantità × fattore` (netto/lordo della riga della base),
  poi si applicano normalmente le regole del §2; l'espansione è ricorsiva (max 5 livelli, cicli vietati al salvataggio; al massimo 5 000 righe-ingrediente per ricetta
  espansa, oltre si interrompe con avviso `subrecipe_invalid`);
- resa mancante o non convertibile → avviso `subrecipe_yield_missing`, la riga non contribuisce;
- righe con quantità non indicata («q.b.», «una presa») non contribuiscono → avviso informativo
  `quantity_not_specified`, che non blocca gli ordini;
- la spiegazione mostra il percorso, es. «Crostata → Pasta frolla → Burro: 125 g × 0,5 dose».

Esempio: Pasta frolla (dose: 500 g farina, 250 g burro, 200 g zucchero, 2 uova = resa calcolata 950 g + uova in pezzi
non sommabili → resa da dichiarare). Con resa dichiarata 1 000 g, «400 g di Pasta frolla» → fattore 0,4 → 200 g farina,
100 g burro, 80 g zucchero, 0,8 uova per le porzioni di riferimento della crostata.

## 3. Unità

- g↔kg e ml↔l sempre. Pezzi ↔ massa/volume solo con `grammi per pezzo` / `ml per pezzo`
  dichiarati sull'ingrediente. Massa ↔ volume solo con `densità (g/ml)` dichiarata.
- Il fabbisogno è espresso nella dimensione della confezione del prodotto scelto.
  Se la conversione non è possibile l'articolo è segnalato (`incompatible_units`),
  **non** è ordinabile e non viene generata alcuna riga d'ordine (caso F).
- Prodotti in salamoia/sott'olio: `contenuto utilizzabile` (es. sgocciolato) sostituisce il
  contenuto nominale nel calcolo delle confezioni; entrambi sono mostrati.

## 4. Prodotto e fornitore

- Si usa il **prodotto preferito** dell'ingrediente; se manca e c'è un solo prodotto attivo,
  quello. Altrimenti `no_product` (ingrediente senza fornitore/confezione): non ordinabile.
- Le alternative non vengono mai sostituite automaticamente.

### 4-bis. Scelte «per questo giro», esclusioni e lista della spesa

Il wizard «Prepara gli ordini» non cambia il motore: gli passa due parametri facoltativi
(`build_plan_input(product_choices=, excluded_ingredients=)`, e `generate_orders` con gli stessi).

- **Scelta di prodotto** (`ingrediente → prodotto`): per quell'ingrediente si usa il prodotto scelto al posto del
  preferito. Deve essere attivo, dello stesso ingrediente e della stessa struttura, con fornitore attivo; altrimenti
  errore di validazione (400), mai sostituzione silenziosa. Resa, confezioni, costi e consegne seguono il prodotto scelto.
  Con `remember_choices` il prodotto scelto diventa anche il preferito dell'ingrediente (con registrazione dell'evento).
- **Esclusione**: l'ingrediente esce dal calcolo («lo compro fuori», «ce l'ho già»): nessuna riga d'ordine.
- **Senza parametri** il risultato è identico a prima.
- **Coerenza delle bozze**: vedi §9. Una scelta «per questo giro» diversa dal prodotto predefinito è segnata nella riga
  (`calc_detail.chosen`) e resta valida per i giorni che copre anche se un giro successivo non la ripete.

**Lista della spesa** (`shopping.py`): per ogni ingrediente la quantità da comprare nel periodo è
`fabbisogno lordo − scorta nota − arrivi`, con le regole dei §5 e §7 (scorta consumata una volta, bozze non sono
arrivi, ricezioni come scorta). Non è un secondo calcolo: si esegue lo stesso `compute_plan` dando a ogni ingrediente
un prodotto *neutro* (confezione 0,001 g/ml/pz, un solo fornitore senza giorni di consegna), così il valore è il
massimo scoperto cumulato del periodo, indipendente da confezioni e consegne. L'**unità naturale** è quella delle righe
di ricetta se è una sola, altrimenti quella del prodotto preferito. La quantità mostrata usa la resa del prodotto
predefinito (o dell'ingrediente); per un candidato con resa diversa si ricalcola con la sua, quindi confezioni e costo
sono quelli che avrebbe l'ordine. `comparable_price` è il prezzo per kg, litro o pezzo di contenuto utilizzabile: si
confronta solo tra prodotti con la stessa resa. Per ogni prodotto
candidato (attivo, fornitore attivo) si applicano le stesse formule del §7 (`packs_for`) e del §8 (costo, mai 0):
confezioni, quantità ordinata, eccedenza, costo; unità non convertibili → `unit_compatible = false`. Un prezzo con data
oltre 60 giorni dà l'avviso informativo `price_old`. Il preferito è solo il valore predefinito: il «più conveniente» non è
mai scelto dall'app.

## 5. Disponibilità, arrivi e allocazione nel tempo

Per ogni ingrediente si simula una **linea temporale** a partire da `T0`:

- `T0` = istante dell'ultimo conteggio manuale, se esiste (e non più vecchio di 31 giorni rispetto
  all'inizio del periodo); altrimenti l'inizio di oggi o del periodo, se precedente. Senza conteggio
  la scorta è **sconosciuta** (`stock_unknown`): parte da 0 ed è segnalata, ma le ricezioni da `T0`
  in poi contano (la merce ricevuta oggi per un servizio futuro non viene riordinata).
  Un conteggio pari a 0 è invece una scorta **nota** nulla.
- Entrate:
  - scorta del conteggio a `T0`;
  - **ricezioni** registrate dopo `T0` (la merce ricevuta diventa scorta all'istante della ricezione);
  - **arrivi**: righe di ordini `confermato`, `inviato` o `ricevuto_parziale`, per la sola quota non
    ancora ricevuta, alla data di consegna (inizio giornata).
  - Gli ordini in **bozza** non sono arrivi (caso K).
  - Una quantità ricevuta esce dagli arrivi ed entra nelle scorte: mai contata due volte (caso K).
- Uscite: i fabbisogni lordi dei servizi con data/ora ≥ `T0` e ≤ fine periodo, in ordine
  cronologico (colazione 07:00, pranzo 12:00, cena 19:00, ora locale). I servizi fuori dal periodo
  richiesto consumano le scorte che trovano ma **non generano ordini**, anche se cadono dopo la prima
  consegna: quello che manca a loro è segnalato (`prior_shortage`), non aggiunto alla quantità.
- La stessa scorta è consumata **una sola volta**, dal servizio che viene prima (caso J).
- Un arrivo con consegna successiva a un servizio non ne copre il fabbisogno.
- Se prima del periodo il saldo diventa negativo, al momento dell'inizio del periodo viene
  riportato a 0 con avviso (`prior_shortage`): non si ordina retroattivamente.

## 6. Consegne e orizzonte d'acquisto

L'orizzonte di approvvigionamento è distinto dalla durata del ciclo: un menu di 15 giorni
non genera un'unica consegna di freschi.

- Fornitore con **giorni di consegna** configurati: ogni servizio è assegnato alla consegna
  più recente con `oggi ≤ consegna ≤ data servizio`. Una consegna copre i servizi fino alla
  consegna successiva. Se nessuna consegna utile esiste tra oggi e il servizio →
  consegna = data del servizio con avviso `no_delivery_day`.
- Fornitore **senza** giorni configurati: consegna alla data del primo servizio (non passato) del periodo che ne ha
  bisogno, con avviso `delivery_days_missing`. Se per gli stessi giorni c'è già una bozza, resta la sua data: ogni
  servizio va all'ultima consegna proposta che arriva in tempo, e una consegna nuova nasce solo per i giorni prima.
- **Data d'invio** = consegna − anticipo (giorni). Se la data d'invio è passata, o è oggi e
  l'orario limite è superato → `deadline_passed` (avviso chiaro, la proposta resta visibile).
- Servizi con data già passata nel periodo → `service_in_past`, nessun ordine.

## 7. Quantità da ordinare e confezioni

Per ogni consegna (in ordine cronologico), sul segmento di linea temporale che va dalla
consegna alla consegna successiva:

- `deficit` = massimo scoperto cumulato del segmento, considerando saldo iniziale, ricezioni e
  arrivi nel segmento, prima di questo nuovo ordine. È la **quantità da acquistare** (≥ 0).
- `confezioni = ⌈deficit / (contenuto utilizzabile × multiplo)⌉ × multiplo`
  (multiplo minimo in unità d'acquisto, es. 1 confezione; 0,5 per prodotti a peso).
  Il deficit è arrotondato a 6 decimali prima dell'arrotondamento per evitare confezioni
  extra dovute a periodici (es. 1000 g / 3 porzioni).
- `eccedenza = confezioni × contenuto utilizzabile − deficit`: resta in scorta e copre i
  servizi successivi (residui di confezione allocati in ordine cronologico).
- Il risultato non è mai negativo.

Esempio (caso C): panna 2,2 l, disponibile 0,3 l, nessun arrivo, confezione 1 l →
da acquistare 1,9 l → 2 confezioni → eccedenza 0,1 l.

## 8. Costi

- `prezzo per unità d'acquisto × confezioni`, oppure `prezzo al kg/l/pz × quantità ordinata`.
- Prezzo mancante → costo **non disponibile** (mai 0); i totali per fornitore/ordine riportano
  `cost_complete = false` ("totale parziale").

## 9. Ordini, fotografie e differenze

- La generazione crea/aggiorna solo **bozze** per (fornitore, data di consegna). Se lo chef ha spostato la data di una
  bozza, la nuova data resta.
- **Una regola sola per le bozze già fatte** (`drafts.py`): ogni riga calcolata sa per quali giorni serve (le sue fonti).
  Rifare un giro, per lo stesso periodo o per un altro, non ordina mai due volte lo stesso giorno e non perde un giorno
  già coperto:
  - le righe calcolate per i giorni richiesti si sostituiscono, anche se erano di un altro fornitore; se il piatto non è
    più in menu, si tolgono;
  - se la riga copriva anche altri giorni, quelli restano: con lo stesso prodotto si sommano nella stessa riga, con un
    prodotto diverso (o un'esclusione) restano al prodotto di prima, ricalcolati;
  - le bozze che riguardano solo altri giorni non si toccano;
  - un ingrediente che non si può ordinare (nessun prodotto, unità incompatibili) lascia la sua riga com'è: niente si
    toglie senza qualcosa che lo sostituisca. Lo stesso vale quando si genera per un solo fornitore;
  - una bozza generata che resta senza righe (e senza note) si elimina; il periodo coperto si ricava dalle righe.
- **Quantità scritte a mano** (`manual_override`): restano, anche a zero, e seguono la riga se cambia la consegna. Si
  tolgono solo quando lo chef sceglie un altro prodotto o esclude l'ingrediente, e la risposta lo dice (`removed`). Se il
  fabbisogno sparisce da solo restano con `calculated_packs = 0` e vengono segnalate (`leftovers`).
- Le **differenze** usano i prodotti dell'ordine stesso, anche quelli scelti «per questo giro», e saltano i giorni che
  un'altra bozza copre già.
- Alla **conferma** l'ordine salva una fotografia (righe, quantità, dettagli di calcolo, versioni
  delle ricette). Modifiche successive a ricette/menu/coperti non lo riscrivono (caso G):
  `GET orders/{id}/diff/` mostra le differenze rispetto al fabbisogno attuale.

## Codici di avviso

| Codice | Significato |
|---|---|
| `covers_missing` | coperti non indicati in un servizio in modalità stima/mista/solo buffet, o con piatti a buffet |
| `dish_missing_confirmed` | piatto senza quantità confermata in modalità confermata |
| `share_missing` | alternativa senza percentuale in stima/mista, quando altre della portata ce l'hanno (vale 0%) |
| `share_default` | nessuna alternativa della portata ha la percentuale: parti uguali (informativo) |
| `shares_inconsistent` | percentuali alternative che non sommano a 100 |
| `buffet_share_default` | piatto a buffet senza quota: usata la ripartizione uguale fra i piatti a buffet della portata (informativo) |
| `buffet_shares_over_100` | grammi a testa con quote buffet oltre 100%: normalizzate (informativo) |
| `buffet_portion_weight_missing` | grammi a testa senza peso della porzione calcolabile: per quel piatto vale la quota |
| `confirmed_exceed_covers` | confermati > partecipanti |
| `no_product` | ingrediente senza prodotto/fornitore selezionabile |
| `incompatible_units` | unità non convertibili senza equivalenza dichiarata |
| `stock_unknown` | nessun conteggio di disponibilità |
| `prior_shortage` | scorte insufficienti per servizi precedenti al periodo |
| `no_delivery_day` / `delivery_days_missing` | consegne non configurate o non utili |
| `deadline_passed` | termine d'ordine superato |
| `service_in_past` | servizio con data passata |
| `recipe_without_ingredients` | piatti in menu senza nemmeno un ingrediente: quello che serve non è nel calcolo né nella lista della spesa |
| `price_missing` | prezzo assente: costo non calcolabile |
| `approximate_quantities` | ricetta con quantità indicative |
| `subrecipe_yield_missing` | preparazione di base senza resa dichiarata né calcolabile (ingredienti in pezzi o dosi) usata con una quantità in g/ml: la riga **non è inclusa** nel calcolo |
| `quantity_not_specified` | riga di ricetta senza quantità («q.b.», «un pizzico»): non entra nel calcolo |
| `subrecipe_invalid` | preparazione di base non utilizzabile al momento del calcolo (ciclo, oltre 5 livelli o ricetta mancante): la riga non è inclusa; anche quando una ricetta espansa supera 5 000 righe-ingrediente (le righe successive non sono incluse) |

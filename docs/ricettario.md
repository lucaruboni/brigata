# Ricettario: sotto-ricette, importazione, Word/PDF, foto (specifica v0.2)

Decisioni del proprietario del prodotto (2026-12-12):

- le ricette possono contenere **sotto-ricette** (preparazioni di base: pasta frolla, crema pasticcera, pan di
  Spagna…), indicate **a peso/volume** («400 g di Pasta frolla») **o a dosi** («1 dose di Pasta frolla»);
- il ricettario si consulta e si modifica **nell'app** (procedimento con grassetto ed elenchi) e si **esporta in Word
  (.docx) e PDF**; un Word esportato e modificato si **reimporta** con anteprima delle differenze;
- le **foto** delle ricette si importano subito;
- importazione delle ricette anche da **CSV** (come i prodotti), con modello da scaricare;
- il primo ricettario reale (dolci di un pasticcere, ~150 ricette) va **solo nell'account del suo autore**: i dati
  reali non entrano mai nel repository. Un ricettario già compilato per altri utenti sarà in futuro una funzione a
  pagamento (fuori da questa specifica).

Termini nell'interfaccia: **Preparazione di base** (la sotto-ricetta), **dose** (la ricetta di base così come è
scritta), **resa della dose** (quanto pesa/misura una dose pronta).

## 1. Modello dati

`Recipe` (non versionati):

- `is_base: bool` (default `false`) — «Preparazione di base». Le basi restano normali ricette: si possono anche
  mettere in menu, ma nei selettori dei piatti compaiono dopo i piatti e con l'etichetta «Base».
- `photo` — immagine facoltativa (vedi §6). Esposta come `photo_url` (o `null`) e `photo_updated_at`.

`RecipeVersion` (immutabile, come oggi):

- `yield_quantity: decimal | null`, `yield_unit: g|kg|ml|l|pz | null` — resa della dose. Se assente e tutte le righe
  con quantità sono massa (o tutte volume), la resa **calcolata** è la somma delle righe convertite (esposta come
  `yield_computed`, sola lettura, con `yield_is_computed: bool`). Serve solo quando la ricetta è usata a peso/volume.
- `procedure: string` — procedimento in **HTML ristretto** (sostituisce `prep_notes`; migrazione: testo esistente →
  paragrafi `<p>` con escape). Tag ammessi: `p, br, strong, em, u, ul, ol, li, h3`; nessun attributo. Il server
  **sanifica sempre** (libreria `nh3`); ciò che non è ammesso viene rimosso, non rifiutato. Max 50 000 caratteri.

`RecipeLine`:

- esattamente uno tra `ingredient` e `sub_recipe` (FK a `Recipe` della stessa struttura, `PROTECT`).
- `quantity: decimal | null` — `null` ammesso solo con `quantity_note` non vuota (es. «q.b.», «una presa», «un
  bicchierino»): riga **non quantificata**, mostrata nel ricettario ma esclusa dal calcolo (vedi §2).
- `quantity_note: string` (max 60).
- `unit`: per righe ingrediente `g|kg|ml|l|pz` (come oggi); per righe sotto-ricetta anche `dose`.
- Vincoli: una ricetta non può contenere sé stessa direttamente o indirettamente (**cicli vietati**, 400 con
  messaggio che mostra il percorso, es. «Crostata → Pasta frolla → Crostata»); profondità massima **5** livelli.

## 2. Calcolo (vedi anche `calcolo-fabbisogni.md` §2-bis)

Le sotto-ricette sono **espanse** prima del calcolo, in una funzione pura del motore (`expand_recipe`):

- La sotto-ricetta usa la **versione corrente** della base al momento del calcolo (aggiornare la frolla aggiorna
  tutte le torte che la usano; gli ordini restano fotografati come oggi).
- Fattore della riga sotto-ricetta, riferito alle porzioni di riferimento della ricetta madre:
  - `dose`: `fattore = quantità` (1 dose = tutte le righe della base così come sono scritte);
  - `g|kg|ml|l|pz`: `fattore = quantità convertita / resa della dose` (resa dichiarata, altrimenti calcolata).
    Se la resa manca o non è convertibile → avviso `subrecipe_yield_missing` sulla riga, che non contribuisce.
- Ogni riga della base diventa una riga della madre con `quantità × fattore`; la base/netto della riga figlia
  resta la sua. Le righe della base con a loro volta sotto-ricette si espandono ricorsivamente.
- Le righe non quantificate (`quantity = null`) non contribuiscono e producono l'avviso informativo
  `quantity_not_specified` (una volta per ingrediente e servizio), senza bloccare gli ordini.
- La spiegazione «Perché» di un fabbisogno mostra il percorso (es. «Crostata ricotta e papavero → Pasta frolla →
  Burro: 125 g × 0,5 dose»).
- Il calcolo resta deterministico e spiegabile; nessuna AI.

## 3. API (`/api/s/{sid}/recipes/`)

Estensioni dei payload esistenti (il dettaglio definitivo va in `api-contratto.md`):

- `Recipe`: `+ is_base, photo_url, photo_updated_at, used_in: [{id, name}]` (ricette che la usano come base).
- `RecipeVersion`: `prep_notes` → `procedure`; `+ yield_quantity, yield_unit, yield_computed, yield_is_computed`.
- Riga: `{id, ingredient|null, ingredient_name, sub_recipe|null, sub_recipe_name, quantity|null, quantity_note,
  unit, basis, note, sort}`.
- `GET recipes/?is_base=1|0`, `?q=` (nome normalizzato).
- `PUT recipes/{id}/photo/` multipart `file` (JPEG/PNG/WebP, max 10 MB) → ridimensionata, 200 con `Recipe`;
  `DELETE recipes/{id}/photo/`; `GET recipes/{id}/photo/` → l'immagine (solo membri della struttura).
- `GET recipes/ricettario/?formato=pdf|docx[&ids=1,2,3][&categoria=dessert][&basi=1]` → documento intero o
  selezione (allegato `ricettario-<struttura>.pdf|.docx`). Contenuto: copertina (nome struttura, data), indice,
  una ricetta per pagina con titolo, foto (copia ridotta a 800 px, creata alla prima esportazione e conservata accanto
  alla foto come `…-print.jpg`; sparisce con la foto), porzioni (con «indicative» se `quantities_approximate`), resa della dose
  per le basi, ingredienti (righe non quantificate con la loro nota; sotto-ricette come «400 g di Pasta frolla →
  vedi pag. N»), procedimento formattato, «Usata in: …» per le basi. Nel .docx ogni ricetta ha un titolo con stile
  `Heading 1` e un segnalibro `brigata_r<ID>` per la reimportazione.
- `POST recipes/import-docx/` multipart `file` (.docx, max 80 MB), `?dry_run=1` per l'anteprima. Riconosce:
  1. **Word esportato da Brigata** (segnalibri `brigata_r<ID>`): aggiorna le ricette esistenti creando nuove
     versioni solo dove qualcosa cambia; anteprima con le differenze per ricetta (righe aggiunte/tolte/cambiate,
     procedimento cambiato sì/no, porzioni);
  2. **Word libero** (es. un ricettario scritto a mano): una ricetta per sezione; il titolo è il primo testo della
     sezione (anche in caselle di testo/WordArt `w:txbxContent`) o un `Heading`; le sezioni sono separate da
     interruzioni di pagina/sezione o da titoli. Righe ingrediente riconosciute con regole deterministiche
     (`Gr 250 di zucchero`, `250 g zucchero`, `Kg 1 di…`, `Lt 1 di…`, `N° 3 uova`, `½ bustina di lievito (8 gr circa)`
     → 8 g, frazioni ½ ¼ ¾, `q.b.`/`una presa`/`un pizzico` → riga non quantificata). Sottotitoli come
     «Per la frolla:», «Crema pasticcera:» aprono un **gruppo** proposto come preparazione di base (se esiste già una
     base con lo stesso nome normalizzato la si collega, altrimenti se ne propone una nuova «Pasta frolla (Nome
     ricetta)»); il resto del testo è il procedimento; la prima immagine della sezione è la foto.
  Abbinamento ingredienti: nome e sinonimi degli ingredienti della struttura, poi catalogo comune (crea
  l'ingrediente dal catalogo), altrimenti ingrediente nuovo segnalato. Porzioni: se il testo le indica («per 8
  persone», «dose per 1 crostata da 24 cm o 8 crostatine» → 8) si usano; altrimenti **stima indicativa** =
  `max(1, arrotonda(peso totale in g / 100))` con `quantities_approximate = true` e motivo `stimate dal peso`.
  Risposta: `{created, updated, unchanged, ingredients_created, bases_created, errors: [{recipe, message}],
  recipes: [{key, title, action: "create"|"update"|"unchanged", is_base, portions, portions_source, photo: bool,
  lines: [{text, status: "ok"|"new_ingredient"|"catalog"|"not_quantified"|"sub_recipe"|"unparsed", ingredient,
  quantity, unit, quantity_note, sub_recipe}], procedure_preview, diff?}]}`. Le righe `unparsed` finiscono nel
  procedimento sotto «Da sistemare» e non bloccano l'import. La conferma (senza `dry_run`) accetta anche
  `overrides` JSON facoltativo `{key: {title?, portions?, is_base?, skip?}}` dall'anteprima.
- `POST recipes/import-csv/` multipart `file`, `?dry_run=1`. Una riga per riga di ricetta; colonne (intestazioni
  normalizzate come per i prodotti): `ricetta; categoria; porzioni; base; resa; unita_resa; riga; quantita; unita;
  netto_lordo; nota; procedimento; porzioni_teglia; etichetta_teglia`. Obbligatorie: `ricetta`, `riga`. Le colonne
  della ricetta (categoria, porzioni, base, resa, procedimento, porzioni_teglia, etichetta_teglia) si leggono dalla
  prima riga di quella ricetta che le ha. `porzioni_teglia` (intero da 1 a 10000) e `etichetta_teglia` (fino a 20
  caratteri, es. «teglia», «vaschetta») sono facoltative e valgono per la ricetta (scheda «Produzione buffet»): valori
  non validi → errore su quella ricetta; per una ricetta esistente, colonne vuote o assenti non cambiano nulla e se cambia
  solo la teglia si aggiornano i due campi senza creare una nuova versione. `riga` è un ingrediente o il
  nome di un'altra ricetta (del file o già esistente) → riga sotto-ricetta (`unita` `dose` o peso/volume). Quantità
  vuota con `nota` («q.b.») → riga non quantificata. Ricette già esistenti con lo stesso nome → nuova versione se
  cambiano. Ordine delle ricette nel file libero; cicli → errore su quelle ricette. Risposta come import-docx.
- `GET recipes/modello/?tipo=csv|pdf` — modello CSV (UTF-8 con BOM, `;`, intestazioni e due ricette d'esempio
  fittizie: «Pasta frolla» base e «Crostata alla confettura» che la usa a peso, con 12 porzioni per «teglia») e
  foglio PDF da stampare (la scheda vuota ha anche i campi «Per il buffet»). L'esportazione Word/PDF del ricettario
  non riporta le teglie: non c'è quindi il giro Word → Brigata per questi due campi.

## 4. Interfaccia

- **Ricette**: elenco con filtro Piatti/Basi, ricerca; ogni ricetta con foto in miniatura.
- **Dettaglio/modifica**: righe con un unico selettore che cerca ingredienti **e** ricette (le ricette marcate
  «Ricetta»/«Base»); per le righe ricetta l'unità include «dose»; riga «q.b.» (quantità facoltativa + nota);
  resa della dose per le basi (con la resa calcolata mostrata come suggerimento); **editor del procedimento**
  (grassetto, corsivo, sottolineato, elenco puntato/numerato, sottotitolo) su `contentEditable` ristretto o
  libreria leggera caricata solo in questa pagina; foto (carica, sostituisci, rimuovi; su telefono anche da
  fotocamera).
- **Ricettario** (`/ricette/ricettario`): lettura a pagina intera stile libro (indice, una ricetta per schermata,
  scorrimento/swipe tra ricette, foto grande, link alle basi «vedi Pasta frolla»), pulsanti «Scarica Word»,
  «Scarica PDF», «Importa da Word», «Importa da CSV» (con link al modello).
- **Import**: anteprima per ricetta (titolo e porzioni modificabili, escludi, stato di ogni riga con colori neutri
  e testo), poi «Importa N ricette».
- Stile: lo stesso compatto bianco e nero di Ordini/Fornitori; italiano; accessibile.

## 5. Sicurezza e limiti

- Tutto sotto `/api/s/{sid}/` con i permessi esistenti (lettura membri, scrittura ruoli che oggi modificano le
  ricette); foto servite solo a membri (niente URL pubblici in `/media/`).
- `.docx`: è uno ZIP → limiti contro zip bomb (dimensione totale decompressa max 300 MB, max 2 000 voci, nessun
  percorso assoluto); niente macro eseguite (si legge solo XML); XML con `defusedxml` o parser senza entità esterne.
- Immagini: Pillow con `MAX_IMAGE_PIXELS`, ridimensionate a lato lungo 1600 px, JPEG qualità 82, EXIF rimosso.
- Le foto stanno in `MEDIA_ROOT` (volume Docker dedicato) e vanno incluse in backup/ripristino.

## 6. Fuori da questa versione

- Ricettario precompilato per nuovi utenti (futura funzione a pagamento).
- Allergeni (decisione di prodotto: nessun dato su allergeni).
- Costo per porzione delle ricette.

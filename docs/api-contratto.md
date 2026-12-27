# Contratto API (v0.1)

Fonte di verità condivisa tra backend e frontend. Lo schema OpenAPI generato
(`/api/schema/`) prevale in caso di divergenza: questo documento descrive le intenzioni.

## Convenzioni

- Base: `/api/`. JSON. Autenticazione a sessione (cookie `sessionid`) + CSRF:
  il client legge il cookie `csrftoken` e lo invia nell'header `X-CSRFToken`
  su ogni richiesta non-GET. `GET /api/auth/csrf/` imposta il cookie.
- Dati di una struttura: `/api/s/{sid}/...`. Un utente non membro riceve **404**
  (mai 403), anche se l'id esiste.
- Ruoli: `admin`, `chef`, `operatore`. Lettura: tutti. Scrittura: `admin`+`chef`,
  salvo eccezioni indicate (✱ = consentito anche all'operatore).
- Decimali serializzati come **stringhe** (`"4.400"`). Date `YYYY-MM-DD`, datetime ISO 8601.
- Concorrenza: le risorse con `row_version` lo restituiscono; se il client lo invia
  in PATCH/PUT e non coincide → **409** `{"detail": "...", "code": "conflict"}`.
- Idempotenza: le POST che creano ordini/ricezioni accettano l'header
  `Idempotency-Key` (UUID generato dal client per ogni intento). Stessa chiave → stessa
  risposta, nessun duplicato.
- Errori di validazione: 400 con `{campo: ["messaggio"]}` o `{"detail": "..."}`; messaggi in italiano.
- Filtri per id non numerici → lista vuota; date di filtro non valide → 400; corpo JSON che non è un oggetto → 400.
- Limiti di frequenza: endpoint di autenticazione (20/min, per IP; vale anche per `/admin/login/`), `register/` (30/ora per IP), `members/` (30/min; l'aggiunta di un membro, `POST`, 20/ora per utente, `BRIGATA_MEMBERS_ADD_THROTTLE`) e le azioni costose (importazioni Word/CSV di ricette e prodotti, `recipes/ricettario/`, `copy-from/` senza `dry_run`: 20/min per utente; le anteprime `dry_run` non sono limitate) → **429** se superati. L'IP è `REMOTE_ADDR` (`X-Forwarded-For` si considera solo con `BRIGATA_NUM_PROXIES`).
- Valori che il database rifiuta (es. caratteri NUL) e JSON annidato in modo patologico → **400**, mai 500.
- Liste: non paginate nell'MVP (volumi piccoli per struttura), filtri via query string.

## Autenticazione e account — `/api/auth/`

| Metodo | Percorso | Note |
|---|---|---|
| GET | `csrf/` | imposta cookie CSRF, 204 |
| GET | `config/` | pubblico: `{registration_email_confirmation: bool, trial_login: bool}`. La pagina di registrazione lo usa per sapere se chiedere la password; la pagina di accesso mostra il bottone «Entra con l'account di prova» solo se `trial_login` è vero |
| POST | `register/` | **Senza conferma via email** (predefinito se `EMAIL_HOST` non è impostato): `{email, password, full_name?}` → crea utente + login. 201 `{user}`; 400 se l'email esiste già (senza posta non si può confermare l'indirizzo; limitato da `register`: 30/ora per IP, `BRIGATA_REGISTER_THROTTLE`; rischio residuo documentato in `docs/sicurezza/README.md`). **Con conferma via email** (`BRIGATA_REGISTRATION_EMAIL_CONFIRMATION=1`, predefinito se `EMAIL_HOST` è impostato): `{email, full_name?}` (la password non serve né si legge) → **sempre 202** `{detail}`, identico per indirizzi nuovi ed esistenti, nessuna sessione. Indirizzo nuovo: email con il link `/completa-registrazione#token=…` (valido 24 h); indirizzo già registrato: email «hai già un account» con i link per accedere o reimpostare la password. Nessun account esiste finché non si conferma |
| POST | `register/confirm/` | solo con la conferma via email: `{token, password}` → crea utente + login, 201 `{user}`; 400 se il token è alterato, scaduto o già usato (l'account esiste), 400 `{password: [...]}` se la password è debole (il link resta valido). Il token è firmato (nessuno stato sul server) e non contiene la password |
| POST | `login/` | `{email, password}` → 200 `{user}`; 400 credenziali errate (messaggio generico) |
| POST | `trial-login/` | **accesso di prova**, spento di default: entra senza password nell'account indicato da `BRIGATA_TRIAL_LOGIN_EMAIL` → 200 `{user}`. 404 se la variabile è vuota o l'account non esiste, è disattivato, oppure è staff/superutente (questi non si aprono mai senza password). Richiede il token CSRF; ambito `auth`. Solo per istanze private (es. dentro una VPN): chiunque raggiunga l'istanza entra in quell'account |
| POST | `logout/` | 204 (con `Clear-Site-Data: "cache"`: svuota la cache del browser, es. foto, sui dispositivi condivisi) |
| GET | `me/` | 200 `{id, email, full_name, memberships: [{structure: {id, name, is_demo, kind: "albergo"|"personale"}, role}], personal_structure: {id, name}|null}`; 403 se non autenticato |
| POST | `me/ricettario-personale/` (anche `/api/me/ricettario-personale/`) | crea il **ricettario personale** dell'utente (idempotente). Struttura `kind="personale"`, l'utente ne è l'unico membro con ruolo `admin`; nome predefinito «Ricettario di <nome o email>». 201 la prima volta, 200 se esiste già; corpo come un elemento di `/api/structures/` (`{id, name, kind, role, ...}`). Vedi «Ricettario personale» più sotto |
| POST | `password-reset/` | `{email}` → sempre 204 (non rivela se l'email esiste); invia email con link `/reimposta-password#uid=..&token=..` (nel frammento: il token non finisce nei log; la pagina legge anche la vecchia forma con `?`) |
| POST | `password-reset/confirm/` | `{uid, token, new_password}` → 204 / 400 |
| POST | `password-change/` | `{old_password, new_password}` → 204 |

Throttling (`auth`) su login/register-confirm/reset; `register` su register.

## Strutture — `/api/structures/`

| Metodo | Percorso | Note |
|---|---|---|
| GET | `/api/structures/` | strutture di cui sono membro, ricettario personale compreso (`kind: "personale"`; `kind` è in sola lettura, non si imposta da qui) |
| POST | `/api/structures/` | `{name, timezone?, services?}` → crea struttura, utente = `admin`, crea le 11 categorie fornitore iniziali. 201 |
| POST | `/api/structures/demo/` | crea un **ambiente dimostrativo separato** (struttura `is_demo=true`, dati fittizi, con una colazione a buffet di esempio e le opzioni buffet accese) di cui l'utente è admin. 201 `{id,...}` |
| GET/PATCH | `/api/s/{sid}/settings/` | campi `Structure` (sotto). PATCH solo admin (e chef per i campi cucina) |
| GET/PATCH | `/api/s/{sid}/onboarding/` | `{path: "rapido"|"completo"|null, current_step: 1..6, completed_steps: [int], data: {...}, completed: bool}` — salvataggio progressivo, ✱ no: admin+chef |
| GET | `/api/s/{sid}/members/` | lista membri (email, ruolo) |
| POST | `/api/s/{sid}/members/` | admin: `{email, role}` aggiunge utente esistente. 400 se l'email non ha un account o la persona è già membro: serve sapere se la persona deve prima creare un account; solo per gli admin della struttura; `POST` con limite `members_add` (20/ora per utente, poi 429); i tentativi con email senza account sono registrati (senza l'indirizzo) |
| PATCH/DELETE | `/api/s/{sid}/members/{id}/` | admin; non si può rimuovere l'ultimo admin |
| GET | `/api/s/{sid}/events/` | ultimi eventi di modifica (audit) |
| GET | `/api/s/{sid}/export/` | admin: JSON completo dei dati della struttura (download) |

`Structure`: `id, name, timezone, language, services: ["colazione"|"pranzo"|"cena"], usual_covers: {servizio: int}, default_margin_percent, kind: "albergo"|"personale" (ro), default_planning_mode: "confermato"|"stima"|"misto"|"solo_buffet", buffet_min_display, buffet_learn_leftovers, buffet_trays, buffet_grams_per_head (boolean, default false: opzioni buffet, §1-bis), menu_title (max 80, predefinito «Menu del giorno»), menu_alternatives_title (max 80, predefinito «Alternative»), menu_footer (testo libero, max 1000, più righe: «Menu stampato»; campi di cucina), covers_known_when, guests_choose_in_advance, quantities_confirmed_when, is_demo, row_version`.

### Ricettario personale (`kind = "personale"`)

Struttura speciale dello chef (vedi `ricettario-personale.md`): contiene solo ricette e basi, ingredienti (senza
prodotti), menu ciclici. Il filtro è centrale (`StructureRolePermission` in `apps/core/tenancy.py`): una vista è
raggiungibile in un ricettario personale solo se dichiara `personal_allowed = True`; le nuove viste sono quindi
**chiuse per impostazione predefinita**.

- **Aperte**: `recipes/` (e foto, `ricettario/`, import Word/CSV, modello), `ingredients/` (+ `duplicates/`,
  `from-catalog/`), `supplier-categories/` (classificano gli ingredienti), `cycles/` (+ `dishes/`, `courses/`,
  `day-for/`), `settings/` (GET; PATCH solo `name`, `timezone`, `language`: i campi di cucina rispondono 400),
  `members/` (GET; vedi sotto), `events/`, `export/`, `copy-from/`.
- **404** (come una risorsa inesistente): `suppliers/`, `products/` (e import/modello), `services/` (e `dishes/`),
  `plan/` (e `pdf/`, `generate-orders/`), `orders/` (e `lines/`, `export.csv`), `stock-counts/`, `onboarding/`,
  e `cycles/{id}/apply/` (genera servizi).
- `POST members/` → **400** `{detail, code: "personal_structure"}`; il proprietario non si può rimuovere né declassare.
- Un ingrediente non può avere `preferred_product` (non esistono prodotti): 400.

## Copia fra strutture — `POST /api/s/{dest}/copy-from/`

Copia ricette, preparazioni di base e menu ciclici da un'altra struttura **di cui l'utente è admin o chef**,
verso `dest` (di cui l'utente è admin o chef). Serve a portare il ricettario personale in un albergo («Porta in un
albergo»/«Importa dal mio ricettario»), a salvare le ricette dell'albergo nel proprio ricettario e a copiare fra
alberghi. Regole di calcolo e conflitti: `ricettario-personale.md` §3.

Richiesta: `{source: int, recipes?: [int], cycles?: [int], conflicts?: {"<id ricetta sorgente>": "usa_esistente"|"nuova_versione"|"copia"}, dry_run?: bool}`.
`source` è obbligatorio; almeno una ricetta o un menu.

| Esito | Quando |
|---|---|
| 200 | `dry_run: true`: anteprima, **nessuna scrittura** (né file, né evento) |
| 201 | copia eseguita (una transazione); supporta `Idempotency-Key` (le anteprime non si memorizzano) |
| 400 | stessa struttura; id non presenti nella sorgente (anche di altre strutture); scelta di conflitto non valida; oltre 500 ricette (basi comprese) o 20 menu; ciclo o troppi livelli di basi nella destinazione dopo la copia (messaggio con il percorso) |
| 403 | ruolo `operatore` nella destinazione o nella sorgente |
| 404 | sorgente o destinazione di cui non si è membri (stessa risposta di una struttura inesistente) |

Risposta: `{dry_run, source, recipes: [{source_id, name, action: "copia"|"usa_esistente"|"nuova_versione",
conflict: bool, target_id|null, target_name, is_base, added_as_dependency}], cycles: [{source_id, name, target_id|null,
target_name}], ingredients: {matched: n, created: [{name, matched_by: null}], matched_list: [{name, target_name,
matched_by: "catalogo"|"nome"|"sinonimo"}]}, photos: n, warnings: [str], totals: {recipes_created, versions_added,
cycles}}`. In anteprima `target_id` è l'id esistente (o `null` per le copie); dopo la copia contiene gli id creati.
Audit nella destinazione: evento `copy_from` con soli conteggi; ogni ricetta creata/versionata ha un evento
«Copiata da «<sorgente>» il <data>» e la stessa frase nella `note` della versione creata.

## Catalogo struttura — `/api/s/{sid}/`

### `supplier-categories/` (CRUD)
`{id, name, sort}`

### `suppliers/` (CRUD)
`{id, name, categories: [id], contact_name, phone, whatsapp, email, notes, delivery_weekdays: [0..6] (0=lun), order_lead_days, order_cutoff_time: "HH:MM"|null, min_order_amount|null, min_order_notes, active, row_version}`.
`whatsapp` (testo, facoltativo): numero a cui mandare gli ordini se diverso da `phone` (spesso un fisso). Formato libero.
Eliminazione: se ha prodotti/ordini → 400 con messaggio; suggerire `active=false`.

### `ingredients/` (CRUD)
`{id, name, category: id|null, synonyms: [str], default_yield_percent, grams_per_piece|null, ml_per_piece|null, density_g_per_ml|null, preferred_product: id|null, catalog_code, notes, active, row_version, products: [Product] (sola lettura), has_supplier: bool (sola lettura)}`
- `GET ingredients/?q=panna` ricerca insensibile a maiuscole/accenti su nome e sinonimi.
- `GET ingredients/duplicates/?name=Pomodori` → `[{id, name, reason}]` possibili duplicati (nessuna fusione automatica).
- `POST ingredients/` risponde 201 con `possible_duplicates: [...]` informativo; nome normalizzato identico → 400.
- `preferred_product` deve appartenere all'ingrediente.

### `products/` (CRUD)
`{id, ingredient: id|null, supplier: id, name, code, purchase_unit_label, pack_size, pack_unit: "g"|"kg"|"ml"|"l"|"pz", usable_pack_size|null, order_multiple, price|null, price_basis: "unita"|"kg"|"l"|"pz", price_date|null, yield_percent|null, notes, active, row_version, display_name (ro), supplier_name (ro), ingredient_name (ro)}`.
Filtri: `?supplier=`, `?ingredient=`, `?q=`. Se è il primo prodotto attivo di un ingrediente senza preferito, diventa preferito.

### `products/import-csv/` (POST multipart `file`, `supplier` facoltativo)
Colonne: `fornitore;ingrediente;nome_commerciale;contenuto;unita;unita_acquisto;multiplo;codice;categoria;prezzo;base_prezzo;note`
(ordine libero; intestazioni confrontate senza maiuscole, accenti né spazi, quindi `unità acquisto` = `unita_acquisto`;
separatore `;` o `,`, UTF-8 con o senza BOM). Obbligatorie: `contenuto`, `unita` e almeno uno tra `ingrediente` e
`nome_commerciale`. Il fornitore di ogni riga è la colonna `fornitore` se compilata (confronto per nome normalizzato
tra i fornitori della struttura; se non esiste viene **creato**, massimo 50 nuovi per file), altrimenti `supplier`;
senza nessuno dei due la riga è un errore. Le righe con il solo `fornitore` compilato (righe vuote del modello) sono
ignorate. `?dry_run=1` restituisce l'anteprima senza salvare nulla. Risposta:
`{created: n, ingredients_created: n, suppliers_created: n, errors: [{row, message}], rows: [{row, supplier, supplier_new, ingredient, ingredient_new, status, ...}]}`.
Righe con errori non vengono importate.

### `products/modello/` (GET, `?tipo=csv|pdf`)
Modello da compilare. `csv` (predefinito): UTF-8 con BOM, separatore `;`, intestazioni dell'import e 8 righe vuote
per ogni fornitore attivo della struttura (allegato `brigata-modello-prodotti.csv`). `pdf`: foglio A4 orizzontale da
stampare, una sezione per fornitore (o tre sezioni vuote), con le sole colonne utili per iniziare e le obbligatorie
segnate; niente prezzi. Tipo sconosciuto → 400.

### Catalogo comune (sola lettura) — `GET /api/catalog/?q=pomod`
`[{code, name, category, synonyms, default_unit}]` (max 20, ordinati per pertinenza).
`POST /api/s/{sid}/ingredients/from-catalog/` `{code}` → crea ingrediente privato della struttura copiando nome/categoria/sinonimi.

## Ricette — `/api/s/{sid}/recipes/`

Lettura: tutti i membri della struttura. Scrittura (creare, modificare, nuove versioni, foto, importazioni): amministratore
e chef; l'operatore riceve 403. Chi non è membro della struttura riceve 404 (anche per foto ed esportazioni).
Le preparazioni di base (pasta frolla, fondo bruno…) sono ricette normali con `is_base: true`, richiamabili da altre ricette.

### Oggetti

`Recipe`:
```json
{"id": 12, "name": "Crostata alla confettura", "category": "dessert", "is_base": false, "portions_per_tray": null, "tray_label": "", "active": true,
 "row_version": 3, "photo_url": "/api/s/1/recipes/12/photo/?v=1767000000", "photo_updated_at": "2026-12-12T10:00:00Z",
 "used_in": [{"id": 20, "name": "Torta della nonna"}], "current_version": {"...": "RecipeVersion"}}
```
- `category`: `antipasto|primo|secondo|contorno|dessert|altro`.
- `portions_per_tray` (intero ≥ 1 o `null`) e `tray_label` (max 20, es. «GN 1/1»): teglia del buffet, usata dalla scheda «Produzione buffet».
- `menu_marks` (max 12, anche vuoto, lettura e scrittura): segni accanto al nome nel menu stampato (es. `*`, `V`). Li sceglie lo chef:
  l'app non li ricava dagli ingredienti. Passa anche nella copia fra strutture; non è nell'export/import CSV.
- `photo_url`: `null` senza foto; altrimenti un percorso **relativo** protetto dalla sessione (non esiste alcun URL pubblico
  `/media/`). Il parametro `v` cambia a ogni sostituzione e permette la cache del browser.
- `used_in`: ricette (attive) la cui **versione corrente** usa questa come preparazione di base; `[]` per le altre.

`RecipeVersion` (immutabile):
```json
{"id": 31, "number": 2, "reference_portions": "8.00", "quantities_approximate": false,
 "procedure": "<p>Stendere la <strong>frolla</strong>.</p><ol><li>Cuocere</li></ol>",
 "yield_quantity": "1000.0000", "yield_unit": "g",
 "yield_computed": {"quantity": "750", "unit": "g"}, "yield_is_computed": false,
 "note": "Copiata da «Ricettario di Anna» il 14/12/2026",
 "created_at": "2026-12-12T10:00:00Z", "lines": [RecipeLine]}
```
- `procedure`: HTML ripulito dal server (vedi sotto). `prep_notes` non è più restituito.
- `note`: **sola lettura**, provenienza scritta dal sistema (max 300 caratteri; `""` di norma). La scrive solo la copia fra
  strutture («Copiata da «<sorgente>» il <data>» sulla versione 1 della copia o sulla nuova versione di `nuova_versione`);
  le versioni create dall'utente e le importazioni la lasciano vuota e la richiesta non la accetta.
- `yield_quantity` / `yield_unit`: resa **dichiarata** di una dose (`g|kg|ml|l|pz`), sempre insieme o entrambi `null`.
- `yield_computed`: `{quantity, unit}` oppure `null`. Se la resa non è dichiarata è la somma delle righe quando tutte
  sono pesi (in g) o tutte volumi (in ml); `null` se ci sono pezzi, dosi o righe non quantificate. Se la resa è dichiarata
  coincide con essa. `yield_is_computed` è `true` solo quando `yield_quantity` è `null` e `yield_computed` è calcolata
  (l'interfaccia la mostra come «stimata»).

`RecipeLine`:
```json
{"id": 77, "ingredient": 5, "ingredient_name": "Burro", "sub_recipe": null, "sub_recipe_name": null,
 "quantity": "250.0000", "quantity_note": "", "unit": "g", "basis": "netto", "note": "", "sort": 0}
{"id": 78, "ingredient": null, "ingredient_name": null, "sub_recipe": 12, "sub_recipe_name": "Pasta frolla",
 "quantity": "400.0000", "quantity_note": "", "unit": "g", "basis": "netto", "note": "", "sort": 1}
{"id": 79, "ingredient": 9, "ingredient_name": "Sale", "sub_recipe": null, "sub_recipe_name": null,
 "quantity": null, "quantity_note": "un pizzico", "unit": "g", "basis": "netto", "note": "", "sort": 2}
```
- Una riga ha **o** `ingredient` **o** `sub_recipe` (mai entrambi, mai nessuno), vincolo anche nel database.
- `unit`: `g|kg|ml|l|pz`, più `dose` **solo** per le righe con `sub_recipe` (1 dose = la ricetta di base com'è scritta,
  con la sua resa). Per una base si può indicare anche una quantità in g/kg/ml/l: si divide per la resa della base.
- `quantity: null` = riga **non quantificata**: richiede `quantity_note` (≤ 60 caratteri, es. «q.b.», «un pizzico»).
  Non entra nei calcoli e il piano segnala `quantity_not_specified`.
- `sub_recipe` di un'altra struttura → 400 (come `ingredient`).

### Endpoint

- `GET recipes/` elenco. Filtri: `?is_base=true|false`, `?q=testo` (nome, senza maiuscole/accenti), `?active=`, `?category=`.
  Ogni elemento è una `Recipe` completa (compresa `current_version`).
- `POST recipes/` `{name, category, is_base?, reference_portions, quantities_approximate?, procedure?, yield_quantity?, yield_unit?, lines: [...]}`
  → 201, crea ricetta + versione 1. `prep_notes` è accettato solo in scrittura come alias **deprecato** di `procedure`
  (testo semplice: diventa paragrafi).
- `PATCH recipes/{id}/` campi `name, category, active, is_base` (non crea versioni). `PUT recipes/{id}/` → 405.
- `POST recipes/{id}/versions/` `{reference_portions, quantities_approximate, procedure, yield_quantity, yield_unit, lines, apply_to_future}`
  → versione N+1, diventa corrente. Se `apply_to_future`, i `ServiceDish` con data ≥ oggi passano alla nuova versione.
  Risposta `{recipe, updated_service_dishes: n}`. `GET recipes/{id}/versions/` elenco versioni.
- `DELETE recipes/{id}/` → 400 `{detail}` (testo italiano) se la ricetta è usata in cicli/servizi **o come base** da altre ricette (si disattiva invece).

### Cicli e profondità delle basi
Una ricetta non può contenere sé stessa, direttamente o attraverso altre basi, e la catena di basi ha al massimo
**5 livelli**. In caso contrario → 400 con il percorso, per esempio:
`{"lines": ["Una ricetta non può contenere sé stessa: Crostata → Pasta frolla → Crostata."]}` oppure
`{"lines": ["Troppi livelli di preparazioni di base (massimo 5): A → B → C → D → E → F."]}`.
Tutte le altre ricette della struttura sono considerate con la loro versione corrente.

### `procedure` (HTML limitato)
Solo i tag `p, br, strong, em, u, ul, ol, li, h3`, **senza attributi**; `b→strong`, `i→em`, `h1–h6→h3`, `div→p`;
script, stili, link e immagini vengono rimossi dal server (`nh3`). Massimo 50 000 caratteri (il resto è troncato).
Testo semplice senza tag → un paragrafo per riga vuota.

### Foto — `recipes/{id}/photo/`
- `PUT` multipart `file` (JPEG, PNG o WebP, ≤ 10 MB, limite di pixel configurabile): il server decodifica, ruota secondo
  EXIF, **rimuove tutti i metadati**, ridimensiona il lato lungo a 1600 px (mai ingrandisce) e salva JPEG q82, più una
  miniatura (lato lungo 320 px). Risposta: la `Recipe` aggiornata. Sostituire una foto cancella i vecchi file.
  Errori 400 `{file: [...]}`: nessun file, formato non supportato, > 10 MB, troppi pixel, file non valido.
- `GET` → `image/jpeg` (`Cache-Control: private, max-age=86400`); `?size=thumb` → miniatura (~320 px, creata al caricamento,
  oppure al volo e conservata). `?size=` diverso da `thumb` → 400. Senza foto → 404.
- `DELETE` → 204 (rimuove entrambi i file). Eliminare la ricetta rimuove i file.
- Permessi: lettura a tutti i membri, `PUT`/`DELETE` a admin e chef. Le foto non sono mai pubbliche.

### Esportazione — `GET recipes/ricettario/`
`?formato=pdf|docx` (predefinito `pdf`) `[&ids=1,2,3][&categoria=dessert][&basi=1]` → allegato
`ricettario-<struttura>.pdf|.docx` (`Cache-Control: no-store`). Senza filtri: tutte le ricette attive in ordine alfabetico.
`basi=1` solo le preparazioni di base; gli `ids` di altre strutture sono ignorati. Parametri non validi → 400.
Contenuto: copertina, indice, **una ricetta per pagina** con categoria, porzioni (con «indicative» se `quantities_approximate`), resa della dose, foto,
righe (le basi con «vedi pag. N» nel PDF e «vedi «Nome»» con collegamento nel DOCX), procedimento formattato e «Usata in: …».
Il PDF è deterministico (`invariant=1`), in bianco e nero. Il DOCX usa Titolo 1 per ogni ricetta, con un segnalibro
`brigata_r<ID>` che permette la **reimportazione senza ambiguità**.

### Importazione da Word — `POST recipes/import-docx/`
Multipart `file` (.docx, ≤ 80 MB), `overrides` (JSON, facoltativo), `?dry_run=1` (o campo `dry_run`).
Due modalità riconosciute automaticamente (`mode` nella risposta: `brigata|libero|misto`):
- **Brigata**: documento esportato da Brigata (segnalibri `brigata_r<ID>`): aggiorna le ricette per id con una **nuova
  versione** e mostra le differenze; ciò che non è cambiato resta `unchanged`. Un id che non appartiene alla struttura
  è un errore della ricetta (mai sovrascrive altre strutture).
- **Libero**: ricettario scritto a mano. Regole deterministiche (nessuna IA): titoli anche in caselle di testo/WordArt,
  righe «Gr 250 di farina», «N° 3 uova», «Kg 1», «Lt 0,5», «½ bustina (8 gr circa)», «q.b.»/«un pizzico» (non
  quantificate), gruppi «Per la crema:» (proposti come **preparazioni di base** nuove o collegate a una base esistente con
  lo stesso nome), procedimento con formattazione, prima immagine = foto. Porzioni dal testo («Per 4 persone»); se
  assenti **stima** `max(1, round(grammi totali / 100))`, segnalata (`portions_source: "estimated"`,
  `quantities_approximate: true`, «stimate dal peso»). Le righe non riconosciute vanno in «Da sistemare» nel procedimento.
- Ingredienti: abbinati prima alla struttura (nome, sinonimi, radice), poi al catalogo comune, altrimenti nuovi.
- Limiti: 300 MB decompressi, 2000 parti, percorsi assoluti/`..` rifiutati, XML senza entità esterne (`defusedxml`),
  ≤ 400 ricette per file. File non valido → 400 `{file: [...]}`.

`overrides`: `{"<key>": {"title"?: str, "portions"?: n, "is_base"?: bool, "skip"?: bool}}` con le `key` dell'anteprima.
Saltare una base proposta riporta le sue righe nella ricetta madre.

Risposta (anteprima e conferma hanno la stessa forma; con `dry_run` non si scrive nulla):
```json
{"dry_run": true, "mode": "libero", "created": 3, "updated": 0, "unchanged": 0, "bases_created": 1,
 "ingredients_created": 8, "skipped_sections": 0, "errors": [{"recipe": "…", "message": "…"}],
 "recipes": [{"key": "r1", "title": "Torta di prova", "action": "create|update|unchanged|skip|error",
   "recipe_id": null, "is_base": false, "proposed_for": null, "portions": "8", "portions_source": "text|estimated|base|document|csv|default",
   "portions_note": "", "quantities_approximate": false, "photo": true,
   "lines": [{"text": "Gr 250 di farina", "status": "ok|new_ingredient|catalog|not_quantified|sub_recipe|unparsed",
              "ingredient": "Farina", "match": "ok|catalog|new_ingredient", "quantity": "250", "unit": "g",
              "quantity_note": "", "note": "", "sub_recipe": null, "message": ""}],
   "procedure_preview": "…", "warnings": [],
   "diff": null | {"lines_added": ["…"], "lines_removed": ["…"],
                   "lines_changed": [{"ingredient": "Farina", "before": "250 g Farina", "after": "300 g Farina"}],
                   "procedure_changed": true, "portions": {"from": "8", "to": "10"} | null, "yield_changed": false}}]}
```
`created` conta anche le basi create (`bases_created` è il sottoinsieme). Con la conferma ogni ricetta è salvata in una
transazione propria; le ricette con errori non bloccano le altre. La foto è impostata solo se la ricetta non ne ha già una.
La conferma registra un evento di audit.

### Importazione da CSV — `POST recipes/import-csv/`
Multipart `file` (≤ 2 MB; UTF-8 o Windows-1252; separatore `;`, `,` o tab), `overrides`, `?dry_run=1`. Colonne:
`ricetta;categoria;porzioni;base;resa;unita_resa;riga;quantita;unita;netto_lordo;nota;procedimento;porzioni_teglia;etichetta_teglia` (obbligatorie `ricetta`, `riga`).
Una riga per ingrediente; la prima riga di ogni ricetta porta categoria, porzioni, base, resa, procedimento e, facoltative,
`porzioni_teglia` (intero 1–10000) ed `etichetta_teglia` (≤ 20 caratteri), che impostano `portions_per_tray` / `tray_label` della ricetta
(valori non validi → errore sulla ricetta; colonne vuote su una ricetta esistente non la modificano; l'anteprima ha `portions_per_tray`,
`tray_label` e, in `diff`, `tray_changed` e `order_changed`). Una `riga`
che coincide con una ricetta del file (o già esistente) è una preparazione di base. Stessa risposta di `import-docx/` (senza `mode`).
Gli errori di riga sono nell'elenco `errors`; le ricette valide vengono comunque importate.

### Modello — `GET recipes/modello/?tipo=csv|pdf`
`csv` (predefinito): UTF-8 con BOM, `;`, intestazioni dell'import e un esempio fittizio (pasta frolla come base e crostata
che ne usa 400 g). `pdf`: scheda A4 da stampare con istruzioni ed esempio. Tipo sconosciuto → 400.

### Piano: ricette con basi
`GET plan/` espande le basi (fino a 5 livelli) nelle quantità degli ingredienti. Ogni `sources[]` mantiene i campi storici
(`recipe_name` è il piatto) e aggiunge `recipe_id`, `via: [{recipe_id, recipe_name, quantity, unit, factor}]` (vuoto per
le righe dirette), `path` (`"Crostata → Pasta frolla → Burro"` o `null`) e `base_line_quantity`. Nuovi avvisi nel piano
(`warnings: [{code, message}]`): `subrecipe_yield_missing`, `quantity_not_specified`, `subrecipe_invalid`
(vedi `docs/calcolo-fabbisogni.md`).

## Menu ciclici — `/api/s/{sid}/cycles/`

`MenuCycle`: `{id, name, kind: "giornaliero"|"settimanale"|"8"|"15"|"personalizzato", length_days, start_date, notes, active, row_version, dishes: [CycleDish], courses: [CycleCourse]}`
`CycleDish`: `{id, day_index, service_type, course, recipe, recipe_name, serving: "alternativa"|"tutti"|"buffet", share_percent|null, min_portions|null, station, sort}`
`CycleCourse`: `{id, day_index, service_type, course, participation_percent, grams_per_head|null}` (`PUT cycles/{id}/courses/` come per i servizi: `grams_per_head` cambia solo se presente)

- CRUD su `cycles/`; nested: `cycles/{id}/dishes/` (CRUD), `cycles/{id}/courses/` (PUT upsert lista).
- `POST cycles/{id}/dishes/bulk/` ✱ `{dishes: [{day_index, service_type, course, recipe, serving?, share_percent?, min_portions?, station?, sort?}], replace?: [{day_index, service_type}]}`:
  inserimento in blocco, **tutto in una transazione** (max 2000 piatti). `replace` cancella prima i piatti esistenti di
  quei giorni/servizi (rende il «riprova» idempotente). Stesse regole del CRUD singolo (ricetta della stessa struttura,
  `day_index` ≤ `length_days`, scrittura per admin/chef: 403 all'operatore, 404 ai non membri). Risposta `201`
  `{created, deleted}`; riga non valida: `400 {detail, index (da 0), errors: {campo: [messaggi]}}` e nulla viene salvato.
  Oltre il limite: `400 {dishes: ["Troppi piatti in una sola richiesta (massimo 2000): inviali in più richieste, a giorni e
  servizi interi."]}`. Il frontend divide da sé in blocchi di **giorni/servizi interi** (max 1500 piatti), ognuno con il
  proprio `replace`, così un «riprova» non duplica e un ciclo di 90 giorni × 3 servizi si salva comunque.
- **Creazione a due tempi (percorso «Nuovo ciclo guidato»)**: `POST cycles/` con `active: false` (il ciclo non compare tra
  quelli da scegliere nel percorso del servizio), poi i giorni con `dishes/bulk/` a ogni cambio di giorno, infine
  `PATCH cycles/{id}/` `{active: true, row_version}` con «Fine» (409 se nel frattempo è cambiato: il client rilegge e
  riprova una volta). Un ciclo non attivo e non finito resta nell'elenco con l'indicazione «da finire» e si riapre da
  `/s/{sid}/cicli/nuovo?ciclo={id}&passo=3`. Nessuna modifica all'API: `active` e `row_version` esistevano già.
- Le **ricette nuove** scritte nei giorni («piatto nuovo») si creano solo alla fine con `POST recipes/` con il solo nome e
  la portata (`lines: []`, `reference_portions: "1"`): il server le accetta senza ingredienti. Prima si rilegge il
  ricettario e si cerca un nome uguale (senza badare a maiuscole e accenti) per non creare doppioni. Finché non hanno
  ingredienti la lista della spesa non le conta (il client lo dice nel passo «Controllo»).
- `GET cycles/{id}/day-for/?date=2027-01-01` → `{day_index}`.
- `POST cycles/{id}/apply/` `{date_from, date_to, service_types?: [...], overwrite: "skip"|"replace_unmodified"}`:
  crea `Service` + `ServiceDish` (versione corrente della ricetta) + `ServiceCourse` per ogni data.
  `skip`: non tocca servizi già esistenti; `replace_unmodified`: rigenera solo quelli con `is_exception=false`
  e senza ordini confermati collegati. Un servizio già esistente **senza nessun piatto** (creato a mano, «Parto da
  zero») si riempie in ogni caso, con qualunque `overwrite`: coperti, note, modalità e margine restano quelli del
  servizio, il servizio passa al ciclo (`cycle`, `cycle_day`, `is_exception=false`) e conta in `replaced`; le portate
  si sostituiscono solo se il ciclo ne ha per quel giorno. Un servizio con almeno un piatto resta protetto come
  prima. Risposta `{created, replaced, skipped: [{date, service_type, reason}]}`.
  Modificare il ciclo dopo non altera i servizi già creati.

## Servizi su date — `/api/s/{sid}/services/`

`Service`: `{id, date, service_type, covers|null, covers_confirmed, planning_mode: "confermato"|"stima"|"misto"|"solo_buffet", margin_percent|null, effective_margin_percent (ro), cycle|null, cycle_day|null, is_exception, notes, row_version, courses: [{course, participation_percent, grams_per_head|null}], dishes: [ServiceDish]}`
`ServiceDish`: `{id, course, recipe, recipe_name, recipe_version, recipe_version_number, latest_version_number (ro), serving: "alternativa"|"tutti"|"buffet", share_percent|null, confirmed_portions|null, min_portions|null, station, leftover_portions|null, notes, sort}`

- `GET services/?date_from=&date_to=` (obbligatori, max 62 giorni).
- `POST services/` `{date, service_type, ...}`; `PATCH services/{id}/` ✱ per `covers`, `covers_confirmed`, `confirmed_portions` tramite dishes, `planning_mode`, `margin_percent`.
- Una modifica alla **composizione del menu** di un servizio generato da ciclo (piatti aggiunti/rimossi/modificati,
  portate, data o tipo di servizio) imposta `is_exception=true`; il ciclo non cambia. I **dati operativi**
  (`covers`, `covers_confirmed`, `planning_mode`, `margin_percent`, `notes`) non rendono il servizio un'eccezione:
  `replace_unmodified` li conserva e rigenera solo piatti e portate.
- `POST services/{id}/dishes/` `{course, recipe, serving, share_percent?, confirmed_portions?}` (usa versione corrente).
  `serving` ∈ `alternativa|tutti|buffet`; `share_percent` 0–100 (per `buffet` è la **quota ospiti**, vuoto = ripartizione
  uguale con avviso `buffet_share_default`). Con `planning_mode = "solo_buffet"` `serving` e `confirmed_portions` non
  hanno effetto sul calcolo (ogni piatto è a buffet) e `share_percent` è la quota. Nessuna validazione incrociata:
  cambiare modalità non modifica i piatti.
- `PATCH/DELETE services/{id}/dishes/{dish_id}/` ✱ per `confirmed_portions`/`share_percent`, `leftover_portions` (anche l'operatore).
  **Cambiare piatto** è una sola chiamata: `PATCH … {recipe: <id>}` sostituisce la ricetta con una ricetta *attiva* della
  stessa struttura, con la sua versione corrente (o `recipe_version` di quella ricetta); posizione (`sort`), portata,
  `share_percent`, `serving`, `min_portions`, `station`, `notes` e porzioni confermate restano (riguardano quanti lo
  prendono, non quale piatto è). Ricetta disattivata, senza versione o di un'altra struttura → 400; l'operatore → 403.
  `leftover_portions` (porzioni avanzate, ≥ 0) si accetta solo con l'opzione `buffet_learn_leftovers` attiva, su servizi con
  data ≤ oggi (fuso della struttura) e su piatti a buffet (o servizio `solo_buffet`); altrimenti 400. `min_portions`,
  `station` e `grams_per_head` si salvano sempre ma contano nel calcolo solo se l'opzione della struttura è attiva.
- `PUT services/{id}/courses/` `[{course, participation_percent, grams_per_head?}]` (`grams_per_head` cambia solo se presente; `null` lo azzera).
- `POST services/{id}/duplicate/` `{to_date, service_type?}` → copia piatti/portate/modalità (non i confermati). 400 se nella
  destinazione esiste già un servizio **con almeno un piatto**. Se esiste ma **non ha nessun piatto** lo si riempie
  (risposta `200` invece di `201`) conservando i suoi coperti, note, modalità e margine.
- `POST services/duplicate-day/` `{from_date, to_date}` → duplica tutti i servizi del giorno (stessa regola: 400 solo
  se un servizio di destinazione ha già dei piatti; quelli vuoti si riempiono).
- `GET services/{id}/portions/` → risultato del motore porzioni per il servizio (vedi sotto).

## Disponibilità — `/api/s/{sid}/stock-counts/` ✱

`{id, ingredient, ingredient_name, quantity, unit, counted_at, note}`; `GET ?ingredient=` ; `GET stock-counts/latest/` → ultimo conteggio per ingrediente.
Assenza di conteggio = disponibilità **sconosciuta** (≠ zero).

`GET stock-counts/overview/` → **sola lettura**, una richiesta per la pagina «Magazzino» (tutti i ruoli della struttura; i non
membri ricevono 404). Un elemento per ingrediente **attivo**, ordinati per nome:
`{ingredient, ingredient_name, category: id|null, category_name: "", count: {id, quantity, unit, counted_at}|null,
incoming: [{order_id, supplier_name, delivery_date, unit, quantity}]}`. `count: null` = scorta **sconosciuta**.
`incoming` = quota non ancora ricevuta delle righe di ordini `confermato`/`inviato`/`ricevuto_parziale` (le bozze non
sono arrivi), in unità della confezione (`usable_pack_size` se c'è, altrimenti `pack_size`); un elemento per ordine e
unità; le righe senza ingrediente o senza peso di confezione non compaiono. Stessa regola degli arrivi del motore.

## Fabbisogni (motore) — `/api/s/{sid}/plan/`

`GET plan/?date_from=&date_to=&supplier=` → `PlanResult` (sola lettura, ricalcolato a ogni richiesta, deterministico).
Vedi `docs/calcolo-fabbisogni.md` per le regole. Forma (estratto):

```json
{
  "date_from": "...", "date_to": "...", "generated_at": "...",
  "services": [ {"service_id": 1, "date": "...", "service_type": "cena", "dishes": [
      {"dish_id": 5, "recipe_name": "...", "course": "secondo", "serving": "alternativa",
       "confirmed_portions": 20, "estimated_portions": 42, "base_portions": 62,
       "planned_portions": 69, "margin_percent": "10", "status": "misto"|"confermato"|"stimato"|"mancante",
       "explanation": "Buffet: 80 partecipanti × 50% = 40 porzioni, + margine 5% = 42",  // solo piatti a buffet, altrimenti ""
       "suggested_share_percent": "30"|null, "suggestion_basis": [{"date": "...", "planned": 50, "leftover": "10", "participants": 100}],
       // quota proposta dagli avanzi (§1-bis c): solo piatti a buffet con l'opzione attiva; mai applicata da sola
       "warnings": ["..."]}], "warnings": ["..."] } ],
  // margin_percent del piatto = margine effettivo del servizio (Service.margin_percent o default della struttura):
  // il margine si imposta per servizio, non per singolo piatto.
  "items": [ {
      "ingredient_id": 3, "ingredient_name": "Panna", "unit": "l",
      "product": {"id": 7, "display_name": "...", "supplier_id": 2, "supplier_name": "..."} | null,
      "net_before_margin": "2.000", "net": "2.200", "gross": "2.200", "yield_percent": "100",
      "stock": {"known": true, "quantity": "0.300", "counted_at": "..."},
      "arrivals": [{"order_id": 9, "delivery_date": "...", "quantity": "1.000"}],
      "slots": [ {"delivery_date": "...", "send_date": "...", "deadline_passed": false,
                  "services": [...], "need": "2.200", "covered_by_stock_and_arrivals": "0.300",
                  "to_buy": "1.900", "packs": "2", "order_quantity": "2.000", "excess": "0.100",
                  "estimated_cost": "3.20"|null } ],
      "to_buy": "1.900", "packs": "2", "excess": "0.100", "estimated_cost": "3.20"|null,
      "orderable": true, "sources": [ {"service_id": 1, "date": "...", "service_type": "cena",
          "dish_id": 5, "recipe_name": "...", "recipe_version": 2, "quantity_per_portion": "50", "line_unit": "ml",
          "base_portions": 40, "planned_portions": 44, "net_before_margin": "2.000", "net": "2.200",
          "basis": "netto", "yield_percent": "100", "gross": "2.200",
          "portions_note": "Buffet: 80 partecipanti × 50% = 40 porzioni, + margine 5% = 42"|""} ],
      "warnings": [{"code": "stock_unknown", "message": "..."}] } ],
  "suppliers": [ {"supplier_id": 2, "supplier_name": "...", "deliveries": [
      {"delivery_date": "...", "send_date": "...", "deadline_passed": false, "lines": n,
       "estimated_cost": "..."|null, "cost_complete": false}] } ],
  "totals": {"estimated_cost": "123.40", "cost_complete": false, "items": 12, "not_orderable": 1},
  "warnings": [...]
}
```

Note: ogni item ha anche `order_quantity` (quantità ordinata = confezioni × contenuto utilizzabile),
`supplies` (ricezioni e arrivi usati, con `kind`), e `sources[].source_unit` / `gross_in_plan_unit`.
Gli slot hanno `start_balance`, `supplies`, `other_need` (servizi fuori periodo serviti dalla stessa consegna).
Valori `null` = non calcolabile (mai 0 per costi mancanti). Per item non ordinabili `to_buy/packs/...` sono `null`.

- `GET plan/buffet-sheet/?date=AAAA-MM-GG[&service_type=]` → scheda «Produzione buffet» del giorno (serve l'opzione
  `buffet_trays`, altrimenti 400): `{date, structure, services: [{service_id, service_type, covers, stations:
  [{station, dishes: [{dish_id, recipe_name, course, portions, portions_per_tray|null, tray_label, trays|null,
  weight_g|null, explanation}]}], total_weight_g|null, weight_complete, warnings}]}`. `station` = banco del piatto o,
  se vuoto, la portata. `GET plan/buffet-sheet/pdf/?date=…` → la stessa scheda in PDF (*inline*).
- `GET plan/menu-del-giorno/?dal=AAAA-MM-GG&al=AAAA-MM-GG[&servizi=pranzo,cena]` → menu da stampare per gli ospiti:
  `{title, alternatives_title, buffet_title, footer, date_from, date_to, unsupported_chars: [str], days: [{date, date_long,
  layout: {split: "day"|"service", font_pt}, services: [{service_type, label, buffet: [{name, marks}], courses: [{course,
  label, dishes: [{name, marks}]}], alternatives: [{name, marks}]}]}]}`.
  Giorni con almeno un piatto; servizi in ordine cronologico; `courses` in ordine antipasto, primo, secondo, contorno, dessert
  (i piatti `serving=buffet` stanno solo in `buffet`, ordinati per portata nello stesso ordine e poi per `sort`; i non
  buffet di portata `altro` in `alternatives`). Nessun prezzo, quantità, ospite o indicazione su allergeni/diete.
  Massimo 31 giorni (altrimenti 400); non membri 404.
  **Impaginazione, una sola regola per il PDF e per l'anteprima/stampa del browser** (`layout` di ogni giorno, calcolato
  dal server con le stesse misure del PDF): tutto il giorno su **una** pagina A4 (`split: "day"`) se entra con corpo
  non inferiore a 11 pt, scendendo da 14 pt a mezzo punto per volta; altrimenti **una pagina per servizio**
  (`split: "service"`, stesso corpo per i servizi del giorno). Titolo, data e testo in fondo (`footer`, a capo entro la
  pagina, corpo da 10 a 7 pt) si ripetono su ogni pagina; un servizio che non entra nemmeno a 11 pt continua sulla
  pagina dopo senza lasciare un piatto da solo. Margini 15 mm.
  `unsupported_chars`: caratteri dei testi che il PDF non può stampare come scritti (emoji, lettere fuori dal font
  incluso: ż, ő). Il PDF usa Times; per un paragrafo con caratteri oltre Latin-1 passa a Bitstream Vera (incluso in
  ReportLab); ★ ✓ e simili restano stampabili; il resto si avvicina alla lettera di base o si omette. La pagina di
  stampa avvisa. Il browser li stampa comunque.
  Con `&formato=pdf` → PDF A4 (*inline*, ambito di throttling `heavy`).
- `POST plan/generate-orders/` `{date_from, date_to, supplier?}` + `Idempotency-Key` →
  crea/aggiorna **bozze** per (fornitore, data consegna). Non tocca mai ordini non in bozza.
  Nelle bozze esistenti: righe calcolate aggiornate, righe con `manual_override` mantengono la quantità
  (aggiornando `calculated_packs`), righe manuali mantenute. Risposta `{orders: [Order], created, updated, removed,
  leftovers}`. `removed` = quantità scritte a mano tolte perché lo chef ha scelto un altro prodotto o escluso
  l'ingrediente; `leftovers` = quantità scritte a mano rimaste in una bozza senza più un fabbisogno. Ogni voce:
  `{order, supplier, supplier_name, delivery_date, ingredient, description, packs, purchase_unit_label}`.
  Regole complete: `calcolo-fabbisogni.md` §9.
  Facoltativi (wizard «Prepara gli ordini», `calcolo-fabbisogni.md` §4-bis):
  `choices: [{ingredient, product}]` = prodotto scelto «per questo giro» al posto del preferito;
  `exclude: [ingredient]` = ingredienti da non ordinare in questo giro; `remember_choices: bool` (predefinito `false`) =
  il prodotto scelto diventa il preferito dell'ingrediente (registrato negli eventi). Prodotto inesistente, di un altro
  ingrediente o di un'altra struttura, inattivo o con fornitore inattivo, due scelte per lo stesso ingrediente o un
  ingrediente sia scelto sia escluso → **400**, mai una sostituzione silenziosa. Una scelta diversa dal prodotto predefinito vale anche per i giri successivi
  sugli stessi giorni, finché non se ne fa un'altra. `remember_choices` registra solo le scelte che cambiano il predefinito.
- `POST plan/preview/` (stesso corpo di `generate-orders/`, ruoli di scrittura, throttle `heavy`) → come `GET plan/`
  calcolato con scelte ed esclusioni; **non scrive nulla**. Mostra solo il periodo richiesto: le bozze già fatte non entrano.
- `GET plan/shopping-list/?date_from&date_to[&exclude=1,2]` → lista della spesa **senza fornitori** (throttle `heavy`;
  non membri 404; l'operatore può leggerla):
  `{date_from, date_to, generated_at, coverage: {services, without_covers, without_dishes,
  recipes_without_ingredients: [{recipe_id, recipe_name}]}, covered_count, warnings,
  items: [...], not_orderable: [...]}`. `items` è ordinato per `category` e nome; ogni voce:
  `{ingredient_id, ingredient_name, category, unit (kg|l|pz), to_buy, gross, stock: {known, quantity, counted_at},
  arrivals, dishes: [{recipe_name, dates}], candidates: [...]}`. `to_buy` = fabbisogno lordo − scorta nota − arrivi,
  indipendente dalla confezione (voci a 0 non compaiono: `covered_count`). `candidates` ha un elemento per prodotto attivo
  con fornitore attivo (il preferito per primo): `{product_id, supplier_id, supplier_name, display_name, pack_size,
  pack_unit, usable_pack_size, purchase_unit_label, price, price_basis, price_date, preferred, unit_compatible, packs,
  order_quantity, quantity_unit, excess, yield_percent (la confezione e il costo usano la resa del candidato), estimated_cost (null = non calcolabile, mai 0), next_delivery?: {date,
  send_date}, warnings: [{code: price_old|price_missing|incompatible_units, message}]}`. `price_old` = prezzo di più di
  60 giorni. `comparable_price` + `comparable_unit` (kg|l|pz, l'unità della voce; entrambi `null` se non calcolabili) =
  prezzo per unità **utilizzabile**, per confrontare confezioni e basi di prezzo diverse; è solo un dato in più. `next_delivery` c'è solo se il fornitore ha giorni di consegna (prima consegna con data d'invio non scaduta,
  stessa regola del motore). Nessuna scelta automatica del più conveniente. `not_orderable`: `{ingredient_id,
  ingredient_name, category, unit|null, to_buy|null, code: no_product|incompatible_units, reason}`.
- `GET plan/shopping-list/text/?…` → `{text}`: «Cosa comprare dal … al …», una riga per voce («- Burro: 500 g»),
  raggruppata per categoria, senza fornitori né prezzi (da incollare in un messaggio per chiedere offerte).
  `GET plan/shopping-list/pdf/?…` → la stessa lista in PDF (*inline*, `cosa-comprare-AAAAMMGG-AAAAMMGG.pdf`).

- `GET plan/pdf/?date_from&date_to[&supplier]` → `application/pdf` *inline*
  (`da-ordinare-AAAAMMGG-AAAAMMGG.pdf`, `Cache-Control: no-store`): **riepilogo interno «Da ordinare»** del periodo,
  una tabella per fornitore (ingrediente, prodotto, da acquistare, confezioni, consegna), più gli ingredienti da
  sistemare (senza prodotto o con unità incompatibili). Senza prezzi. Non crea ordini e non è il PDF da inviare ai
  fornitori (quello è `orders/{id}/pdf/`). Stesse validazioni di `GET plan/` (400 su periodo o fornitore non validi).

## Ordini — `/api/s/{sid}/orders/`

`Order`: `{id, supplier, supplier_name, status, send_date, delivery_date, notes, generated, covers_from, covers_to, confirmed_at, sent_at, sent_note, row_version, lines: [OrderLine], estimated_total|null, total_complete: bool, deadline_passed: bool, warnings: [...]}`
`OrderLine`: `{id, product|null, ingredient|null, description, packs, calculated_packs|null, manual_override, is_manual_line, purchase_unit_label, pack_size, pack_unit, unit_price|null, price_basis, line_total|null, notes, calc_detail, received_packs (ro)}`

- `GET orders/?status=&supplier=&date_from=&date_to=&ids=1,2` (`ids`: al massimo 300; quelli che non esistono più o di
  un'altra struttura semplicemente mancano dalla risposta)
- `POST orders/` (+ `Idempotency-Key`) bozza manuale `{supplier, delivery_date, send_date?, notes}`.
- `PATCH orders/{id}/` solo in bozza (`send_date, delivery_date, notes`), altrimenti 400.
- `POST orders/{id}/lines/` (bozza) `{product?, description?, packs, notes}` → `is_manual_line=true`
  (anche articoli senza ricetta, es. materiali di consumo).
- `PATCH orders/{id}/lines/{line_id}/` (bozza) `{packs, notes}` → se `packs ≠ calculated_packs` → `manual_override=true`.
- `DELETE orders/{id}/lines/{line_id}/` (bozza).
- `POST orders/{id}/transition/` `{to: "confermato"|"inviato"|"bozza"|"annullato", sent_note?, row_version}`.
  Transizioni ammesse in `ALLOWED_TRANSITIONS`. Alla conferma salva `snapshot` (righe + dettagli di calcolo).
  Torna in bozza solo da `confermato`. Da `inviato` si torna a `confermato` («Non l'ho inviato») finché non c'è
  nessun arrivo registrato: snapshot e `confirmed_at` restano, `sent_at` e `sent_note` si svuotano.
- `POST orders/transition/` `{to: "confermato"|"inviato"|"bozza", orders: [{id, row_version}], sent_note?,
  drop_zero_lines?: bool}` → `{orders: [Order], skipped: [id]}`: la stessa transizione su tutte le consegne di **un**
  fornitore, tutte o nessuna (un `row_version` superato → 409, un passaggio non ammesso → 400). Max 50, fornitori diversi
  → 400, id inesistente o di un'altra struttura → 404. Con `drop_zero_lines` (solo verso `confermato`) le righe a 0
  si tolgono prima della conferma; un ordine tutto a zero resta in bozza e torna in `skipped`.
- `GET orders/message/?ids=1,2` → `{text, supplier}`: messaggio per il fornitore (WhatsApp, email) con una sezione per
  consegna. Come il PDF: **mai prezzi**, con i codici articolo, senza le righe a 0. Fornitori diversi → 400.
- `POST orders/{id}/receipts/` (+ `Idempotency-Key`) ✱ `{received_at, note, lines: [{order_line, packs_received}]}` →
  stato `ricevuto_parziale` o `ricevuto` (tutto ricevuto). Solo da `inviato`/`ricevuto_parziale`.
- `GET orders/{id}/context/` (sola lettura, tutti i ruoli, 404 ai non membri) → `{lines: [{order_line, stock, last_order, last_4_weeks, incoming}]}`,
  una voce per riga, con numero fisso di query. Aiuto alla lettura per correggere le bozze: non cambia le quantità.
  - `stock`: `{quantity, unit, counted_at}` ultimo conteggio dell'ingrediente, oppure `null` = sconosciuta (non è 0).
  - `last_order`: `{order, status, delivery_date, packs}` ultimo ordine non in bozza e non annullato (confermato, inviato,
    ricevuto parziale, ricevuto) con lo stesso prodotto, con consegna non oltre quella dell'ordine corrente; l'ordine corrente è escluso; `packs` somma le righe dello stesso prodotto in quell'ordine; `null` se assente.
  - `last_4_weeks`: `{packs, orders}` confezioni e numero di ordini (non in bozza, non annullati, escluso il corrente) con consegna da 28 giorni prima
    (compreso) fino al giorno prima della consegna corrente.
  - `incoming`: `{packs, orders}` quota non ancora ricevuta delle righe di altri ordini confermati/inviati/ricevuti parzialmente (stessa regola di `stock-counts/overview/`).
  - Righe senza prodotto (solo ingrediente): `stock` e `incoming` per ingrediente (solo righe altrui senza prodotto); `last_order` e `last_4_weeks` sono `null`.
  - Quantità in confezioni, stringhe con 3 decimali (`stock.quantity` con 4).
- `GET orders/{id}/diff/` → differenze tra righe dell'ordine e fabbisogno attuale (ricalcolato escludendo
  l'ordine stesso dagli arrivi) per stesso fornitore, consegna e periodo coperto:
  `{available: bool, reason?: str, computed_at, has_differences, lines: [{description, ordered_packs,
  current_need_packs, difference, purchase_unit_label, status: "uguale"|"in_aumento"|"in_diminuzione"}]}`.
  Ordini manuali senza `covers_from/covers_to` → `available: false`.
- `GET orders/{id}/export.csv` — CSV (`;`, UTF-8 con BOM).
- `GET orders/{id}/text/` → `{text}` testo copiabile per email/WhatsApp (con i prezzi solo se noti per tutte le righe;
  per il fornitore c'è `orders/message/`).
- `GET orders/{id}/print/` → HTML stampabile (stampa/salva come PDF dal browser).
- `GET orders/{id}/pdf/` → `application/pdf` da inviare al fornitore: intestazione con fornitore e contatti,
  struttura e data di consegna, tabella prodotto · codice · quantità (`3 × cassa`, `da 5 kg · totale 15 kg`) · note.
  **Senza prezzi.** Le bozze riportano "BOZZA — quantità non ancora confermate". Nessun invio automatico:
  il file si condivide a mano (email, WhatsApp, stampa).
- `GET orders/pdf/?ids=1,2` oppure `?date_from=&date_to=&supplier=&status=` → un PDF con **una pagina per
  ordine** (per data di consegna, poi fornitore). Annullati esclusi salvo `status` esplicito. Max 50 ordini
  (400 oltre); 404 se nessun ordine corrisponde; `ids` non numerici → 400.

## Salute — `GET /healthz` → `{"status": "ok", "db": "ok"}` (200) o 503.

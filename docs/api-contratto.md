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
- Limiti di frequenza: endpoint di autenticazione (20/min) e `members/` (30/min) → **429** se superati.
- Liste: non paginate nell'MVP (volumi piccoli per struttura), filtri via query string.

## Autenticazione e account — `/api/auth/`

| Metodo | Percorso | Note |
|---|---|---|
| GET | `csrf/` | imposta cookie CSRF, 204 |
| POST | `register/` | `{email, password, full_name?}` → crea utente + login. 201 `{user}` |
| POST | `login/` | `{email, password}` → 200 `{user}`; 400 credenziali errate (messaggio generico) |
| POST | `logout/` | 204 |
| GET | `me/` | 200 `{id, email, full_name, memberships: [{structure: {id, name, is_demo}, role}]}`; 403 se non autenticato |
| POST | `password-reset/` | `{email}` → sempre 204 (non rivela se l'email esiste); invia email con link `/reimposta-password?uid=..&token=..` |
| POST | `password-reset/confirm/` | `{uid, token, new_password}` → 204 / 400 |
| POST | `password-change/` | `{old_password, new_password}` → 204 |

Throttling (`auth`) su login/register/reset.

## Strutture — `/api/structures/`

| Metodo | Percorso | Note |
|---|---|---|
| GET | `/api/structures/` | strutture di cui sono membro |
| POST | `/api/structures/` | `{name, timezone?, services?}` → crea struttura, utente = `admin`, crea le 11 categorie fornitore iniziali. 201 |
| POST | `/api/structures/demo/` | crea un **ambiente dimostrativo separato** (struttura `is_demo=true`, dati fittizi) di cui l'utente è admin. 201 `{id,...}` |
| GET/PATCH | `/api/s/{sid}/settings/` | campi `Structure` (sotto). PATCH solo admin (e chef per i campi cucina) |
| GET/PATCH | `/api/s/{sid}/onboarding/` | `{path: "rapido"|"completo"|null, current_step: 1..6, completed_steps: [int], data: {...}, completed: bool}` — salvataggio progressivo, ✱ no: admin+chef |
| GET | `/api/s/{sid}/members/` | lista membri (email, ruolo) |
| POST | `/api/s/{sid}/members/` | admin: `{email, role}` aggiunge utente esistente |
| PATCH/DELETE | `/api/s/{sid}/members/{id}/` | admin; non si può rimuovere l'ultimo admin |
| GET | `/api/s/{sid}/events/` | ultimi eventi di modifica (audit) |
| GET | `/api/s/{sid}/export/` | admin: JSON completo dei dati della struttura (download) |

`Structure`: `id, name, timezone, language, services: ["colazione"|"pranzo"|"cena"], usual_covers: {servizio: int}, default_margin_percent, default_planning_mode: "confermato"|"stima"|"misto", covers_known_when, guests_choose_in_advance, quantities_confirmed_when, is_demo, row_version`.

## Catalogo struttura — `/api/s/{sid}/`

### `supplier-categories/` (CRUD)
`{id, name, sort}`

### `suppliers/` (CRUD)
`{id, name, categories: [id], contact_name, phone, email, notes, delivery_weekdays: [0..6] (0=lun), order_lead_days, order_cutoff_time: "HH:MM"|null, min_order_amount|null, min_order_notes, active, row_version}`.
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

`Recipe`: `{id, name, category: "antipasto"|"primo"|"secondo"|"contorno"|"dessert"|"altro", active, row_version, current_version: RecipeVersion}`
`RecipeVersion`: `{id, number, reference_portions, quantities_approximate, prep_notes, created_at, lines: [{id, ingredient, ingredient_name, quantity, unit, basis: "netto"|"lordo", note, sort}]}`

- `POST recipes/` `{name, category, reference_portions, quantities_approximate, prep_notes, lines: [...]}` → crea ricetta + versione 1.
- `PATCH recipes/{id}/` campi `name, category, active` (non crea versioni).
- `POST recipes/{id}/versions/` `{reference_portions, quantities_approximate, prep_notes, lines, apply_to_future: bool}` → crea versione N+1 (immutabile), diventa corrente. Se `apply_to_future`, i `ServiceDish` con data ≥ oggi che usano la ricetta passano alla nuova versione; i servizi passati e gli ordini confermati non cambiano. Risposta: `{recipe, updated_service_dishes: n}`.
- `GET recipes/{id}/versions/` elenco versioni.
- Una riga di ricetta con ingrediente di un'altra struttura → 400.

## Menu ciclici — `/api/s/{sid}/cycles/`

`MenuCycle`: `{id, name, kind: "giornaliero"|"settimanale"|"8"|"15"|"personalizzato", length_days, start_date, notes, active, row_version, dishes: [CycleDish], courses: [CycleCourse]}`
`CycleDish`: `{id, day_index, service_type, course, recipe, recipe_name, serving: "alternativa"|"tutti", share_percent|null, sort}`
`CycleCourse`: `{id, day_index, service_type, course, participation_percent}`

- CRUD su `cycles/`; nested: `cycles/{id}/dishes/` (CRUD), `cycles/{id}/courses/` (PUT upsert lista).
- `GET cycles/{id}/day-for/?date=2027-01-01` → `{day_index}`.
- `POST cycles/{id}/apply/` `{date_from, date_to, service_types?: [...], overwrite: "skip"|"replace_unmodified"}`:
  crea `Service` + `ServiceDish` (versione corrente della ricetta) + `ServiceCourse` per ogni data.
  `skip`: non tocca servizi già esistenti; `replace_unmodified`: rigenera solo quelli con `is_exception=false`
  e senza ordini confermati collegati. Risposta `{created, replaced, skipped: [{date, service_type, reason}]}`.
  Modificare il ciclo dopo non altera i servizi già creati.

## Servizi su date — `/api/s/{sid}/services/`

`Service`: `{id, date, service_type, covers|null, covers_confirmed, planning_mode, margin_percent|null, effective_margin_percent (ro), cycle|null, cycle_day|null, is_exception, notes, row_version, courses: [{course, participation_percent}], dishes: [ServiceDish]}`
`ServiceDish`: `{id, course, recipe, recipe_name, recipe_version, recipe_version_number, latest_version_number (ro), serving, share_percent|null, confirmed_portions|null, notes, sort}`

- `GET services/?date_from=&date_to=` (obbligatori, max 62 giorni).
- `POST services/` `{date, service_type, ...}`; `PATCH services/{id}/` ✱ per `covers`, `covers_confirmed`, `confirmed_portions` tramite dishes, `planning_mode`, `margin_percent`.
- Una modifica alla **composizione del menu** di un servizio generato da ciclo (piatti aggiunti/rimossi/modificati,
  portate, data o tipo di servizio) imposta `is_exception=true`; il ciclo non cambia. I **dati operativi**
  (`covers`, `covers_confirmed`, `planning_mode`, `margin_percent`, `notes`) non rendono il servizio un'eccezione:
  `replace_unmodified` li conserva e rigenera solo piatti e portate.
- `POST services/{id}/dishes/` `{course, recipe, serving, share_percent?, confirmed_portions?}` (usa versione corrente).
- `PATCH/DELETE services/{id}/dishes/{dish_id}/` ✱ per `confirmed_portions`/`share_percent`.
- `PUT services/{id}/courses/` `[{course, participation_percent}]`.
- `POST services/{id}/duplicate/` `{to_date, service_type?}` → copia piatti/portate/modalità (non i confermati). 409-like 400 se esiste già.
- `POST services/duplicate-day/` `{from_date, to_date}` → duplica tutti i servizi del giorno.
- `GET services/{id}/portions/` → risultato del motore porzioni per il servizio (vedi sotto).

## Disponibilità — `/api/s/{sid}/stock-counts/` ✱

`{id, ingredient, ingredient_name, quantity, unit, counted_at, note}`; `GET ?ingredient=` ; `GET stock-counts/latest/` → ultimo conteggio per ingrediente.
Assenza di conteggio = disponibilità **sconosciuta** (≠ zero).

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
          "basis": "netto", "yield_percent": "100", "gross": "2.200"} ],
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

- `POST plan/generate-orders/` `{date_from, date_to, supplier?}` + `Idempotency-Key` →
  crea/aggiorna **bozze** per (fornitore, data consegna). Non tocca mai ordini non in bozza.
  Nelle bozze esistenti: righe calcolate aggiornate, righe con `manual_override` mantengono la quantità
  (aggiornando `calculated_packs`), righe manuali mantenute. Risposta `{orders: [Order], created, updated}`.

- `GET plan/pdf/?date_from&date_to[&supplier]` → `application/pdf` *inline*
  (`da-ordinare-AAAAMMGG-AAAAMMGG.pdf`, `Cache-Control: no-store`): **riepilogo interno «Da ordinare»** del periodo,
  una tabella per fornitore (ingrediente, prodotto, da acquistare, confezioni, consegna), più gli ingredienti da
  sistemare (senza prodotto o con unità incompatibili). Senza prezzi. Non crea ordini e non è il PDF da inviare ai
  fornitori (quello è `orders/{id}/pdf/`). Stesse validazioni di `GET plan/` (400 su periodo o fornitore non validi).

## Ordini — `/api/s/{sid}/orders/`

`Order`: `{id, supplier, supplier_name, status, send_date, delivery_date, notes, generated, covers_from, covers_to, confirmed_at, sent_at, sent_note, row_version, lines: [OrderLine], estimated_total|null, total_complete: bool, deadline_passed: bool, warnings: [...]}`
`OrderLine`: `{id, product|null, ingredient|null, description, packs, calculated_packs|null, manual_override, is_manual_line, purchase_unit_label, pack_size, pack_unit, unit_price|null, price_basis, line_total|null, notes, calc_detail, received_packs (ro)}`

- `GET orders/?status=&supplier=&date_from=&date_to=`
- `POST orders/` (+ `Idempotency-Key`) bozza manuale `{supplier, delivery_date, send_date?, notes}`.
- `PATCH orders/{id}/` solo in bozza (`send_date, delivery_date, notes`), altrimenti 400.
- `POST orders/{id}/lines/` (bozza) `{product?, description?, packs, notes}` → `is_manual_line=true`
  (anche articoli senza ricetta, es. materiali di consumo).
- `PATCH orders/{id}/lines/{line_id}/` (bozza) `{packs, notes}` → se `packs ≠ calculated_packs` → `manual_override=true`.
- `DELETE orders/{id}/lines/{line_id}/` (bozza).
- `POST orders/{id}/transition/` `{to: "confermato"|"inviato"|"bozza"|"annullato", sent_note?, row_version}`.
  Transizioni ammesse in `ALLOWED_TRANSITIONS`. Alla conferma salva `snapshot` (righe + dettagli di calcolo).
  Torna in bozza solo da `confermato` (non da `inviato`).
- `POST orders/{id}/receipts/` (+ `Idempotency-Key`) ✱ `{received_at, note, lines: [{order_line, packs_received}]}` →
  stato `ricevuto_parziale` o `ricevuto` (tutto ricevuto). Solo da `inviato`/`ricevuto_parziale`.
- `GET orders/{id}/diff/` → differenze tra righe dell'ordine e fabbisogno attuale (ricalcolato escludendo
  l'ordine stesso dagli arrivi) per stesso fornitore, consegna e periodo coperto:
  `{available: bool, reason?: str, computed_at, has_differences, lines: [{description, ordered_packs,
  current_need_packs, difference, purchase_unit_label, status: "uguale"|"in_aumento"|"in_diminuzione"}]}`.
  Ordini manuali senza `covers_from/covers_to` → `available: false`.
- `GET orders/{id}/export.csv` — CSV (`;`, UTF-8 con BOM).
- `GET orders/{id}/text/` → `{text}` testo copiabile per email/WhatsApp.
- `GET orders/{id}/print/` → HTML stampabile (stampa/salva come PDF dal browser).
- `GET orders/{id}/pdf/` → `application/pdf` da inviare al fornitore: intestazione con fornitore e contatti,
  struttura e data di consegna, tabella prodotto · codice · quantità (`3 × cassa`, `da 5 kg · totale 15 kg`) · note.
  **Senza prezzi.** Le bozze riportano "BOZZA — quantità non ancora confermate". Nessun invio automatico:
  il file si condivide a mano (email, WhatsApp, stampa).
- `GET orders/pdf/?ids=1,2` oppure `?date_from=&date_to=&supplier=&status=` → un PDF con **una pagina per
  ordine** (per data di consegna, poi fornitore). Annullati esclusi salvo `status` esplicito. Max 50 ordini
  (400 oltre); 404 se nessun ordine corrisponde; `ids` non numerici → 400.

## Salute — `GET /healthz` → `{"status": "ok", "db": "ok"}` (200) o 503.

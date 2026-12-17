# Ricettario personale dello chef e «Porta in un nuovo albergo» (specifica v0.2)

Decisione del proprietario del prodotto (2026-12-12): lo chef cambia spesso albergo (anche a ogni stagione) e
deve poter portare con sé ricette, preparazioni di base e menu ciclici, senza rifarli da zero. Fornitori,
prodotti, prezzi, ordini, scorte e servizi restano invece dell'albergo.

## 1. Proprietà dei dati

| Di chi è | Cosa |
|---|---|
| **Chef** (ricettario personale) | ricette, preparazioni di base, foto, procedimenti, menu ciclici, ingredienti usati dalle ricette (solo nome, categoria, sinonimi, unità/equivalenze, codice catalogo) |
| **Albergo** (struttura) | fornitori, prodotti, prezzi, prodotto preferito, ordini, ricezioni, conteggi, servizi, coperti, impostazioni, membri |

Quando una ricetta è portata in un albergo, l'albergo ne riceve una **copia** indipendente: le modifiche fatte
nell'albergo non cambiano il ricettario personale e viceversa. La copia resta all'albergo anche se lo chef se ne va
(come una ricetta scritta a mano lasciata in cucina); lo chef, se è amministratore o responsabile cucina, può
eliminarla prima di andarsene. Lo chef può sempre **salvare nel proprio ricettario** le ricette dell'albergo in cui
lavora (copia nell'altro senso).

Per ora il ricettario personale è disponibile a tutti senza costi; la fatturazione dei servizi (caricamento dati,
trasloco) è gestita a mano, fuori dall'app. Nessun pagamento nel codice.

## 2. Modello

- `Structure.kind`: `albergo` (predefinito) | `personale`.
- `Structure.personal_owner`: utente proprietario, **solo** per `kind = personale`; al massimo uno per utente.
  Il proprietario è l'unico membro (ruolo `admin`). Non si possono invitare altri membri (400 `personal_structure`).
- Si crea alla prima richiesta (`POST /api/me/ricettario-personale/`, idempotente: se esiste, 200 con quello
  esistente). Nome predefinito: «Ricettario di <nome o email>», modificabile.
- Nel ricettario personale funzionano: ingredienti (senza prodotti), ricette e basi (con foto, procedimento,
  Word/PDF, importazione CSV/Word), menu ciclici. **Non** sono disponibili: fornitori, prodotti, servizi, piano,
  ordini, ricezioni, conteggi, onboarding dell'albergo. Le relative API rispondono **404** nel ricettario personale
  (come per una risorsa inesistente), l'interfaccia non le mostra.
- `GET /api/me/` aggiunge `personal_structure: {id, name} | null`; `memberships[].structure` aggiunge `kind`.
  `GET /api/structures/` elenca anche il ricettario personale con `kind = "personale"`.

## 3. Copia fra strutture

Unico servizio, nei due sensi (personale → albergo, albergo → personale, e anche albergo → albergo):

`POST /api/s/{destinazione}/copy-from/` (JSON)

```json
{
  "source": 12,
  "recipes": [101, 102],
  "cycles": [7],
  "conflicts": {"101": "usa_esistente"},
  "dry_run": true
}
```

- Permessi: l'utente deve essere membro con ruolo `admin` o `chef` **sia** della sorgente **sia** della
  destinazione. Sorgente non accessibile → 404 (non si rivela l'esistenza). Sorgente = destinazione → 400.
- `recipes` e `cycles` sono gli id nella sorgente. Le **preparazioni di base** usate (anche a più livelli) e le
  ricette dei menu ciclici selezionati sono incluse automaticamente.
- Si copia solo la **versione corrente** di ogni ricetta, come versione 1 della copia, con nota
  (`RecipeVersion.note`) «Copiata da «<sorgente>» il <data>». Righe, quantità, note, procedimento, resa, `is_base`, categoria, porzioni di
  riferimento e **foto** (file duplicato) sono copiati.
- **Ingredienti**: nella destinazione si cerca, nell'ordine, lo stesso `catalog_code`, poi lo stesso nome
  normalizzato, poi un sinonimo. Se non c'è, si crea copiando nome, categoria (per nome; se manca, nessuna),
  sinonimi, unità e equivalenze (g per pezzo, ml per pezzo, densità), resa, codice catalogo. **Mai** prodotti,
  fornitori, prezzi, prodotto preferito, scorte.
- **Conflitti di nome** (ricetta con lo stesso nome normalizzato già presente nella destinazione), per ricetta:
  - `usa_esistente` (predefinito per le basi): non si copia; i riferimenti puntano alla ricetta esistente;
  - `nuova_versione`: si aggiunge una nuova versione alla ricetta esistente (i menu già pianificati restano sulla
    versione che usavano, come oggi);
  - `copia` (predefinito per i piatti): si crea una nuova ricetta con il nome seguito da « (copia)», « (copia 2)»…
- **Menu ciclici**: copiati con portate, piatti (riferiti alle ricette copiate o esistenti), quote e modalità di
  servizio; nome in conflitto → « (copia)». Servizi e date **non** sono copiati.
- `dry_run: true` → 200 con l'anteprima, nessuna scrittura:
  `{recipes: [{source_id, name, action: "copia"|"usa_esistente"|"nuova_versione", target_id|null,
  target_name, is_base, added_as_dependency}], cycles: [...], ingredients: {matched: n, created: [{name,
  matched_by: null}], matched_list: [{name, target_name, matched_by: "catalogo"|"nome"|"sinonimo"}]},
  photos: n, warnings: [...]}`.
- Senza `dry_run` → 201 con lo stesso riepilogo e gli id creati. Tutto in **una transazione**; supporta
  `Idempotency-Key`. Limite: 500 ricette e 20 menu ciclici per richiesta (400 oltre).
- Evento di audit nella destinazione (`copy_from`, con numero di elementi; nessun contenuto delle ricette).

## 4. Interfaccia

- Selettore struttura: il ricettario personale compare in cima come **«Il mio ricettario»**, separato dagli
  alberghi. Se non esiste: voce «Crea il mio ricettario» (spiega in una riga a cosa serve).
- Nel ricettario personale il menu mostra solo Ricette, Ingredienti, Menu ciclici (e Ricettario Word/PDF).
- Ricette (albergo): selezione multipla → **«Salva nel mio ricettario»**; anteprima, conferma.
- Ricette (ricettario personale): selezione multipla (o «tutte») → **«Porta in un albergo»** → scelta
  dell'albergo fra quelli in cui l'utente è admin/chef → anteprima (ricette, basi aggiunte, ingredienti
  riconosciuti/creati, conflitti con scelta per riga) → conferma → riepilogo con link.
- Ricette (albergo): **«Importa dal mio ricettario»** = lo stesso flusso visto dalla destinazione.
- Stile: elenchi e tabelle compatti, bianco e nero, nessuna scheda a mosaico.

## 5. Sicurezza e privacy

- Isolamento: ogni struttura resta un tenant; la copia legge la sorgente solo dopo il controllo di appartenenza
  e ruolo su entrambe. Nessun id di altre strutture compare nelle risposte se non accessibile.
- Il ricettario personale contiene dati dello chef: nessun dato di ospiti. I dati reali non entrano nel
  repository; test e demo usano ricette fittizie.
- Backup/ripristino: invariati (la struttura personale è una struttura come le altre, foto comprese).

## 6. Fuori da questa versione

Sincronizzazione automatica fra copie, condivisione del ricettario fra chef, ricettari a pagamento già compilati,
pagamenti nell'app.

## 7. Scelte fatte in implementazione (dove la specifica lasciava aperto)

- **Percorso**: `POST /api/me/ricettario-personale/` (anche `/api/auth/me/ricettario-personale/`, accanto a `auth/me/`).
- **Filtro centrale**: lista di ammessi in `StructureRolePermission` (`personal_allowed` sulla vista, azioni escluse in
  `personal_blocked_actions`); elenco completo in `api-contratto.md`. `supplier-categories/` resta aperto perché
  classifica gli ingredienti; `cycles/{id}/apply/` è chiuso (genera servizi); `settings/` accetta solo nome, fuso e lingua.
- **Nota «Copiata da…»**: la versione di ricetta ha un campo `note` (max 300 caratteri, migrazione `recipes` 0004),
  scritto dal sistema e sola lettura nell'API. La copia scrive «Copiata da «<sorgente>» il <data>» sulla versione 1
  della ricetta copiata e sulla nuova versione di `nuova_versione`; la nota della versione sorgente non si copia (si
  scrive sempre quella nuova). Resta anche l'evento nella cronologia della ricetta. L'interfaccia la mostra come riga
  grigia sotto il titolo della scheda e nello storico delle versioni.
- **Campi copiati**: tutti i campi semplici di `Recipe`, `MenuCycle`, `CycleDish`, `CycleCourse` (esclusi id,
  relazioni, date automatiche, `row_version`, foto) passano da soli: i campi aggiunti in futuro (es. buffet) si
  copiano senza modifiche al servizio. Per gli ingredienti l'elenco è esplicito (niente note interne).
- **Sinonimi**: un ingrediente sorgente corrisponde se il suo nome è un sinonimo di un ingrediente della destinazione, o
  se un suo sinonimo coincide con il nome di un ingrediente della destinazione. Gli ingredienti trovati non si modificano.
- **Categoria dell'ingrediente creato**: per nome (senza distinzione di maiuscole) fra le categorie della destinazione; mai
  create nuove categorie.
- **`nuova_versione`**: foto copiata solo se la ricetta esistente non ne ha; i servizi già pianificati restano sulla
  versione precedente. Se la nuova versione creerebbe un ciclo o oltre 5 livelli di basi → 400 con il percorso.
- **Doppioni nella sorgente** (due ricette con lo stesso nome): la seconda diventa sempre «(copia)».
- **Ruolo nella sorgente**: operatore → 403 (la sorgente esiste per lui, quindi non 404).
- **Menu ciclici nell'interfaccia**: «Porta in un albergo» e «Salva nel mio ricettario» anche dal dettaglio di un
  menu ciclico; «Importa dal mio ricettario» permette di scegliere anche i menu.
- **Sezioni**: nel ricettario personale l'interfaccia reindirizza alle Ricette se si apre una sezione non disponibile.

# Fonti dati per il catalogo italiano di ingredienti

Data di consultazione di tutte le pagine citate: **2026-12-09**.
Nota: questo documento è un'analisi di prodotto, non un parere legale. Dove una licenza o una
condizione non è stata verificata su una pagina ufficiale, è scritto esplicitamente.

## Obiettivo e requisiti

Servono nomi di ingredienti **generici** in italiano (non prodotti confezionati con marchio), sinonimi/regionalismi
controllati, una categoria compatibile con le 11 categorie fornitore di Brigata e un'unità predefinita (g, ml, pz).
Il catalogo è un aiuto alla compilazione: l'utente lo copia nella propria struttura (`ingredients/from-catalog/`);
i dati inseriti dagli utenti non vengono mai pubblicati nel catalogo. Il repository è AGPL-3.0 e il catalogo
viene redistribuito con il repository, quindi servono dati che si possano includere e ridistribuire senza
vincoli che si estendano al resto del progetto.

## Tabella comparativa

| Fonte | Licenza (pagina ufficiale) | Obblighi | Compatibilità con AGPL-3.0 e redistribuzione nel repo | Adeguatezza al caso d'uso | Esito |
|---|---|---|---|---|---|
| **Open Food Facts** (database prodotti) | Database: ODbL 1.0 (<https://opendatacommons.org/licenses/odbl/1.0/>); contenuti: DbCL 1.0 (<https://opendatacommons.org/licenses/dbcl/1.0/>); immagini: CC BY-SA (<https://creativecommons.org/licenses/by-sa/3.0/deed.en>). Fonte: <https://world.openfoodfacts.org/terms-of-use> | Citare la licenza e attribuire a Open Food Facts con link a <https://openfoodfacts.org>. Le opere derivate vanno condivise alle stesse condizioni (share-alike). Il riassunto ufficiale ODbL (<https://opendatacommons.org/licenses/odbl/summary/>) precisa che l'uso pubblico di un database *adattato* impone di offrirlo sotto ODbL. | Un estratto o un catalogo derivato da OFF sarebbe un database adattato: andrebbe redistribuito sotto ODbL, non sotto AGPL. L'elenco licenze FSF (<https://www.gnu.org/licenses/license-list.html>) segna l'ODbL come incompatibile con la GPL (la voce è risultata troncata nella lettura: non verificato il testo su AGPL). Tenere il file dati separato dal codice ridurrebbe il problema ma non lo elimina. | **Bassa.** È un database di prodotti confezionati (marchi, EAN, varianti, molti nomi multilingua e rumorosi), non un catalogo di ingredienti generici da cucina. La *tassonomia* degli ingredienti (file nel repo `openfoodfacts-server`, cartella `taxonomies`, con nomi `it:`) è più vicina all'uso, ma la sua licenza non è dichiarata nella pagina del repository (codice: AGPL; tassonomie: **non verificato**). La pagina wiki della tassonomia non è stata leggibile (protezione anti-bot). | Scartata |
| **Wikidata** | CC0 per i dati strutturati (<https://www.wikidata.org/wiki/Wikidata:Licensing>; testo CC0: <https://creativecommons.org/publicdomain/zero/1.0/>) | Nessuna attribuzione richiesta (la pagina Licensing non ne parla; il deed CC0 la esclude e chiede solo di non suggerire patrocinio). La pagina avverte che possono valere "termini aggiuntivi". | La FSF indica CC0 come compatibile con la GPL (<https://www.gnu.org/licenses/license-list.html>; AGPL non citata esplicitamente, ma CC0 è una rinuncia/licenza permissiva sui dati). Ridistribuibile nel repo senza share-alike. | **Media-bassa.** Etichette e sinonimi in italiano ci sono per molte voci, ma la copertura è irregolare, le classi (P31/P279) non coincidono con le categorie di Brigata, abbondano varietà, piatti, marchi e voci enciclopediche. Servirebbe una selezione manuale comunque. Non ho eseguito né contato interrogazioni SPARQL: **conteggi non verificati**. | Non importata ora. Candidata per arricchire sinonimi in futuro, con revisione manuale |
| **CREA – Tabelle di composizione degli alimenti** (aggiornamento 2019, portale AlimentiNUTrizione) | Il portale <https://www.alimentinutrizione.it/> riporta nel piè di pagina che "dati e testi" non possono essere copiati o riprodotti senza chiara indicazione della fonte; nessuna licenza standard dichiarata. Il sito istituzionale <https://www.crea.gov.it/note-legali> dichiara invece CC BY 3.0 "salvo ove diversamente indicato" per i dati pubblicati su quel sito (non necessariamente sul portale AlimentiNUTrizione). | Citare la fonte. Condizioni di riuso e ridistribuzione dei dati del portale: **non chiare**. | Non determinabile senza conferma scritta del CREA; se valesse CC BY 3.0 l'attribuzione sarebbe compatibile con la redistribuzione, ma non è dimostrato per queste tabelle. La pagina banche dati (<https://www.crea.gov.it/web/alimenti-e-nutrizione/banche-dati>) non indica alcuna licenza. | **Bassa.** Sono tabelle nutrizionali di alimenti (nomi descrittivi, composizione): utili per la nutrizione, non per ordini a fornitori; nomi come "Pane di grano tenero tipo 0, fresco" non sono ingredienti da ordinare. | Scartata (ambiguità licenza + scarsa pertinenza) |
| **FAO/INFOODS** | I dataset statistici FAO sono CC BY 4.0 (<https://www.fao.org/contact-us/terms/db-terms-of-use>), con il vincolo che dati di terze parti non si possono ridistribuire senza consenso. La pagina di INFOODS (banche dati/tabelle) non è risultata raggiungibile (404): licenza specifica INFOODS **non verificata**. | Per i dataset FAO: attribuzione nel formato indicato dalla pagina. | CC BY 4.0 per i dati è in generale ridistribuibile con attribuzione; per INFOODS non verificabile. | **Bassa.** Banche dati di composizione nutrizionale, in prevalenza in inglese e con nomenclatura internazionale/scientifica; nessuna categoria per fornitori. | Scartata |
| **EFSA FoodEx2** | La pagina <https://www.efsa.europa.eu/en/data/data-standardisation> non indica alcuna licenza per FoodEx2. Il legal notice EFSA (<https://www.efsa.europa.eu/en/legalnotice>) dice che il riuso è autorizzato citando EFSA come fonte, salvo condizioni specifiche nei singoli documenti; il logo EFSA non è riutilizzabile. Licenza specifica del catalogo: **non verificata**. | Citare EFSA come fonte; verificare le condizioni dei singoli documenti. | Il riuso con attribuzione sembra ridistribuibile, ma va confermato sul documento del catalogo prima di includerlo. | **Bassa.** Classificazione gerarchica per l'esposizione alimentare (consumi e rischio), testo di riferimento in inglese; lingua italiana del catalogo: **non confermata**. Granularità e struttura non servono agli ordini. | Scartata |
| **USDA FoodData Central** (aggiunta) | CC0 1.0, pubblico dominio (<https://fdc.nal.usda.gov/>); attribuzione richiesta come cortesia, non obbligo | Nessuna obbligatoria | Compatibile (CC0) | **Bassa.** In inglese, orientata a prodotti e abitudini USA. Utile solo come riferimento per densità/pesi, non per nomi italiani. | Scartata per questo scopo |

## Decisione

1. **Nessuna fonte esterna è stata importata.** Nessuna fonte soddisfa insieme: nomi generici in italiano, categorie
   utili agli acquisti, licenza chiaramente compatibile con l'AGPL-3.0 e redistribuibile nel repository.
   Le uniche chiaramente permissive (Wikidata, USDA: CC0) non sono adeguate nei contenuti; le più pertinenti
   come struttura (tassonomia Open Food Facts) hanno vincoli share-alike ODbL o licenza non verificata.
2. **Catalogo originale** scritto da zero per Brigata: nomi generici senza marchi, sinonimi controllati, categorie e
   unità decise dal team. Alla prima versione erano 245 voci; con la v1.0.0 del dataset (2026-12-11) erano 1018
   (ING-0001...ING-1018; le prime 245 invariate per codice e nome), per coprire in modo equilibrato le 11 categorie;
   con la v1.1.0 (2026-12-12) sono **1621** (ING-1019...ING-1621 nuove, le precedenti invariate).
   Vedi `backend/apps/catalog/data/catalogo_ingredienti.csv` e il comando `python manage.py load_catalog`.
   Il catalogo (dati) è rilasciato con CC0 1.0 Universal (decisione del 2026-12-11, vedi punto 4), anche se si
   trova nel repository AGPL-3.0: la licenza è dichiarata in `dataset/ingredienti/LICENSE`.
3. **Nessuna conoscenza esterna copiata**: nomi comuni italiani e sinonimi regionali sono lessico comune; non sono
   state copiate liste, ordinamenti o strutture da banche dati protette.
4. **Evoluzione**: il catalogo è pubblicabile come dataset aperto a sé (`dataset/ingredienti/`: README, regole di
   contribuzione, `validate.py`, export `ingredienti.json` generato dal CSV, CHANGELOG). Decisione del proprietario
   del progetto (2026-12-11): il dataset è rilasciato con **CC0 1.0 Universal** ed è pubblicato anche nel repository
   pubblico <https://github.com/lucaruboni/brigata-ingredienti>; il codice dell'app resta AGPL-3.0. Se in futuro si volesse arricchire con Wikidata (CC0) o con la tassonomia
   OFF, servirebbe prima una verifica legale dei file specifici (per OFF: licenza della tassonomia) e un processo di
   revisione manuale. Non si deve mai aggiungere automaticamente al catalogo ciò che gli utenti inseriscono nelle
   proprie strutture. Il catalogo non contiene né conterrà dati su allergeni o sicurezza alimentare (vincolo di
   prodotto).

## Regole interne del catalogo

- `codice` stabile (`ING-0001`...): le nuove voci si aggiungono in coda, i codici non si riusano né si rinumerano.
- Un termine normalizzato (nome o sinonimo, minuscole, senza accenti) appartiene a **una sola voce**
  (verificato da `apps/catalog/tests/test_catalog_data.py`): evita ambiguità nella ricerca, ma significa che
  termini generici condivisi da più voci (es. "pomodoro" da solo) non sono usati come sinonimo.
- Sinonimi ammessi: plurali utili alla ricerca, varianti ortografiche, regionalismi riconosciuti (es.
  rucola|rughetta|ruchetta), nomi di taglio/varietà comuni. Niente marchi.
- Le categorie sono esattamente le 11 di `DEFAULT_SUPPLIER_CATEGORIES`; le erbe aromatiche stanno in "Frutta e verdura".

## Attribuzioni

- **Catalogo (`catalogo_ingredienti.csv`, 1621 voci alla v1.1.0)**: contenuto originale del progetto Brigata, compilato
  a mano dal lessico comune italiano; nessuna attribuzione a terzi richiesta. Campo `source` = `brigata-originale`.
  Wikidata (CC0) **non** è stato consultato né usato per la v1.0.0 né per la v1.1.0: nessun dato di terzi è incluso.
- **Fonti esterne**: nessun dato di terzi è incluso nel repository alla data del 2026-12-11.
- Se in futuro venissero incluse:
  - Open Food Facts: "Contiene dati di Open Food Facts (<https://openfoodfacts.org>), licenza ODbL 1.0; contenuti DbCL 1.0"
    e redistribuzione dei derivati sotto ODbL.
  - Wikidata (CC0): attribuzione non obbligatoria; si consiglia comunque di citare "Wikidata" per trasparenza.
  - FAO: citazione nel formato indicato dalla pagina dei termini (<https://www.fao.org/contact-us/terms/db-terms-of-use>).
  - EFSA: "Fonte: European Food Safety Authority – EFSA" (senza usare il logo).
  - CREA: solo dopo conferma scritta delle condizioni di riuso.

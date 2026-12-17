# Changelog del dataset ingredienti

Il formato segue [Keep a Changelog](https://keepachangelog.com/it-IT/1.1.0/). Le versioni seguono il
[versionamento semantico](https://semver.org/lang/it/) applicato ai dati:

- **MAGGIORE**: cambia lo schema delle colonne o il significato dei campi; un codice viene eliminato o riassegnato
  (non dovrebbe mai accadere).
- **MINORE**: nuove voci o nuove categorie/unità, compatibili con le versioni precedenti.
- **PATCH**: correzioni di nomi, sinonimi, categorie o unità senza cambiare i codici.

## [1.1.0]

Ampliamento del dataset: 603 nuove voci generiche, da 1018 a 1621. Nessuna voce esistente è stata modificata;
i codici esistenti restano invariati.

### Aggiunto

- 603 ingredienti (`ING-1019`...`ING-1621`), distribuiti così:
  - Dispensa e prodotti secchi: 213 (farine e amidi, cioccolato per tipo, frutta secca e disidratata, legumi e
    cereali, formati di pasta secca e fresca, salse e basi pronte, cucina asiatica e mediorientale, spezie e
    miscele, aromi per dolci, bevande e liquori da cucina, colazione e buffet)
  - Frutta e verdura: 74 (varietà di mele, pere, pesche e uva, ortaggi e insalate meno comuni, erbe aromatiche,
    funghi e tartufi, frutta esotica, prodotti freschi pronti)
  - Surgelati: 45 (verdure, purea di frutta, pesce, stuzzichini e piatti pronti, lievitati, gelati)
  - Latticini e uova: 44 (formaggi regionali ed esteri, formati grattugiati e stagionature, yogurt e fermentati,
    panna e burro, uova per tipo di allevamento)
  - Pasticceria: 42 (lievitati da colazione, torte e biscotti, semilavorati, paste di frutta secca, decorazioni)
  - Carne: 41 (tagli di manzo, vitello, maiale, agnello e pollame, frattaglie, selvaggina, preparati)
  - Materiali di consumo e igiene: 41 (monouso per banqueting e asporto, protezioni, detergenti, imballaggi,
    accessori per pasticceria)
  - Pesce: 40 (specie e formati, molluschi e crostacei, prodotti affumicati e marinati, uova di pesce)
  - Salumi e insaccati: 28 (prosciutti e salami regionali, formati a cubetti e affettati, wurstel)
  - Panificati: 21 (pani regionali e speciali, panini per buffet e hamburger, basi per pizza e pinsa)
  - Altro: 14 (monoporzioni per colazione e buffet, ghiaccio tritato, in scaglie e secco)

### Note

- Compilazione originale; nessun elenco copiato da cataloghi di fornitori, siti o libri protetti.
- Nessun marchio e nessun dato su allergeni o sicurezza alimentare, come nelle versioni precedenti.
- I termini già presenti come nome o sinonimo di una voce esistente non sono stati duplicati: le varietà e i
  formati già coperti da un sinonimo (per esempio "gamberoni" per Gamberi) restano dove sono.
- Chi usa Brigata riceve le nuove voci rieseguendo `python manage.py load_catalog` (idempotente: aggiunge i codici
  nuovi senza toccare i dati della struttura).

## [1.0.0]

Prima versione del dataset aperto.

### Aggiunto

- 1018 ingredienti generici in italiano per la cucina professionale (alberghi, ristorazione collettiva, à la carte),
  in 11 categorie orientate agli acquisti.
- Le prime 245 voci (`ING-0001`...`ING-0245`) sono il catalogo iniziale di Brigata, invariato per codice e nome;
  le voci `ING-0246`...`ING-1018` sono nuove.
- Esportazione in JSON (`ingredienti.json`) generata dal CSV con `validate.py --export`.
- Script di validazione `validate.py` (schema, codici, duplicati normalizzati, categorie, unità).

### Note

- Compilazione originale; nessun elenco copiato da cataloghi di fornitori, siti o libri protetti.
- Nessun dato su allergeni o sicurezza alimentare, per scelta di prodotto.
- Rilasciato con licenza CC0 1.0 Universal (pubblico dominio).

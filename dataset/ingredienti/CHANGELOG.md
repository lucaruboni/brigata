# Changelog del dataset ingredienti

Il formato segue [Keep a Changelog](https://keepachangelog.com/it-IT/1.1.0/). Le versioni seguono il
[versionamento semantico](https://semver.org/lang/it/) applicato ai dati:

- **MAGGIORE**: cambia lo schema delle colonne o il significato dei campi; un codice viene eliminato o riassegnato
  (non dovrebbe mai accadere).
- **MINORE**: nuove voci o nuove categorie/unità, compatibili con le versioni precedenti.
- **PATCH**: correzioni di nomi, sinonimi, categorie o unità senza cambiare i codici.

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

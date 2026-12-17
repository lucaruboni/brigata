# Contribuire al dataset ingredienti

Grazie per l'aiuto. Le proposte si fanno nel repository pubblico
<https://github.com/lucaruboni/brigata-ingredienti> (issue o pull request); chi non usa GitHub può aprire una issue
descrivendo la voce a parole, senza toccare file.

## Che cosa si può proporre

1. **Una voce nuova**: un ingrediente generico che una cucina professionale ordina e che manca.
2. **Un sinonimo mancante o sbagliato**: plurale, regionalismo, dicitura d'uso.
3. **Una correzione**: nome errato, categoria sbagliata, unità non coerente.
4. **Una segnalazione di duplicato**: due voci che sono lo stesso ingrediente (si risolve in una versione successiva,
   senza mai riassegnare i codici).

Prima di proporre, cercare il termine (nome e sinonimi) nel CSV: potrebbe esserci già.

## Dove si modifica

Si modifica **solo `ingredienti.csv`**. Il file `ingredienti.json` non si modifica a mano: si rigenera con

```bash
python3 validate.py --export
```

(Dentro il repository di Brigata la fonte è il catalogo dell'app, `backend/apps/catalog/data/catalogo_ingredienti.csv`,
e `--export` ricopia `ingredienti.csv` da lì.)

Una pull request deve contenere: il CSV modificato, il JSON rigenerato, la riga nel `CHANGELOG.md` (sotto una nuova
versione se aggiunge o corregge voci). Eseguire `python3 validate.py` prima di aprirla: deve
terminare con "OK".

## Regole di qualità

### Contenuto

- **Solo ingredienti generici.** Mai marchi, nomi di aziende o di prodotti confezionati specifici ("Mozzarella fior di
  latte", sì; il nome di un caseificio, no). Le denominazioni di origine (DOP, IGP) e i nomi di varietà o di
  preparazioni tradizionali non sono marchi.
- **Nessun dato su allergeni o sicurezza alimentare**: né colonne, né diciture nel nome o nei sinonimi (niente "senza
  glutine", "senza lattosio", "contiene ..."). È un vincolo di prodotto: quelle informazioni dipendono dal prodotto
  realmente acquistato.
- **Niente prezzi, codici a barre, fornitori, valori nutrizionali.**
- **Compilazione originale.** Non copiare elenchi da cataloghi di fornitori, siti, ricettari o libri protetti, né da
  banche dati con licenze incompatibili. Fonti ammesse per controllare nomi e sinonimi: il proprio lavoro, il
  lessico comune e fonti con licenza libera compatibile, indicate nella pull request. Se una fonte esterna ha
  influenzato la voce, citarla.
- **Un ingrediente, una voce.** Non creare una voce per ogni varietà o formato se in acquisto non cambia nulla. Sì a
  voci distinte quando l'ordine è diverso (Farina 00 per pizza e per dolci; Mozzarella di bufala e fior di latte).
- **Non è un elenco di piatti.** Una preparazione entra solo se la cucina la compra già fatta (Besciamella, Gnocchi di
  patate, Pasta sfoglia), non se la prepara.

### Nomi

- Italiano corretto, con accenti e apostrofi giusti (Würstel, Crème fraîche, Baccalà ammollato).
- Solo l'iniziale maiuscola; maiuscole solo per nomi propri e denominazioni (Parmigiano Reggiano, Radicchio di
  Treviso, DOP, IGP).
- Niente spazi doppi o finali, niente `;` né `|`, niente parentesi per spiegare (usare un sinonimo o un nome più
  preciso).
- Il nome deve essere riconoscibile da chi fa l'ordine, non da chi consulta un manuale.

### Sinonimi

- Servono alla ricerca: plurali, varianti ortografiche, regionalismi, diciture d'uso, abbreviazioni di cucina
  riconosciute.
- Separati da `|`, senza spazi attorno, in minuscolo (maiuscole solo per nomi propri e sigle).
- **Nessun termine (nome o sinonimo) può ripetersi tra voci diverse**, dopo la normalizzazione: minuscole, senza
  accenti, punteggiatura trasformata in spazio. Quindi "Bignè" e "bigné" sono lo stesso termine, e non possono stare
  in due voci né ripetersi nella stessa. `validate.py` lo controlla.
- Se un termine vale per due ingredienti (per esempio "pomodoro", "pesce"), non va usato come sinonimo: se serve,
  si precisa ("pomodoro da insalata").
- Non usare come sinonimo un termine più generico o più specifico: "Pomodoro ciliegino" non ha tra i sinonimi
  "pomodoro".

### Categoria

- Una delle 11 categorie elencate nel README, scelta in base a **da chi si compra**: un fornitore di surgelati non
  è un fornitore di pesce fresco, quindi "Gamberi surgelati" sta in Surgelati e "Gamberi" in Pesce.
- Le erbe aromatiche fresche stanno in Frutta e verdura, quelle secche in Dispensa e prodotti secchi.
- Non si aggiungono categorie senza concordarlo: il backend di Brigata usa esattamente queste.

### Unità

- `g` per solidi e semisolidi, `ml` per liquidi, `pz` per ciò che si conta.
- Materiali di consumo e igiene: sempre `pz`.
- Coerenza con le voci vicine: gli oli e gli aceti sono in `ml`, i formaggi in `g`, le uova in `pz`.

### Codici

- Una voce nuova prende il codice successivo all'ultimo (`ING-NNNN`), senza buchi.
- Un codice esistente non cambia e non si riusa. Se una voce è sbagliata si corregge in place; se è un doppione, si
  segnala e si decide insieme come gestirlo (i codici sono referenziati da altre strutture).
- Cambiare il **nome** di una voce esistente è una modifica che può avere effetti su chi la usa: motivarla nella
  pull request.

## Come aprire una proposta

Nel testo della proposta indicare:

```
Tipo: nuova voce | sinonimo | correzione | duplicato
Voce (codice, se esiste): ING-0123
Nome: ...
Categoria: ...
Unità: g | ml | pz
Sinonimi: a|b|c
Motivazione / fonte: ...
```

## Revisione

Ogni proposta è letta da una persona diversa da chi l'ha scritta, che controlla le regole sopra e l'esito di
`validate.py`. Le proposte che non rispettano il vincolo "generico, senza marchi, senza allergeni" vengono rifiutate o
riformulate.

## Licenza dei contributi

Il dataset è rilasciato con [CC0 1.0 Universal](LICENSE). Inviando un contributo dichiari che è frutto del tuo
lavoro (o di fonti compatibili con CC0, indicate nella proposta) e accetti che venga rilasciato in pubblico dominio
con la stessa CC0.

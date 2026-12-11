# Ingredienti da cucina professionale italiana

Dataset aperto di ingredienti **generici**, in italiano, pensato per gli acquisti nelle cucine professionali
(alberghi, ristorazione collettiva, à la carte). Nasce dentro il progetto Brigata (pianificazione dei menu e ordini
ai fornitori) ed è pubblicato anche come progetto a sé:
<https://github.com/lucaruboni/brigata-ingredienti>.

- **Versione:** 1.0.0 (vedi [CHANGELOG.md](CHANGELOG.md))
- **Voci:** 1018 ingredienti, circa 3800 sinonimi, 11 categorie
- **Licenza:** [CC0 1.0 Universal](LICENSE), pubblico dominio

Puoi copiarlo, modificarlo e usarlo per qualsiasi scopo, anche commerciale, senza chiedere permesso e senza obbligo
di citazione (una menzione di Brigata è gradita, non dovuta). Il dataset è fornito "così com'è", senza garanzie: vedi
il testo della licenza. La licenza CC0 riguarda solo questi dati; il codice dell'applicazione Brigata resta AGPL-3.0.

## A cosa serve

Un elenco condiviso di nomi con cui cuochi, magazzinieri e responsabili acquisti riconoscono la stessa cosa:
"Rucola", "rughetta" e "ruchetta" sono la stessa voce; "Mozzarella fior di latte" e "fiordilatte" pure.
Serve per:

- compilare in fretta l'anagrafica ingredienti di una cucina o di un gestionale;
- trovare un ingrediente con la ricerca anche scrivendo un plurale, un regionalismo o una dicitura d'uso;
- assegnare a ogni ingrediente una categoria di acquisto (cioè "a quale fornitore lo chiedo") e un'unità di misura
  coerente;
- evitare duplicati quando più persone inseriscono lo stesso prodotto con nomi diversi.

Non contiene marchi, prodotti confezionati specifici, prezzi, codici a barre, valori nutrizionali, **né dati su
allergeni o sicurezza alimentare**: sono scelte volute del progetto. Per quelle informazioni servono le schede
tecniche dei prodotti realmente acquistati.

## File

| File | Contenuto |
|---|---|
| `ingredienti.csv` | **I dati**: la fonte da modificare. |
| `ingredienti.json` | Export JSON, generato dal CSV. Non va modificato a mano. |
| `LICENSE` | Testo ufficiale della CC0 1.0 Universal. |
| `validate.py` | Validazione e generazione del JSON. Solo libreria standard di Python 3.10+. |
| `CONTRIBUTING.md` | Regole di qualità e processo per contribuire. |
| `CHANGELOG.md` | Storia delle versioni. |

**La fonte dei dati è `ingredienti.csv`.** Nel repository di Brigata è una copia identica del catalogo usato
dall'app (`backend/apps/catalog/data/catalogo_ingredienti.csv`): la CI lo verifica e `validate.py --export` la
riallinea. Le proposte accolte nel repository pubblico vengono riportate nel catalogo dell'app a ogni versione.

## Schema dei campi

CSV in UTF-8 senza BOM, separatore `;`, fine riga LF, prima riga di intestazione. Colonne, in quest'ordine:

| Campo | Tipo | Obbligatorio | Descrizione |
|---|---|---|---|
| `codice` | testo | sì | Identificatore stabile `ING-0001`, `ING-0002`, ... Progressivo, senza buchi. Non si riusa e non si rinumera mai. |
| `nome` | testo | sì | Nome canonico, in italiano, con la sola iniziale maiuscola (salvo nomi propri e sigle DOP/IGP). |
| `categoria` | testo | sì | Una delle 11 categorie sotto. |
| `sinonimi` | testo | no | Altri modi di chiamare lo stesso ingrediente, separati da `\|`. Può essere vuoto. |
| `unita_predefinita` | testo | sì | `g`, `ml` o `pz`. |

Nel JSON ogni voce ha gli stessi campi, ma `sinonimi` è un elenco; in testa al file ci sono `versione`, `categorie`,
`unita` e `numero_voci`:

```json
{
  "codice": "ING-0019",
  "nome": "Rucola",
  "categoria": "Frutta e verdura",
  "sinonimi": ["rughetta", "ruchetta", "rucola selvatica"],
  "unita_predefinita": "g"
}
```

### Categorie

Sono le categorie fornitore di Brigata e rispondono alla domanda "da chi lo compro?":

| Categoria | Cosa contiene |
|---|---|
| Frutta e verdura | ortaggi, frutta, erbe aromatiche fresche, funghi e tartufi |
| Carne | bovino, vitello, maiale, agnello, pollame, selvaggina, frattaglie |
| Salumi e insaccati | crudi, cotti, stagionati, lardo, cotechino |
| Pesce | pesce, molluschi e crostacei freschi o conservati sotto sale/marinati, uova di pesce |
| Surgelati | tutto ciò che si compra congelato, compresi gelati e semilavorati |
| Latticini e uova | latte, panna, burro, yogurt, formaggi, uova |
| Panificati | pane, focacce, piadine, basi per pizza |
| Pasticceria | dolci, semilavorati di pasticceria, glasse, canditi pronti, cioccolatini |
| Dispensa e prodotti secchi | farine, cereali, paste e riso, legumi, conserve, oli, aceti, salse, spezie, zuccheri, frutta secca, bevande e alcolici da cucina |
| Materiali di consumo e igiene | monouso, imballaggi, detergenti, carta (sempre `pz`) |
| Altro | monoporzioni per colazione e buffet, ghiaccio |

### Unità

| Unità | Quando |
|---|---|
| `g` | solidi e semisolidi (la quantità si indica in grammi; `kg` si ricava) |
| `ml` | liquidi (`l` si ricava) |
| `pz` | cose che si contano: uova, panini, vaniglia in baccello, materiali di consumo |

Si usa l'unità in cui la cucina ragiona di solito, non quella di vendita. L'unità è un suggerimento: una struttura può
sempre sceglierne un'altra per i propri ingredienti.

## Convenzioni

**Nomi**

- Ingredienti generici da ordinare, mai marchi: "Mozzarella fior di latte", non il nome di un caseificio.
- Singolare per i prodotti "a unità" (Carota), plurale quando l'uso lo richiede (Capperi, Vongole, Spinaci freschi).
- Solo l'iniziale maiuscola; restano maiuscoli i nomi propri e le denominazioni (Parmigiano Reggiano, Pane di
  Altamura, Radicchio di Treviso).
- Il nome distingue ciò che in acquisto fa differenza (Farina 00 per pizza, Farina 00 per dolci), non le varietà
  irrilevanti.

**Sinonimi**

- Plurali e singolari utili alla ricerca, varianti ortografiche (paprika/paprica), regionalismi (rucola/rughetta),
  diciture d'uso in cucina e denominazioni di origine (DOP, IGP).
- In minuscolo, tranne i nomi propri. Niente marchi, niente descrizioni lunghe.
- **Nessun termine può comparire in due voci diverse.** Il confronto avviene dopo la normalizzazione (minuscole,
  senza accenti né punteggiatura): "Crêpes" e "crepes" sono lo stesso termine. Un termine ambiguo, come "pomodoro" da
  solo, non si usa come sinonimo di nessuna voce.

**Codici**

- Le voci nuove si aggiungono in fondo con il numero successivo. Un codice esistente non cambia mai; una voce
  sbagliata si corregge, non si elimina e riassegna.

## Come usarlo

Leggere il JSON:

```python
import json

with open("ingredienti.json", encoding="utf-8") as f:
    dataset = json.load(f)

for voce in dataset["ingredienti"]:
    print(voce["codice"], voce["nome"], voce["sinonimi"])
```

Leggere il CSV:

```python
import csv

with open("ingredienti.csv", encoding="utf-8", newline="") as f:
    voci = list(csv.DictReader(f, delimiter=";"))
    sinonimi = voci[18]["sinonimi"].split("|")
```

Ricerca semplice: si normalizza ciò che scrive l'utente (minuscole, senza accenti) e lo si confronta con nome e
sinonimi normalizzati; poiché nessun termine appartiene a due voci, il risultato è privo di ambiguità. L'applicazione
Brigata usa la stessa regola (`apps/core/text.py`).

Validare ed esportare:

```bash
python3 validate.py            # controlla CSV e verifica che il JSON sia aggiornato
python3 validate.py --export   # rigenera ingredienti.json dal CSV
```

Il comando esce con codice 1 se qualcosa non va, così può girare in CI.

## Come contribuire

Vedi [CONTRIBUTING.md](CONTRIBUTING.md). In breve:

- **Proporre una voce nuova**: aprire una proposta (o una pull request) con nome, categoria, unità e sinonimi.
- **Correggere un sinonimo, un nome o una categoria**: indicare la voce (`codice`) e cosa cambia, e perché.
- Ogni modifica passa da `validate.py` e aggiorna `ingredienti.json` e `CHANGELOG.md`.

## Provenienza e limiti

- Compilazione originale a cura del progetto Brigata. Non sono stati copiati elenchi da cataloghi di fornitori, siti o
  libri protetti. Per l'analisi delle fonti esterne vedi
  [`docs/fonti-dati.md`](https://github.com/lucaruboni/brigata/blob/main/docs/fonti-dati.md) nel repository Brigata.
- La copertura è ampia ma non esaustiva: mancano prodotti molto locali o rari. È il motivo per cui si accettano
  proposte.
- Alcuni sinonimi regionali e diciture d'uso possono essere imprecisi o non universali: segnalarli.
- I dati inseriti dagli utenti di Brigata nelle proprie strutture non entrano mai automaticamente nel dataset.

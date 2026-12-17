# Riempire Brigata con i file CSV (prodotti e ricette)

Un file CSV è un foglio di calcolo salvato in un formato semplice: una riga per voce, le colonne separate da
punto e virgola. Si compila con Excel, LibreOffice Calc o Google Fogli. Con due file si caricano in pochi minuti
centinaia di prodotti e di ricette, invece di inserirli uno per uno.

Brigata accetta due file:

| File | Dove si carica | Cosa contiene |
|---|---|---|
| **Prodotti** | Fornitori → **Importa dal foglio** | i prodotti di ogni fornitore (e crea i fornitori che mancano) |
| **Ricette** | Ricette → **Ricettario** → **Importa da CSV** | le ricette con ingredienti, quantità, procedimento, preparazioni di base |

Ordine consigliato: **prima i prodotti, poi le ricette**. Gli ingredienti creati con i prodotti vengono
riconosciuti nelle ricette.

## 1. Regole valide per entrambi i file

- **Parti sempre dal modello**: scaricalo dalla stessa pagina in cui carichi il file (**Scarica il modello
  Excel** per i prodotti, **Modello CSV** per le ricette). Ha già le intestazioni giuste e qualche riga
  d'esempio da cancellare o sostituire.
- **Non rinominare le intestazioni** della prima riga. Maiuscole, accenti e spazi non contano («unità acquisto»
  va bene come «unita_acquisto»), ma il nome deve essere quello. L'ordine delle colonne invece è libero, e le
  colonne facoltative che non usi si possono togliere.
- **Salvataggio**: in Excel scegli *File → Salva con nome → CSV (delimitato dal separatore di elenco)* oppure
  *CSV UTF-8*. In LibreOffice: *Salva con nome → Testo CSV*, separatore **;**, set di caratteri **UTF-8**.
  In Google Fogli: *File → Scarica → Valori separati da virgola*. Vanno bene `;`, `,` e la tabulazione.
- **Numeri**: la virgola decimale va bene (`1,5`), anche con i punti delle migliaia (`1.250,5`). Non serve il
  simbolo €.
- **Unità ammesse**: `g`, `kg`, `ml`, `l`, `pz` (vanno bene anche `gr`, `grammi`, `lt`, `litri`, `chili`,
  `pezzi`). Nelle ricette anche `dose` (vedi §3).
- **Prima di salvare, l'app mostra sempre un'anteprima**: righe riconosciute, ingredienti nuovi, errori con il
  numero di riga. Le righe con errori non vengono salvate: correggi il file e ricaricalo. Ricaricare lo stesso file
  non crea doppioni: i prodotti già presenti sono segnalati e saltati, le ricette esistenti vengono aggiornate (una
  nuova versione solo se qualcosa è cambiato).
- **Limiti**: 2 MB per file; prodotti fino a 2000 righe e 50 fornitori nuovi per file.

## 2. File dei prodotti

Una riga per **prodotto che compri**, cioè la confezione che arriva in cucina: «Burro 82% panetto da 1 kg», non
solo «burro».

| Colonna | Obbligatoria | Cosa scrivere | Esempio |
|---|---|---|---|
| `fornitore` | sì* | nome del fornitore; se non esiste viene creato | Latteria Esempio |
| `ingrediente` | sì** | l'ingrediente usato nelle ricette | Burro |
| `nome_commerciale` | sì** | il nome come in fattura | Burro 82% panetto |
| `contenuto` | **sì** | quanto contiene una confezione | 1 |
| `unita` | **sì** | unità del contenuto: g, kg, ml, l, pz | kg |
| `unita_acquisto` | no | come lo ordini | cartone da 10 |
| `multiplo` | no | si ordina solo a multipli di… (predefinito 1) | 10 |
| `codice` | no | codice articolo del fornitore | BR-082 |
| `categoria` | no | reparto dell'ingrediente, se viene creato nuovo | Latticini e uova |
| `prezzo` | no | prezzo | 9,80 |
| `base_prezzo` | no | a cosa si riferisce il prezzo: `unita` (la confezione, predefinito), `kg`, `l`, `pz` | kg |
| `note` | no | qualsiasi annotazione | consegna in frigo |

\* In alternativa si sceglie il fornitore nella pagina prima di caricare, e vale per tutte le righe senza fornitore.
\*\* Basta uno dei due; meglio entrambi.

Categorie già pronte: Frutta e verdura, Carne, Salumi e insaccati, Pesce, Surgelati, Latticini e uova,
Panificati, Pasticceria, Dispensa e prodotti secchi, Materiali di consumo e igiene, Altro.

Esempio (dati inventati):

```csv
fornitore;ingrediente;nome_commerciale;contenuto;unita;unita_acquisto;multiplo;prezzo;base_prezzo
Latteria Esempio;Panna fresca;Panna 35% brick;1;l;brick;1;3,20;unita
Latteria Esempio;Burro;Burro 82% panetto;1;kg;cartone da 10;10;9,80;kg
Molino Esempio;Farina 00;Farina 00 W260;25;kg;sacco;1;18,50;unita
Ortofrutta Esempio;Limoni;Limoni non trattati;1;kg;cassetta da 5 kg;5;;
Ortofrutta Esempio;Uova;Uova fresche categoria A;30;pz;plateau;1;7,50;unita
```

Consigli:

- **Dove trovare i dati**: fatture e bolle degli ultimi mesi sono la fonte più rapida e affidabile.
- **Stesso ingrediente da due fornitori**: due righe con lo stesso `ingrediente` e fornitori diversi. Il primo
  diventa il **preferito**; si cambia nella scheda dell'ingrediente.
- **Prodotti sgocciolati** (tonno, olive): il peso sgocciolato si indica poi nella scheda del prodotto.
- **Giorni di consegna**: il file non li contiene. Dopo il caricamento apri ogni fornitore e indica giorni di
  consegna, anticipo d'ordine e orario limite.

## 3. File delle ricette

Una riga per **ingrediente** di ogni ricetta. Il nome della ricetta si ripete su tutte le sue righe; i dati della
ricetta (categoria, porzioni, procedimento…) si scrivono **solo nella prima riga** di quella ricetta.

| Colonna | Obbligatoria | Cosa scrivere | Esempio |
|---|---|---|---|
| `ricetta` | **sì** | nome della ricetta, uguale su tutte le sue righe | Crostata alla confettura |
| `categoria` | no (1ª riga) | antipasto, primo, secondo, contorno, dessert, altro (vanno bene anche «dolci», «primi»…) | dessert |
| `porzioni` | no (1ª riga) | per quante porzioni è la dose: **conta molto** | 8 |
| `base` | no (1ª riga) | `si` se è una preparazione di base (frolla, crema…) | si |
| `resa` | no (1ª riga) | solo per le basi: quanto pesa o misura una dose pronta | 1000 |
| `unita_resa` | no (1ª riga) | unità della resa | g |
| `riga` | **sì** | l'ingrediente, oppure il nome di una base | Farina 00 |
| `quantita` | sì, o una `nota` | quantità per la dose della ricetta | 500 |
| `unita` | con la quantità | g, kg, ml, l, pz, oppure `dose` per una base | g |
| `netto_lordo` | no | `netto` (pulito, predefinito) o `lordo` (come acquistato) | netto |
| `nota` | no | nota della riga; senza quantità scrivi qui «q.b.», «un pizzico» | freddo di frigo |
| `procedimento` | no | il procedimento, anche lungo; se lo scrivi su più righe della stessa ricetta, ogni cella diventa un paragrafo | Stendere la frolla… |
| `porzioni_teglia` | no (1ª riga) | per il buffet: porzioni in una teglia | 12 |
| `etichetta_teglia` | no (1ª riga) | per il buffet: tipo di teglia (max 20 caratteri) | GN 1/1 |

Esempio completo (dati inventati): una base e una ricetta che la usa.

```csv
ricetta;categoria;porzioni;base;resa;unita_resa;riga;quantita;unita;netto_lordo;nota;procedimento
Pasta frolla;dessert;1;si;1000;g;Farina 00;500;g;netto;;Impastare burro freddo, farina e zucchero, aggiungere le uova, riposare 30 minuti.
Pasta frolla;;;;;;Burro;250;g;netto;freddo di frigo;
Pasta frolla;;;;;;Zucchero;200;g;;;
Pasta frolla;;;;;;Uova;2;pz;;;
Pasta frolla;;;;;;Sale;;;;q.b.;
Crostata alla confettura;dessert;8;;;;Pasta frolla;400;g;;;Stendere la frolla in una teglia da 24 cm, farcire, cuocere a 180° per 35 minuti.
Crostata alla confettura;;;;;;Confettura di albicocche;300;g;;;
```

### Preparazioni di base (sotto-ricette)

- Una base è una ricetta normale con `base` = `si`: Pasta frolla, Crema pasticcera, Pan di Spagna…
- Per usarla in un'altra ricetta scrivi il **nome della base** nella colonna `riga`. Va bene se la base è nello
  stesso file (anche più in basso) o se è già nell'app.
- Due modi di indicare quanta base serve:
  - **a peso**: `400` `g` di Pasta frolla. In questo caso la base deve avere la `resa` (quanto pesa una dose
    pronta). Se manca, l'app la calcola sommando gli ingredienti, ma solo se sono tutti in grammi o tutti in
    litri;
  - **a dosi**: `1` `dose` di Pasta frolla (oppure `0,5` dose).
- Una base può contenere altre basi, fino a 5 livelli. Una ricetta non può contenere sé stessa.

### Errori più comuni

| Problema | Cosa succede | Come si corregge |
|---|---|---|
| `porzioni` vuote | l'app usa 1 porzione e le quantità da ordinare escono sbagliate | scrivi per quante porzioni è la dose |
| nome della ricetta diverso tra le righe («Crostata» / «Crostata di frutta») | diventano due ricette | copia e incolla il nome (maiuscole, accenti e spazi in più non contano) |
| quantità e unità in una colonna sola («500 g») | errore sulla riga | 500 in `quantita`, g in `unita` |
| uova o frutta in `pz` | le quantità vanno bene, ma per ordinarle a peso serve il peso di un pezzo | indicalo nella scheda dell'ingrediente |
| base usata a grammi senza `resa` | avviso: quella riga non entra nel calcolo | aggiungi `resa` e `unita_resa` alla base |

## 4. Se il ricettario è già in Word

Non serve riscriverlo in CSV: Ricette → **Ricettario** → **Importa da Word** legge un documento con una ricetta
per pagina (titolo, ingredienti tipo «Gr 250 di zucchero», procedimento, foto) e mostra un'anteprima prima di
salvare. Il CSV conviene per le ricette nuove o tenute in un foglio di calcolo.

## 5. Se preferisci la carta

Accanto a ogni modello c'è il **Foglio da stampare**: si compila a penna e chi lo trascrive al computer segue le
stesse colonne di questa guida.

# Guida rapida per lo chef

Brigata ti aiuta a decidere **cosa ordinare** partendo dal menu. Non invia nulla da sola ai fornitori:
l'ultima parola è sempre tua. I nomi dei pulsanti possono cambiare leggermente; le schermate sono:
**Pianifica, Ordini, Ricette, Ingredienti, Fornitori, Scorte, Impostazioni, Installa l'app**.

## 1. Primo accesso

1. Apri l'indirizzo che ti ha dato l'amministratore e scegli **Registrati** (email e password).
2. Se hai dimenticato la password usa **Password dimenticata**: ricevi un'email con un link.
3. Crea la tua struttura (es. "Hotel Bella Vista") oppure chiedi all'amministratore di aggiungerti alla sua.

## 2. Prova con la demo

Se vuoi guardare prima di inserire i tuoi dati, scegli **Prova la demo**. Si crea una struttura di prova,
con la scritta "demo" e dati inventati. Puoi modificare tutto senza conseguenze: **non tocca la tua struttura vera**.
La demo comprende anche una **colazione a buffet** (domani, modalità «Solo buffet»): quote dei piatti, un minimo in
esposizione, banchi, grammi a testa per i dessert e teglie, con le opzioni buffet già accese nelle impostazioni.

## 3. Onboarding: rapido o completo

- **Rapido** (pochi minuti): nome, servizi (colazione, pranzo, cena), coperti abituali, margine. Il resto lo
  completi dopo; l'app ti avvisa di cosa manca.
- **Completo**: aggiungi anche fornitori, ingredienti e prime ricette.

Puoi fermarti quando vuoi: quello che hai salvato resta, e riparti dal punto in cui eri.

## 4. Prepara le basi

1. **Fornitori**: nome, giorni di consegna, quanti giorni prima devi ordinare, orario limite, ordine minimo.
2. **Ingredienti**: cerca nel catalogo (la ricerca ignora maiuscole e accenti: "rucola" trova anche "rughetta")
   e aggiungi. Per ogni ingrediente puoi indicare la **resa** (quanto è utilizzabile del prodotto acquistato)
   e, se serve, le equivalenze (grammi per pezzo, densità). Senza equivalenze l'app **non converte** da
   grammi a litri o a pezzi.
3. **Prodotti**: per ogni ingrediente indica il prodotto del fornitore (per esempio "panna da 1 l"). Se hai un
   listino, puoi caricarlo da file CSV (come prepararlo: [guida ai CSV](guida-csv.md)).
4. **Ricette**: ingredienti e quantità per un certo numero di porzioni. Se una quantità è solo indicativa, segnalalo.
   Quando cambi una ricetta si crea una **nuova versione**: i servizi passati e gli ordini confermati non cambiano.

## 5. Comporre il menu (Pianifica)

- **Menu ciclico**: crei un ciclo (1 giorno, settimana, 8 o 15 giorni, personalizzato) e lo applichi a un
  periodo. L'app mette per ogni data i piatti giusti, anche attraverso mesi e anni.
- **Ciclo guidato**: da «Menu ciclici» → «Nuovo ciclo guidato», in 4 passi. 1) nome, durata, giorno 1 e servizi;
  2) portate: quanti piatti a scelta ci sono di solito in un servizio (con «−» e «+») e, se servono, i piatti uguali
  tutti i giorni (per esempio le insalate del buffet); 3) giorni: un giorno per volta, scrivi i nomi (Invio passa alla
  casella dopo; «Copia da…» riempie le caselle vuote da un altro giorno; puoi anche incollare un menu già scritto, una
  riga per piatto); 4) controllo. Il ciclo si salva a ogni cambio di giorno e diventa attivo solo con «Fine»: se ti
  fermi a metà lo ritrovi in «Menu ciclici» come «da finire». Un nome che non è nel ricettario resta «nuovo» e alla
  fine si crea la ricetta con il solo nome (gli ingredienti li scrivi poi, in «Ricette»: finché mancano la lista della
  spesa non li conta). Le alternative di una portata senza percentuale ricevono quote uguali (es. 34/33/33), da
  correggere nel dettaglio del ciclo. Su un ciclo esistente «Compila velocemente» usa la stessa pagina dei giorni.
- **Eccezioni**: se un giorno vuoi qualcosa di diverso, modificalo: diventa un'eccezione e il ciclo resta com'è.
- Cambiare il ciclo **dopo** non modifica i giorni già creati. Per rigenerarli devi dirlo tu.
- **Pianifica il servizio** (percorso guidato): in un giorno vuoto tocca «Pianifica il servizio». Scegli data e coperti,
  poi il menu dal ciclo (compila tutto da solo), da un altro giorno o da zero, infine controlli i piatti per portata.
- **Menu da stampare**: dal riepilogo del percorso, da «Menu da stampare» nel giorno o dopo aver applicato un ciclo
  ottieni il menu per gli ospiti (stampa o PDF). Titolo, alternative e note a piè di pagina si scrivono in
  Impostazioni; i segni accanto ai piatti (es. `*`, `V`) li scegli tu nella ricetta.

## 6. Coperti e porzioni

Per ogni servizio inserisci i **coperti**. Quando ci sono piatti alternativi (due secondi) scegli come stimare le porzioni:

- **Stima**: dividi i coperti con le percentuali. Esempio: 100 coperti, filetto 60% e pesce 40% → **60 e 40** porzioni
  (non 100 e 100).
- **Confermato**: scrivi tu le porzioni di ogni piatto, man mano che gli ospiti scelgono.
- **Misto**: parte è già confermata, il resto si stima. Esempio: 100 coperti, 30 già scelti (20 filetti, 10 pesci);
  restano 70, divisi 60/40 → 42 e 28. Totale: **62 filetti e 38 pesci**. Il 60/40 si applica solo ai 70 che
  mancano, non a tutti i 100.

- **Buffet**: se un piatto è a buffet (contorni, antipasti, dessert) scegli «Buffet» al posto di «Alternativa» o
  «Servito a tutti» e indica la **quota ospiti**: la percentuale dei partecipanti che ne prende una porzione.
  Esempio: 80 coperti, quota 50% → **40 porzioni**. Le quote dei piatti a buffet sono indipendenti (quattro contorni
  al 50% fanno due porzioni a testa); se lasci la quota vuota le porzioni sono ripartite in parti uguali fra i piatti a
  buffet della portata (3 contorni → 27 porzioni ciascuno su 80 coperti) e l'app lo segnala. Il buffet è sempre una
  stima, anche nel servizio a «Scelta anticipata»: non chiede quantità confermate. Se tutto il servizio è un buffet
  scegli la modalità **Solo buffet** (in «Calcolo e note»): ogni piatto mostra solo la quota.

- **Opzioni buffet** (Impostazioni → Buffet, ognuna si accende solo se ti serve):
  - *Minimo in esposizione*: per un piatto a buffet indichi le porzioni che devono esserci almeno; il calcolo non
    scende sotto (8 porzioni + margine = 9, minimo 30 → **30**).
  - *Grammi a testa*: per una portata indichi i grammi per ospite (es. 150 g di contorni); le porzioni si calcolano dal
    peso della porzione scritto nella ricetta (le righe in g/kg). Se il peso non si può calcolare, vale la quota.
  - *Avanzi e quota proposta*: a servizio finito scrivi le porzioni avanzate. L'app propone la quota dei servizi
    successivi (media degli ultimi 5): la vedi nel piatto con «Usa»; **non cambia mai nulla da sola**.
  - *Banchi e teglie*: assegni un banco a ogni piatto, indichi nella ricetta quante porzioni stanno in una teglia
    e da Pianifica apri la scheda **Produzione buffet** (banco → piatto → porzioni, teglie, peso) da stampare o
    scaricare in PDF. Non riporta indicazioni sugli allergeni.
  Se la modalità predefinita è «Solo buffet» i piatti nuovi nascono a buffet e restano solo i campi del buffet.

Il **margine** (es. 10%) aumenta le porzioni per prudenza e arrotonda per eccesso: 40 porzioni con margine 10% → **44**.

## 7. Leggere i fabbisogni

Nella schermata Pianifica (o Ordini) scegli il periodo e guarda l'elenco per ingrediente. Per ogni riga vedi:

- **Quanto serve**, quanto è già disponibile, quanto è in arrivo, **quanto da acquistare** e quante confezioni.
- **Eccedenza**: ciò che avanza dalle confezioni e coprirà i servizi successivi.

Premi **"Perché questa quantità?"** per vedere il conto passo-passo. Esempio con 40 filetti al pepe verde e margine 10%:
40 porzioni + 10% = 44 → filetto 100 g × 44 = **4,4 kg**; con resa 80% servono **5,5 kg** acquistati;
panna 50 ml × 44 = 2,2 l; se hai già 0,3 l da acquistare restano 1,9 l → 2 confezioni da 1 l, avanzano 0,1 l.

Gli **avvisi** (triangolo giallo) spiegano cosa manca: ingrediente senza prodotto, unità non convertibili,
scorta sconosciuta, termine d'ordine superato. Una riga con un avviso grave può essere **non ordinabile**
finché non la sistemi: l'app non inventa conversioni.

## 8. Ordini

**Prepara gli ordini** (in Ordini, pensato per il telefono) ti porta dal menu al messaggio per il fornitore in quattro
passi. Se esci a metà, la volta dopo trovi **Riprendi**.

1. **Per quali giorni?** Un tocco: prossimi 3 giorni, oggi, settimana prossima o altri giorni.
2. **Cosa comprare**: la spesa senza fornitori. Se una cosa c'è già, tocca **Non serve** (o scorri la riga a sinistra).
   In alto l'app dice cosa manca: servizi senza coperti, piatti senza ingredienti, prodotti senza fornitore. In fondo
   puoi copiare la lista e chiedere le offerte.
3. **Da chi compro**: ogni voce mostra il fornitore e il prezzo. Se un altro costa meno c'è scritto, e **Prendi** lo
   sceglie; tocca la riga per vedere tutti i prodotti. «Tutti da…» sposta un'intera categoria, **Non lo ordino** è per ciò
   che compri altrove. Le scelte valgono per questo giro, salvo «Ricorda queste scelte per la prossima volta».
4. **Controlla e invia**: un fornitore per volta, con **−** e **+** per correggere e **Togli** (o scorri) per una riga.
   **Conferma e invia** prepara il messaggio:
   - **Apri WhatsApp** apre la chat del fornitore con l'ordine già scritto: devi solo premere invia;
   - **Manda il PDF** apre la condivisione del telefono con il PDF dell'ordine (da computer il PDF si scarica).

   Se il numero manca, lo scrivi lì una volta (o lo prendi dalla rubrica, dove il telefono lo permette) e resta nella
   scheda del fornitore. Quando torni, Brigata chiede «Hai inviato l'ordine?»: solo il tuo **Sì, inviato** lo segna.

WhatsApp non permette di allegare un file al messaggio già scritto: per mandare anche il PDF servono due tocchi, prima
uno e poi l'altro.

**Da sapere sugli ordini**

- Nascono come **bozze**, una per fornitore e data di consegna. Le quantità corrette a mano restano anche se rifai il
  calcolo; se i menu non le chiedono più, l'app te lo dice.
- Nel dettaglio dell'ordine puoi aggiungere righe a mano (anche pellicola o guanti) e note per il fornitore.
- **Confermando**, l'app salva una **fotografia** dell'ordine: se poi cambi ricette o coperti l'ordine non cambia, e
  **Differenze** mostra cosa sarebbe diverso adesso.
- Ci sono anche il testo da copiare, l'esportazione CSV e la stampa. Brigata non manda nulla da sola.
- **Ricezione**: quando arriva la merce, apri l'ordine e scrivi le confezioni ricevute. Anche solo una parte:
  l'ordine diventa "ricevuto parziale". La merce ricevuta entra nelle scorte e non viene contata due volte.

Una **bozza** non conta come merce in arrivo: solo gli ordini confermati o inviati riducono il fabbisogno.

## 9. Scorte

In **Scorte** registra quanto hai davvero in magazzino (conteggio). Regola importante:

- **Nessun conteggio = scorta sconosciuta**, non zero. L'app lo segnala con un avviso e parte da zero in modo prudente.
- **Conteggio = 0** significa "so che non ce n'è".

Se la stessa merce serve a due servizi, viene usata una volta sola, dal primo servizio in ordine di tempo.

## 10. Se la rete cade

- Le modifiche si salvano **solo con la connessione**. Se il salvataggio fallisce vedi un messaggio di errore e
  **non** compare "salvato": non uscire dalla schermata, riprova quando torna la rete.
- Se ricarichi la pagina, trovi i dati già salvati sul server. Quello che non è stato salvato va reinserito.
- Se l'app installata mostra dati già visti in assenza di rete, possono essere non aggiornati: prima di ordinare
  riconnettiti e controlla.
- Se tocchi due volte "Conferma" o "Registra ricezione" con rete lenta, l'app evita i duplicati.

## 10-bis. Il mio ricettario (se cambi albergo)

Le ricette sono tue, i fornitori sono dell'albergo. Dal nome della struttura in alto scegli **«Crea il mio
ricettario»**: è uno spazio solo tuo con Ricette, Ingredienti e Menu ciclici (niente fornitori, ordini o scorte).

- **Porta in un albergo**: in *Il mio ricettario* → Ricette, tocca **Seleziona**, scegli le ricette (o «Seleziona
  tutte»), poi **Porta in un albergo**. Vedi un'anteprima: le preparazioni di base usate si aggiungono da sole, gli
  ingredienti già presenti nell'albergo vengono riconosciuti (gli altri si creano, senza prodotti né prezzi) e, se esiste
  già una ricetta con lo stesso nome, scegli se usarla, aggiungere una nuova versione o creare una copia.
- **Salva nel mio ricettario**: lo stesso nel verso opposto, dalle Ricette di un albergo in cui sei amministratore o
  responsabile cucina. **Importa dal mio ricettario** dall'albergo fa il percorso inverso scegliendo le ricette lì.
- Le ricette copiate mostrano sotto il titolo una riga grigia «Copiata da … il …» (anche nello storico delle versioni).
- L'albergo riceve una **copia**: modificarla non cambia il tuo ricettario e viceversa. Se te ne vai, la copia resta
  all'albergo (puoi eliminarla prima, se sei amministratore o responsabile cucina).

## 11. Installare l'app e altre impostazioni

**Installa l'app** mostra come aggiungere Brigata alla schermata Home (dettagli in `docs/installazione-pwa.md`).
In **Impostazioni** trovi i dati della struttura (servizi, coperti abituali, margine predefinito), gli utenti
e l'esportazione di tutti i dati (solo amministratore).

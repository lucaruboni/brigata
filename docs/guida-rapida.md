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
   listino, puoi caricarlo da file CSV.
4. **Ricette**: ingredienti e quantità per un certo numero di porzioni. Se una quantità è solo indicativa, segnalalo.
   Quando cambi una ricetta si crea una **nuova versione**: i servizi passati e gli ordini confermati non cambiano.

## 5. Comporre il menu (Pianifica)

- **Menu ciclico**: crei un ciclo (1 giorno, settimana, 8 o 15 giorni, personalizzato) e lo applichi a un
  periodo. L'app mette per ogni data i piatti giusti, anche attraverso mesi e anni.
- **Eccezioni**: se un giorno vuoi qualcosa di diverso, modificalo: diventa un'eccezione e il ciclo resta com'è.
- Cambiare il ciclo **dopo** non modifica i giorni già creati. Per rigenerarli devi dirlo tu.

## 6. Coperti e porzioni

Per ogni servizio inserisci i **coperti**. Quando ci sono piatti alternativi (due secondi) scegli come stimare le porzioni:

- **Stima**: dividi i coperti con le percentuali. Esempio: 100 coperti, filetto 60% e pesce 40% → **60 e 40** porzioni
  (non 100 e 100).
- **Confermato**: scrivi tu le porzioni di ogni piatto, man mano che gli ospiti scelgono.
- **Misto**: parte è già confermata, il resto si stima. Esempio: 100 coperti, 30 già scelti (20 filetti, 10 pesci);
  restano 70, divisi 60/40 → 42 e 28. Totale: **62 filetti e 38 pesci**. Il 60/40 si applica solo ai 70 che
  mancano, non a tutti i 100.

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

1. In **Ordini** premi **Genera ordini** per il periodo: nascono delle **bozze**, una per fornitore e data di consegna.
2. Controlla e correggi le quantità: le tue modifiche sono ricordate anche se rigeneri. Puoi aggiungere righe a mano
   (anche materiali di consumo come pellicola o guanti).
3. **Conferma**: l'ordine diventa definitivo e l'app ne salva una **fotografia**. Se poi cambi ricette o coperti,
   l'ordine confermato non cambia; il pulsante **Differenze** ti mostra cosa sarebbe diverso adesso.
4. **Invio manuale**: usa "Copia testo" (per email o WhatsApp), l'esportazione CSV oppure la stampa/PDF.
   Poi segna l'ordine come **inviato**. Brigata non manda nulla da sola.
5. **Ricezione**: quando arriva la merce, apri l'ordine e scrivi le confezioni ricevute. Anche solo una parte:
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
- L'albergo riceve una **copia**: modificarla non cambia il tuo ricettario e viceversa. Se te ne vai, la copia resta
  all'albergo (puoi eliminarla prima, se sei amministratore o responsabile cucina).

## 11. Installare l'app e altre impostazioni

**Installa l'app** mostra come aggiungere Brigata alla schermata Home (dettagli in `docs/installazione-pwa.md`).
In **Impostazioni** trovi i dati della struttura (servizi, coperti abituali, margine predefinito), gli utenti
e l'esportazione di tutti i dati (solo amministratore).

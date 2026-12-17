# Storie utente e criteri di accettazione

Prodotto: Brigata, app open source per pianificare i menu e preparare gli ordini ai fornitori nelle cucine
professionali d'albergo. Regole di calcolo: `docs/calcolo-fabbisogni.md`. API: `docs/api-contratto.md`.
Formato dei criteri: **Dato** (contesto), **Quando** (azione), **Allora** (esito verificabile).

## 1. Personas

| Persona | Chi è | Cosa vuole | Cosa teme |
|---|---|---|---|
| **Chef / responsabile cucina** (`chef`) | Decide menu e ordini, usa telefono e PC, ha poco tempo tra un servizio e l'altro. | Sapere cosa ordinare e perché, senza fogli di calcolo; correggere in fretta le eccezioni. | Ordinare troppo o troppo poco; numeri che cambiano senza che lo sappia; perdere dati. |
| **Operatore** (`operatore`) | Cuoco/magazziniere. | Aggiornare coperti e porzioni confermate, contare le scorte, registrare le ricezioni. | Sbagliare e non poterlo vedere; non capire un avviso. |
| **Amministratore** (`admin`) | Direttore F&B o chi gestisce l'account. | Creare la struttura, invitare gli utenti, esportare i dati, tenere separate le strutture. | Che qualcuno veda dati di un'altra struttura; perdere l'ultimo amministratore. |

Ruoli: lettura per tutti; scrittura per `admin` e `chef`; l'`operatore` può aggiornare coperti, porzioni confermate,
scorte e ricezioni.

## 2. Flussi principali

1. **Onboarding**: *rapido* (nome struttura, servizi, coperti abituali, margine; poi si completa strada facendo),
   *completo* (anche categorie, fornitori, ingredienti, ricette di base) oppure **demo** (struttura dimostrativa
   separata con dati fittizi, riconoscibile e senza effetti sui dati reali). Salvataggio progressivo: si può
   interrompere e riprendere.
2. **Menu ciclico**: si compone un ciclo (giornaliero, settimanale, 8 giorni, 15 giorni, personalizzato) con piatti
   per giorno/servizio/portata; si applica a un intervallo di date, che genera i servizi. Le **eccezioni** (giorno
   modificato a mano) non toccano il ciclo; modificare il ciclo non cambia i servizi già generati.
3. **Porzioni** per servizio in tre modalità: *stima* (coperti × percentuali), *confermato* (quantità per piatto),
   *misto* (confermati + restanti ripartiti con le percentuali). Margine prudenziale per servizio.
4. **Fabbisogni**: il motore calcola per ingrediente lordo/netto, resa, scorte, arrivi, confezioni e costo,
   con avvisi e spiegazione ("Perché questa quantità?").
5. **Ordini**: genera bozze per fornitore e data di consegna, modifica le quantità, conferma (fotografia),
   invia manualmente (copia testo, CSV, stampa), registra le ricezioni (anche parziali).

## 3. Storie utente

### Onboarding e struttura

**US-01 Primo accesso e struttura.** Come amministratore voglio registrarmi e creare la struttura.
- Dato un utente registrato, quando crea una struttura "Hotel Bella Vista", allora è `admin` e la struttura ha le 11 categorie fornitore iniziali.

**US-02 Onboarding rapido/completo.** Come chef voglio iniziare in pochi minuti e poter riprendere dopo.
- Dato un onboarding a metà (passo 3 di 6), quando chiudo e riapro l'app, allora ritrovo il passo e i dati inseriti.
- Dato il percorso "rapido", quando termino, allora posso aprire Pianifica senza fornitori né ricette e vedo avvisi che indicano cosa manca.

**US-03 Demo.** Come chef voglio provare l'app senza rischiare dati veri.
- Dato che avvio la demo, quando guardo l'intestazione, allora la struttura è etichettata "demo" e contiene dati fittizi.
- Dati demo e struttura reale, quando modifico un dato nella demo, allora la struttura reale non cambia.

**US-04 Utenti e ruoli.** Come amministratore voglio aggiungere utenti con un ruolo.
- Dato che sono l'ultimo `admin`, quando provo a rimuovermi, allora l'operazione è rifiutata con messaggio chiaro.
- Dato un `operatore`, quando prova a modificare una ricetta, allora riceve un errore di permesso.

### Anagrafiche

**US-05 Catalogo e ingredienti.** Come chef voglio creare ingredienti partendo dal catalogo comune.
- Dato il catalogo, quando cerco "RÙCOLA" o "panna", allora trovo le voci ignorando maiuscole e accenti (anche per sinonimo, es. "rughetta").
- Quando aggiungo "Pomodori" e esiste "Pomodoro", allora vedo un avviso di possibile duplicato e **nessuna fusione automatica**; un nome normalizzato identico è rifiutato.
- Quando copio una voce dal catalogo, allora si crea un ingrediente privato della struttura (nome, categoria, sinonimi).

**US-06 Fornitori e prodotti.** Come chef voglio indicare fornitori, giorni di consegna e confezioni.
- Dato un fornitore con consegne lun/gio, anticipo 1 giorno e orario limite 11:00, quando genero gli ordini, allora data d'invio e consegna rispettano questi vincoli.
- Dato un prodotto "Panna 1 l", quando lo collego all'ingrediente "Panna da cucina", allora diventa il preferito se è il primo attivo.
- Dato un fornitore con prodotti o ordini, quando provo a eliminarlo, allora ricevo un messaggio che suggerisce di disattivarlo.

**US-07 Importazione CSV prodotti.** Come chef voglio caricare un listino da CSV.
- Quando carico un CSV con una riga errata in modalità anteprima, allora nulla viene importato e vedo numero di riga e motivo.

### Ricette

**US-08 Ricette versionate.** Come chef voglio modificare una ricetta senza cambiare il passato.
- Dato un piatto già pianificato con la versione 1, quando salvo una modifica, allora nasce la versione 2 e il piatto già pianificato resta sulla versione 1 salvo che scelga "applica ai servizi futuri".
- Quando scelgo "applica ai servizi futuri", allora cambiano solo i servizi con data ≥ oggi; servizi passati e ordini confermati restano invariati.

**US-09 Quantità indicative.** Come chef voglio segnare che le quantità di una ricetta sono indicative.
- Quando una ricetta è marcata "indicativa", allora i fabbisogni mostrano l'avviso `approximate_quantities`.

### Menu ciclici e servizi

**US-10 Ciclo di 8 o 15 giorni.** Come chef voglio un ciclo che attraversa settimane, mesi e anni.
- Dato un ciclo di 15 giorni iniziato il 2026-12-20, quando applico dal 2026-12-20 al 2027-02-10, allora ogni data riceve il giorno di ciclo corretto, anche oltre il cambio di mese e di anno.
- Dato un ciclo di 8 giorni, quando una data cade 8 giorni dopo l'inizio, allora ritorna al giorno 1.

**US-11 Eccezioni.** Come chef voglio cambiare un singolo giorno senza toccare il ciclo.
- Quando modifico i piatti del 2027-01-05, allora il servizio è marcato come eccezione e il ciclo non cambia.
- Quando riapplico il ciclo con "sostituisci non modificati", allora le eccezioni e i servizi con ordini confermati non vengono sovrascritti.

**US-12 Coperti e margine.** Come operatore voglio inserire i coperti e confermare le porzioni.
- Quando inserisco 100 coperti su un servizio, allora i partecipanti per portata sono 100 × partecipazione%.
- Dato un margine del 10% sul servizio, quando le porzioni di base sono 40, allora le porzioni pianificate sono 44 (arrotondamento per eccesso).

### Fabbisogni

**US-13 Fabbisogno spiegabile.** Come chef voglio capire da dove viene una quantità.
- Quando apro "Perché questa quantità?" su un ingrediente, allora vedo i servizi e i piatti che lo richiedono, quantità per porzione, porzioni di base e pianificate, resa, scorte, arrivi, confezioni ed eccedenza.

**US-14 Scorte.** Come operatore voglio registrare un conteggio.
- Dato un ingrediente senza conteggio, allora la disponibilità è "sconosciuta" (avviso `stock_unknown`), non zero.
- Dato un conteggio pari a 0, allora la scorta è "nota e nulla" e non compare l'avviso di scorta sconosciuta.

**US-15 Unità e conversioni.** Come chef voglio non ricevere numeri inventati.
- Vedi caso F.

### Ordini e ricezioni

**US-16 Generare le bozze.** Come chef voglio ottenere le bozze d'ordine dai fabbisogni.
- Quando genero gli ordini per un periodo, allora trovo una bozza per ogni coppia (fornitore, data di consegna), con le righe calcolate e il costo stimato (parziale se mancano prezzi).
- Quando rigenero, allora le righe che avevo modificato a mano mantengono la mia quantità e le righe manuali restano; gli ordini non in bozza non vengono toccati.
- Dato che lo stesso intento è inviato due volte (stessa `Idempotency-Key`), allora non nascono ordini duplicati.

**US-17 Conferma e invio manuale.** Come chef voglio confermare e inviare io l'ordine.
- Quando confermo una bozza, allora lo stato diventa `confermato` e viene salvata una fotografia delle righe e dei calcoli.
- Dato un ordine `inviato`, quando provo a riportarlo in bozza, allora è rifiutato.
- Quando uso "copia testo" o l'esportazione CSV, allora ottengo un testo/CSV con le righe e le quantità dell'ordine; l'invio al fornitore resta manuale.

**US-18 Ricezione.** Come operatore voglio registrare la merce arrivata.
- Dato un ordine `inviato` con 2 righe, quando registro 2 confezioni su una riga sola, allora l'ordine passa a `ricevuto_parziale`; quando completo, passa a `ricevuto`.
- Quando ripeto lo stesso salvataggio (rete instabile), allora la ricezione non è duplicata.

**US-19 Differenze.** Come chef voglio vedere cosa è cambiato rispetto a un ordine confermato. Vedi caso G.

**US-20 Materiali di consumo.** Come chef voglio ordinare anche articoli senza ricetta (pellicola, guanti).
- Quando aggiungo a una bozza una riga manuale con un prodotto senza ingrediente, allora è ordinabile e segnata come riga manuale.

### Sicurezza e affidabilità

**US-21 Isolamento tra strutture.** Vedi caso H.

**US-22 Dati persistenti e errori di rete.** Vedi caso L.

**US-23 Esportazione dati.** Come amministratore voglio scaricare tutti i dati della struttura.
- Quando richiedo l'esportazione, allora ottengo un file JSON completo della sola mia struttura.

**US-24 Installabilità.** Come chef voglio usare l'app dal telefono come un'app.
- Dato un browser supportato, quando seguo "Installa l'app", allora l'app si apre a schermo intero dall'icona; la guida spiega i passaggi per Android, iPhone/iPad e desktop (vedi `docs/installazione-pwa.md`).

## 4. Casi di accettazione obbligatori (A–L)

Ogni caso è un test automatico di accettazione (`@pytest.mark.acceptance`) e va riprodotto anche nella demo.

**A. Filetti al pepe verde (porzioni, ricetta, margine).**
Ricetta per persona (quantità indicative): filetto di manzo 100 g, pepe verde in salamoia 10 g, panna da cucina 50 ml, senape di Digione 10 g. Resa 100%, nessuna scorta.
- Dato un servizio con 40 filetti al pepe verde e margine 10%, quando calcolo il fabbisogno, allora le porzioni pianificate sono **44**, il filetto **4,4 kg**, il pepe verde **440 g**, la panna **2,2 l**, la senape **440 g**.

**B. Resa.**
- Dato un fabbisogno netto di 4,4 kg e resa 80%, quando calcolo il lordo, allora è **5,5 kg**.

**C. Scorte e confezioni.**
- Dato un fabbisogno di panna 2,2 l, disponibile 0,3 l, nessun arrivo, confezioni da 1 l, quando calcolo, allora da acquistare **1,9 l**, **2 confezioni**, eccedenza **0,1 l**.

**D. Alternative 60/40.**
- Dati 100 coperti e due secondi alternativi con 60% e 40%, quando calcolo le porzioni, allora sono **60 e 40** (non 100 per ciascuno).

**E. Modalità mista.**
- Dati 100 coperti, 30 porzioni confermate (20 filetti e 10 pesce) e restanti 70 ripartiti 60/40, quando calcolo, allora i totali prima del margine sono **62 filetti e 38 pesci** (20+42 e 10+28).

**F. Unità incompatibili.**
- Dati una ricetta in grammi e un prodotto in litri senza densità dichiarata, quando calcolo, allora compare l'avviso `incompatible_units`, **nessuna conversione è inventata**, la riga è **non ordinabile** e non genera righe d'ordine.

**G. Ordine confermato immutabile.**
- Dato un ordine confermato, quando modifico la ricetta o i coperti, allora le righe dell'ordine non cambiano e la funzione "differenze" mostra le quantità ordinate, quelle attuali e la differenza.

**H. Isolamento tra strutture.**
- Dati due strutture A e B, quando un utente di A richiede (GET/PATCH/DELETE) una risorsa di B usando il suo id, allora riceve **404** e nulla viene letto o modificato.

**I. Cicli e date.**
- Dato un ciclo di 8 o 15 giorni, quando lo applico su un intervallo che attraversa settimane, mesi e un cambio d'anno, allora ogni data ha il giorno di ciclo corretto.
- Quando cambio la data di inizio di un servizio o modifico una data, allora il modello del ciclo **non cambia** a meno di un'azione esplicita ("applica", "sostituisci").

**J. Stessa disponibilità, due servizi.**
- Dati pranzo e cena che richiedono lo stesso ingrediente e una disponibilità di 3 kg per un fabbisogno di 2 kg ciascuno, quando calcolo, allora la scorta è consumata una sola volta dal servizio che viene prima: da acquistare **1 kg** (non 0).

**K. Bozze, arrivi e ricezioni.**
- Dato un ordine in **bozza**, quando calcolo i fabbisogni, allora non riduce il fabbisogno; dopo la **conferma**, la quantità è un arrivo alla data di consegna.
- Dato un ordine ricevuto in parte, quando calcolo, allora la quantità ricevuta conta come **scorta** e la parte non ricevuta come arrivo: mai entrambe per la stessa merce.

**L. Persistenza ed errori di rete.**
- Dati dei dati salvati, quando ricarico la pagina, allora ritrovo gli stessi dati dal server.
- Quando salvo e la rete non risponde o il server restituisce un errore, allora l'app mostra un errore e **non** mostra "salvato"; i dati inseriti restano nel modulo per riprovare.

## 5. MVP

**Dentro l'MVP**
- Registrazione, strutture, ruoli (admin/chef/operatore), isolamento tra strutture, onboarding rapido/completo/demo.
- Catalogo comune (245 voci originali), ingredienti, fornitori (giorni di consegna, anticipo, orario limite), prodotti, import CSV prodotti.
- Ricette con versioni, quantità indicative, resa; menu ciclici (giornaliero/settimanale/8/15/personalizzato) con eccezioni.
- Servizi con coperti, partecipazione per portata, tre modalità di porzioni, margine.
- Motore di fabbisogni deterministico con spiegazione, avvisi, scorte, arrivi, confezioni, costi parziali.
- Bozze d'ordine per fornitore e consegna, conferma con fotografia, invio manuale (testo/CSV/stampa), ricezioni parziali, differenze.
- Esportazione dati, PWA installabile, salvataggi con errori chiari (nessun falso "salvato").

**Fuori dall'MVP**
- App native (iOS/Android).
- OCR di fatture e bolle.
- Invio automatico degli ordini ai fornitori (email/EDI/WhatsApp automatici).
- Integrazioni con gestionali e contabilità.
- Magazzino con lotti e scadenze.
- Previsioni basate su AI.
- Ottimizzazione automatica degli acquisti tra fornitori.
- Modifica completa offline con sincronizzazione (nell'MVP i salvataggi richiedono la rete).

## 6. Domande aperte per il team

- Lettura offline delle schermate già consultate: dentro o fuori MVP? La guida rapida assume "salvataggi solo con rete; eventuale consultazione di dati già caricati con avviso 'non aggiornati'".
- Licenza del catalogo CSV: stessa del repository (AGPL-3.0) o CC0?

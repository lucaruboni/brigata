# Installare Brigata come app (PWA)

Brigata è una **Progressive Web App**: un sito che si può installare sul telefono o sul computer e si apre a
schermo intero con la sua icona. Non passa da App Store o Google Play. Data di consultazione delle fonti:
**2026-12-09**. Requisito tecnico: indirizzo `https://`.

## Perché non serve uno store

- Un solo codice per Android, iPhone/iPad e computer; gli aggiornamenti arrivano subito, senza revisione dello store
  e senza che l'utente debba aggiornare nulla.
- Nessun account sviluppatore, nessuna approvazione, nessuna distribuzione separata: adatto a un progetto open source
  che ogni struttura può installare sul proprio server.
- Contro: meno visibilità (non si trova negli store) e alcune funzioni dipendono dal browser (vedi limiti).

## Android

**Chrome** (consigliato)
1. Apri l'indirizzo di Brigata.
2. Menu ⋮ → **Installa app** (o **Aggiungi a schermata Home**). In alcuni casi compare un invito in basso.
3. Conferma. L'icona compare nella Home e nel cassetto delle app.
Chrome, sui dispositivi con Google Mobile Services, crea una vera app installata (WebAPK); se non può, crea un
semplice collegamento che non aggiorna icona e dettagli e non usa le funzioni riservate alle app installate
(fonte: web.dev, <https://web.dev/learn/pwa/installation>).

**Samsung Internet**: menu → **Aggiungi pagina a** → **Schermata Home** (o l'icona di installazione nella barra
dell'indirizzo, se presente). Non ho potuto verificare i passaggi esatti sulla documentazione ufficiale Samsung
(pagina non raggiungibile): le etichette possono variare con la versione.

**Firefox per Android**: crea un collegamento alla Home, non una vera installazione (web.dev, stessa fonte).

## iPhone e iPad

1. Apri Brigata in **Safari**.
2. Tocca **Condividi** → **Aggiungi alla schermata Home**.
3. Dalla versione **iOS/iPadOS 16.4** anche altri browser possono offrire "Aggiungi alla schermata Home", se
   soddisfano i requisiti Apple (WebKit, 2023-02-16, <https://webkit.org/blog/13878/web-push-for-web-apps-on-ios-and-ipados/>).
4. Da **iOS 26** ogni sito aggiunto alla Home si apre come app web per impostazione predefinita, con l'interruttore
   "Apri come app web" per disattivarlo (heise, 2025-10-10, <https://heise.de/-10749652>). Su versioni precedenti l'app
   si apre a schermo intero se il sito lo richiede tramite manifest.
Dopo l'installazione, accedi di nuovo dall'icona: non dare per scontato che sessione e dati della scheda Safari
siano condivisi con l'app installata (non verificato con fonte primaria).

## Computer

- **Chrome / Edge** (Windows, macOS, Linux, ChromeOS): icona **Installa** nella barra dell'indirizzo oppure menu →
  **Trasmetti, salva e condividi** → **Installa pagina come app** (Google, <https://support.google.com/chrome/answer/9658361>).
- **Safari su macOS 14 Sonoma e successivi**: **File** → **Aggiungi al Dock** (MacRumors, 2023-06-14,
  <https://www.macrumors.com/2023/06/14/how-web-apps-work-macos-sonoma/>; supporto web push e badge, WebKit/WWDC23).
- **Firefox**: dalla versione 143, solo su Windows, "web app" installabili; non su macOS e Linux
  (Mozilla, <https://support.mozilla.org/kb/web-apps-firefox-windows>). Altrove usa Brigata come normale scheda.

## Limiti attuali (verificati su fonti, 2026-12-09)

| Tema | Stato | Fonte |
|---|---|---|
| Invito automatico all'installazione (`beforeinstallprompt`) | Funzione non standard, sperimentale, non disponibile su tutti i browser. Su Safari iOS/iPadOS **non c'è** un invito: l'utente aggiunge a mano dal menu Condividi. L'app mostra quindi in **Installa l'app** istruzioni manuali. | MDN <https://developer.mozilla.org/en-US/docs/Web/API/BeforeInstallPromptEvent>; web.dev <https://web.dev/learn/pwa/installation> |
| Web Push su iOS | Solo per app **aggiunte alla Home**, da iOS/iPadOS 16.4; il permesso va chiesto dopo un tocco dell'utente. Da iOS 18.4 anche Declarative Web Push per le app in Home. Brigata nell'MVP **non** usa notifiche push. | WebKit 2023-02-16; WebKit 2025-03-31 <https://webkit.org/blog/16574/webkit-features-in-safari-26-0/> (post Safari 18.4) |
| Pulizia dello storage (Safari nel browser) | Safari cancella lo storage di script (IndexedDB, localStorage, cache e service worker) di un sito dopo 7 giorni di uso di Safari senza interazione con quel sito. Le app aggiunte alla Home hanno un conteggio separato e WebKit non prevede che i loro dati di prima parte vengano cancellati. | WebKit, 2020-03-24 <https://webkit.org/blog/10218/full-third-party-cookie-blocking-and-more/> |
| Quote di archiviazione | Per origine fino al 60% dello spazio disco nel browser (15% in altre app); per tutte le origini 80% (20%). Per impostazione predefinita lo storage è "best effort" e può essere sgomberato (meno usato prima); `navigator.storage.persist()` lo chiede, con euristiche WebKit (es. app in Home). Lo storage è **per origine** (dominio). | WebKit, 2023-08-10 <https://webkit.org/blog/14403/updates-to-storage-policy/> |
| UE e iOS 17.4 | Apple aveva annunciato (2024-02) la rimozione delle app web in Home nell'UE con iOS 17.4, poi ha fatto marcia indietro l'1 marzo 2024: restano supportate, purché basate su WebKit. Non ho trovato fonti ufficiali successive che cambino questo stato; la pagina Apple su DMA e app nell'UE (consultata oggi) non ne parla. Verificare prima di una distribuzione importante. | MacRumors <https://www.macrumors.com/2024/03/01/apple-walks-back-decision-to-disable-eu-web-apps/> |
| Safari su macOS | Le app web si creano da File → Aggiungi al Dock (da Sonoma). Il vecchio testo web.dev che dice "Safari su macOS non supporta l'installazione" è superato su questo punto. | MacRumors 2023-06-14 |
| iOS: aspetto | Solo modalità `standalone` (nessun `minimal-ui`), badge e scorciatoie limitati nelle versioni descritte da web.dev; per iOS ≥16.4 il badge è disponibile per le app in Home. | web.dev; WebKit 2023-02-16 |

Conseguenza per Brigata: i dati vivono sul server; l'archiviazione del browser è solo cache. Quindi una pulizia dello
storage non fa perdere dati, al più richiede un nuovo accesso o un ricaricamento. I salvataggi richiedono la rete
(modifica completa offline fuori MVP).

## Quando avrebbe senso un contenitore nativo Android (TWA)

Una **Trusted Web Activity** è un'app Android che mostra il sito a schermo intero usando Chrome, verificata
con Digital Asset Links tra app e sito (Chrome 72 o successivo)
(<https://developer.chrome.com/docs/android/trusted-web-activity/overview>). L'app ospite non ha accesso diretto a
cookie e localStorage del sito.
Avrebbe senso se:
- servisse presenza su Google Play (ricerca, reputazione, installazione guidata) per molte strutture;
- una catena alberghiera volesse distribuire l'app su tablet/telefoni **gestiti** di cucina con strumenti MDM;
- servisse una funzione che il browser non offre.
Costi: account sviluppatore, firma, pubblicazione e manutenzione di un secondo canale; nessun beneficio su iOS.
Per l'MVP **non è necessaria** (valutazione di prodotto, non di una fonte).

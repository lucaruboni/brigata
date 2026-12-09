# 0005 — PWA "online-first"

**Decisione.** Nell'MVP ogni modifica richiede il server. Il service worker mette in cache solo l'app shell
(HTML, JS, CSS, icone) e **mai le risposte `/api/`**, che possono contenere dati della struttura. Senza rete:
banner di stato, pagina offline comprensibile, i form mantengono i dati inseriti e l'interfaccia mostra
"non salvato". Non compare mai un "salvato" senza risposta positiva del server. Le creazioni usano una
`Idempotency-Key`, così un nuovo tentativo non duplica.

**Rimandato.** La modifica completa offline richiede una coda locale, la sincronizzazione e la risoluzione
esplicita dei conflitti (ad esempio con `row_version`, già presente). La si progetterà come fase successiva.

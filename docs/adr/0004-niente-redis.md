# 0004 — Nessun Redis né coda di lavoro nell'MVP

**Contesto.** Il brief chiede Redis solo per un caso concreto.

**Valutazione.** Le sessioni stanno nel database. I calcoli del piano richiedono decine di millisecondi per
una struttura. Le email di recupero sono poche e sincrone. La protezione dai doppi clic usa una tabella
`IdempotencyRecord` con vincolo di unicità. Il throttling DRF usa la cache locale del processo: è un limite
per worker, accettabile come prima difesa.

**Decisione.** Niente Redis. Lo si introdurrà se emerge un caso reale: invio di email in coda, rate limiting
condiviso tra più istanze, notifiche. Fino ad allora non c'è un servizio in più da gestire, né un guasto da
prevedere.

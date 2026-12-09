# 0002 — Isolamento dei dati per struttura

**Decisione.** Ogni dato appartiene a una `Structure` (tenant). Le API dei dati stanno sotto `/api/s/<sid>/` e passano
da `apps/core/tenancy.py`:
- verifica dell'appartenenza; un non membro riceve **404**, non 403, così non si rivela che l'id esiste;
- queryset sempre filtrato per struttura; struttura impostata lato server alla creazione;
- chiavi esterne nel payload validate contro la struttura (`ScopedRelatedField`): un id di un'altra struttura
  vale come inesistente;
- ruoli: lettura per tutti i membri, scrittura per amministratore e responsabile cucina, eccezioni esplicite per
  l'operatore (coperti, quantità confermate, scorte, ricezioni).

**Verifica.** Test automatici di isolamento per ogni risorsa (caso H) e nel calcolo del piano.

**Alternative.** Schema PostgreSQL per tenant o row-level security: più forti ma più complessi da migrare e testare.
Si possono riconsiderare con molte strutture o requisiti più severi.

# 0006 — Ricette versionate e fotografia degli ordini

**Decisione.**
- Ogni modifica a ingredienti o quantità di una ricetta crea una nuova `RecipeVersion` immutabile. Ogni piatto
  di un servizio punta alla versione usata. Salvando una nuova versione si sceglie se aggiornare i servizi futuri;
  quelli passati restano invariati.
- Un menu ciclico è un modello. Applicarlo crea servizi su date reali indipendenti: modificare il ciclo non altera
  le date già generate, e una modifica su una data (eccezione) non altera il ciclo.
- Alla conferma, un ordine salva una **fotografia** (righe, quantità, dettagli di calcolo, versioni delle ricette)
  e diventa non modificabile. Se poi il fabbisogno cambia, il sistema mostra le **differenze** (`orders/{id}/diff/`)
  e può generare una nuova bozza per la parte mancante, ma non riscrive mai un ordine confermato o inviato.
- Concorrenza ottimistica con `row_version`: risposta 409 se i dati sono cambiati nel frattempo.

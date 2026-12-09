# Dati, conservazione e cancellazione

Questo documento descrive il comportamento del software. **Non è una dichiarazione di conformità legale.**
Chi installa e gestisce Brigata (il titolare del trattamento) resta responsabile delle proprie valutazioni,
ad esempio in materia di GDPR.

## Quali dati tratta Brigata

| Dato | Scopo | Note |
|---|---|---|
| Email, nome facoltativo e password degli utenti (hash PBKDF2 di Django) | accesso e recupero account | nessun altro dato personale degli utenti |
| Appartenenze e ruoli | autorizzazioni | |
| Dati della cucina: fornitori (con contatti facoltativi), ingredienti, prodotti, prezzi, ricette, menu, coperti, scorte, ordini | funzionamento del prodotto | i contatti dei fornitori sono dati aziendali inseriti dall'utente |
| Eventi di modifica (audit) | tracciabilità delle modifiche rilevanti | contengono utente, azione e oggetto; nessun dato degli ospiti |

**Ospiti**: Brigata usa solo **conteggi aggregati** (coperti, porzioni). Non chiede né memorizza nomi, camere o
altri dati degli ospiti, e non va usato per questo.

## Isolamento

Ogni struttura vede solo i propri dati (vedi [ADR 0002](adr/0002-isolamento-strutture.md)). Gli ingredienti
personalizzati restano privati della struttura e **non vengono mai pubblicati** nel catalogo comune.

## Esportazione

L'amministratore della struttura scarica tutti i dati in JSON da **Impostazioni → Esporta dati**
(`GET /api/s/{sid}/export/`).

## Conservazione (impostazione predefinita)

- I dati della struttura restano finché la struttura esiste: ordini e menu storici servono come riferimento.
- Eventi di audit e record di idempotenza: nessuna eliminazione automatica nell'MVP. Si consiglia di ripulire i
  record di idempotenza più vecchi di 30 giorni (attività prevista nel backlog).
- Backup: 14 giorni sul server e copie esterne per 3 mesi (vedi [backup](operazioni/backup-ripristino.md)).
  I dati cancellati restano nei backup fino alla loro scadenza.
- Log applicativi: su stdout; la conservazione dipende dall'hosting (consigliati 14–30 giorni).

## Cancellazione

- **Utente**: un amministratore lo rimuove dalla struttura. L'account resta finché l'utente o il gestore non lo
  eliminano dall'admin Django (`/admin/`).
- **Struttura**: in questa versione la cancellazione completa la esegue il gestore dell'installazione, dopo
  l'esportazione, con `python manage.py delete_structure <id>` (chiede una conferma esplicita). Elimina tutti i
  dati della struttura in cascata. I backup esistenti li conservano fino alla scadenza.
- **Ambiente dimostrativo**: contiene solo dati fittizi e si elimina allo stesso modo.

# Sicurezza

## Segnalare una vulnerabilità

**Non aprire una issue pubblica.** Usa la segnalazione privata di GitHub:
scheda **Security → Report a vulnerability** del repository (GitHub Security Advisories).

Includi: descrizione, passi per riprodurre, impatto stimato, versione o commit.
È un progetto mantenuto su base volontaria: proviamo a rispondere entro 7 giorni, senza garanzie di tempo.

## Versioni supportate

| Versione | Supporto |
|---|---|
| `main` / ultima release `0.x` | correzioni di sicurezza |
| precedenti | no |

## Ambito

Rientrano: accesso ai dati di un'altra struttura, scavalcamento dei ruoli, autenticazione e recupero account,
iniezioni, XSS/CSRF, esposizione di segreti, problemi nelle immagini Docker e nei workflow CI.

## Cosa fa il progetto (e cosa no)

- Isolamento tra strutture verificato lato server e da test automatici.
- Sessioni con cookie HttpOnly e CSRF, password con i validatori di Django, limitazione dei tentativi di accesso.
- Nessun dato degli ospiti: solo conteggi aggregati.
- Il progetto **non dichiara alcuna conformità legale certificata** (es. GDPR, HACCP) né certificazioni su
  allergeni o sicurezza alimentare. Chi lo installa è responsabile della propria configurazione,
  dei backup e degli obblighi di legge.

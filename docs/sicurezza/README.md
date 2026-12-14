# Sicurezza: verifica del 2026-12-12 e correzioni

Questo documento riassume **metodo** e **problemi già corretti** della verifica di sicurezza svolta sul commit
`f23a676` (ramo `feat/mvp`). I problemi non ancora corretti non sono elencati qui: si gestiscono con le segnalazioni
private (vedi `SECURITY.md`). Nessun dato reale è stato usato: solo istanze locali di prova con dati fittizi.

## Metodo

- **Revisione del codice** contro OWASP Top 10, OWASP API Security Top 10 (2023) e ASVS 4.0 livello 2: isolamento
  tra strutture, ruoli, autenticazione, upload, esportazioni, configurazione, container, backup, CI.
- **Prove dinamiche** su un'istanza locale (gunicorn con `DEBUG=0`, database dedicato, due strutture di proprietari
  diversi più un responsabile cucina e un operatore). Script ripetibili: accesso a ogni risorsa e azione di un'altra
  struttura (oltre 450 richieste con esito atteso 404/401), riferimenti incrociati (FK) in tutti i moduli, matrice dei
  ruoli su 43 azioni di scrittura, CSRF, fissazione e riuso di sessione, limiti di frequenza, fuzz di circa 30 000
  richieste su campi JSON, query string e percorsi, file Word ostili (XXE, entità, zip bomb, percorsi, annidamento),
  foto ostili (SVG, polyglot, bombe di pixel, EXIF/GPS), payload XSS nel procedimento e nei nomi, iniezione di formule
  nei CSV, intestazioni e cookie.
- **Strumenti open source**: `bandit`, `semgrep` (regole Django/OWASP/Python/JavaScript/React/Dockerfile), `pip-audit`,
  `npm audit`, `gitleaks` sull'intera cronologia git (compresi i riferimenti delle pull request).
- **OSINT passivo** sui due repository pubblici del progetto: cronologia, file mai committati, indirizzi e
  riferimenti interni, dati reali.

Esito positivo, senza correzioni necessarie: isolamento tra strutture e ruoli (nessun accesso incrociato), CSRF e
sessioni, sanificazione del procedimento (server con `nh3`, client senza `dangerouslySetInnerHTML`), upload di foto
(formato, pixel, metadati rimossi, nome casuale), XXE/DTD/percorsi nei file Word, iniezione di formule nei CSV, nessun
segreto nella cronologia git, nessuna dipendenza con vulnerabilità note in produzione, il service worker non mette in
cache le risposte `/api/`.

## Problemi corretti

| ID | Gravità | Problema | Correzione | Test di regressione |
|---|---|---|---|---|
| S-01 | Media | Importazione CSV/Word: il controllo dei livelli di preparazioni di base esplorava tutti i cammini (tempo esponenziale): il tempo raddoppiava ogni 2 ricette (26 ricette: 0,9 s; per 40 se ne stimano oltre 10 minuti) | visita iterativa con memoizzazione (`import_service._chain_depth`) | `test_import_csv_with_ladder_graph_is_not_exponential` |
| S-02 | Media | Preparazioni di base annidate (5 livelli × 150 righe) producevano fino a 5·10^8 righe nel calcolo: memoria esaurita e risposte da decine di MB | tetto di 5000 righe espanse per ricetta, con avviso `subrecipe_invalid` | `test_subrecipe_expansion_is_capped` |
| S-03 | Media | File Word di pochi KB con milioni di elementi XML occupavano GB di memoria (18 KB → oltre 1 GB; 79 KB → 50 s di CPU) | limiti su elementi (1 000 000), paragrafi (200 000) e profondità (100) con lettura in streaming | `test_docx_element_count_is_limited` |
| S-04 | Bassa | Annidamento profondo (Word, JSON) e caratteri NUL nei parametri causavano errore 500 | gestione di `RecursionError` e `DataError` come 400; limite di profondità XML | `test_docx_deep_nesting_*`, `test_deeply_nested_json_is_400`, `test_nul_in_catalog_code_and_query_is_400` |
| S-05 | Bassa | Caratteri di controllo nel procedimento, nei nomi o nelle note rendevano impossibile l'esportazione Word del ricettario (500 permanente) | rimozione dei caratteri non ammessi da XML in sanificazione ed esportazione | `test_control_characters_do_not_break_ricettario_export` |
| S-06 | Media | La pagina `/admin/login/` non aveva limiti di frequenza (forza bruta delle password dei superutenti) | middleware con lo stesso limite «auth» dell'API | `test_admin_login_is_rate_limited` |
| S-07 | Bassa | Importazioni ed esportazione del ricettario (operazioni costose) senza limite per utente | ambito di frequenza `heavy` (20/min, `BRIGATA_HEAVY_THROTTLE`) | `test_heavy_endpoints_are_throttled` |
| S-08 | Media | Senza `BRIGATA_NUM_PROXIES` i limiti di frequenza usavano l'intestazione `X-Forwarded-For` inviata dal client: cambiandola a ogni richiesta i limiti di accesso erano aggirabili | il predefinito è 0 (si usa l'indirizzo della connessione) | `test_throttle_ignores_spoofed_forwarded_for_without_trusted_proxy` |
| S-09 | Bassa | Il token del link di reimpostazione password era nella query string e quindi nei log di accesso | il link usa il frammento `#uid=…&token=…` (la pagina legge anche la vecchia forma) | `test_password_reset_link_keeps_token_out_of_the_query_string` |
| S-10 | Bassa | Su un tablet condiviso le foto restavano nella cache del browser dopo l'uscita | `Clear-Site-Data: "cache"` nella risposta di logout | `test_logout_asks_browser_to_clear_cached_data` |
| S-11 | Bassa | `backend/media` (foto locali) non era escluso dal contesto di build Docker | voci in `.dockerignore` | verifica del file |

I test di regressione sono in `backend/apps/core/tests/test_security_regressions.py`.

## Ripetere i controlli

```bash
cd backend && DJANGO_DEBUG=1 BRIGATA_TEST_DB_NAME=test_brigata_sec .venv/bin/pytest -o addopts="" -q
scripts/check-secrets.sh
```

Gli strumenti usati (`bandit`, `semgrep`, `pip-audit`, `gitleaks`) non sono dipendenze del progetto: si installano in
un ambiente temporaneo. `pip-audit`, `npm audit` e `gitleaks` sono già nel job `security` della CI.

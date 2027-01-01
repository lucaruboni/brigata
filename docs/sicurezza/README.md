# Sicurezza: verifica del 2026-12-12/15 e correzioni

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
| S-12 | Media | Esportare il ricettario (150 ricette con foto fittizie da ~0,7 MB: PDF 12,0 s e 731 MB di picco, Word 9,7 s; la memoria del PDF cresce di ~1,4 MB a foto) decodificava e ridimensionava ogni foto a ogni richiesta e ReportLab teneva in memoria i pixel di tutte le foto | copia ridotta (800 px) creata alla prima esportazione e conservata accanto alla foto (`…-print.jpg`, valida solo se più recente di `photo_updated_at`, cancellata con la foto); il PDF rilascia i pixel dopo aver disegnato ogni foto. Misure con le stesse foto fittizie, 150 ricette: PDF 12,0 s → 3,4-5,4 s (macchina più o meno carica) e picco 731 → 115 MB, Word 9,7 s → 1,4 s; 1 000 ricette: PDF 23-35 s, Word 23 s, picco 257 MB (senza il rilascio dei pixel 2,09 GB) | `test_ricettario_export_photo_*`, `test_pdf_photo_pixels_are_released_after_drawing` |
| S-13 | Bassa | La registrazione rivelava se un'email aveva già un account (errore 400 solo per gli indirizzi esistenti) | modalità «conferma via email» (attiva da sola se è configurato l'SMTP, `BRIGATA_REGISTRATION_EMAIL_CONFIRMATION`): risposta 202 identica per indirizzi nuovi ed esistenti; il nuovo riceve il link per scegliere la password, l'esistente un avviso «hai già un account»; il token è firmato e a tempo, senza stato né password | `test_registration_*` |
| S-14 | Bassa | Backup (database e foto) non cifrati | cifratura facoltativa con GnuPG (`BACKUP_GPG_RECIPIENT` a chiave pubblica o `BACKUP_GPG_PASSPHRASE_FILE`), supportata da backup, ripristino e verifica; spenta di default, con avviso a ogni backup in chiaro | `scripts/check-backup-encryption.sh` |
| S-15 | Bassa | Importazione Word da 80 MB: il file veniva letto per intero in memoria e tutte le immagini (fino a 300 MB) restavano in memoria | il file temporaneo dell'upload si legge direttamente dal disco, le immagini solo quando servono, tetto totale 120 MB. Worker con file fittizio da 76 MB (50 ricette con foto): picco 240 MB → 168 MB | `test_docx_import_reads_only_the_images_it_uses_and_accepts_a_file`, `test_docx_total_image_budget_is_bounded` |
| S-16 | Informativa | Il pulsante «Stampa» della pagina HTML dell'ordine usava `onclick` inline, bloccato dalla CSP (`script-src 'self'`) | script statico `procurement/print.js` | `test_order_print_page_has_no_inline_script_handlers` |
| S-17 | Informativa | Azioni GitHub non fissate per commit; nessuna analisi statica di sicurezza in CI | tutte le azioni fissate per SHA (commento con la versione, aggiornate da Dependabot); passo `bandit -ll` (gravità media e alta) nel job backend | `.github/workflows/ci.yml` |
| S-18 | Media | Con molte foto la **prima** esportazione del ricettario superava il timeout di gunicorn (60 s): la copia ridotta di S-12 nasceva solo alla prima esportazione. Dati fittizi, 1000 ricette con foto da ~1,2 MB: **PDF 80,0 s** (raccolta e ridimensionamento 62,9 s + disegno 17,0 s), picco 290 MB | la copia ridotta (`…-print.jpg`) si crea al caricamento della foto, all'importazione Word e nella copia fra strutture (`set_photo`, `copy_photo`); per le foto già presenti il comando `manage.py make_photo_copies` (sicuro da ripetere, citato in `deployment.md`: 1000 foto in 103 s fuori dalle richieste); l'esportazione ridimensiona al volo al massimo 150 foto per richiesta (`ResizeBudget`), le altre sono omesse con un avviso nel registro e, al posto della foto, la riga «Foto non inclusa in questa esportazione: esporta di nuovo il ricettario per includerla» nel documento (ogni esportazione crea altre copie, quindi riesportando arrivano; incorporare gli originali da 1600 px era peggio: PDF 56 s e 1,3 GB)). Misure dopo: con le copie presenti **PDF 21,1 s** (raccolta 2,8 s), picco 285 MB; senza copie e senza il comando 17,0 s (150 foto ridimensionate, 850 omesse), picco 144 MB | `test_photo_upload_creates_export_copy_so_export_never_resizes`, `test_copy_photo_carries_the_export_copy`, `test_export_resizes_at_most_budget_photos_per_request`, `test_make_photo_copies_command_creates_missing_copies` |
| S-19 | Bassa | L'aggiunta di un membro per email rivela se l'indirizzo ha un account (400 «nessun utente registrato») a chiunque sia amministratore di una struttura, cioè a chi si registra; limite di 30/min | un invito che nasconda l'esistenza richiederebbe un modello di inviti con accettazione e l'SMTP (e una risposta uniforme sarebbe inutile: l'elenco dei membri rivela comunque chi è stato aggiunto), quindi si è scelto di rendere l'enumerazione lenta e visibile: ambito `members_add` (POST) 20/ora per utente (`BRIGATA_MEMBERS_ADD_THROTTLE`), registro dei tentativi senza account (utente e struttura, mai l'indirizzo). Il comportamento visibile per l'admin non cambia; il 429 ha un messaggio in italiano. **Rischio residuo**: chi crea più account può provare 20 indirizzi all'ora per account | `test_adding_members_by_email_has_a_strict_throttle_and_logs_misses` |
| S-20 | Bassa | Senza SMTP la registrazione rivela ancora se un'email esiste (400) | non si può nascondere senza posta (la risposta di un account nuovo apre una sessione); si è aggiunto un limite di registrazione per IP, 30/ora (`BRIGATA_REGISTER_THROTTLE`, prima solo 20/min come l'accesso), e si documenta il rischio in `deployment.md` («per non rivelare gli account configura l'SMTP»). Con l'SMTP la risposta resta uniforme (S-13). **Rischio residuo senza SMTP**: enumerazione lenta (30 indirizzi/ora per IP) | `test_registration_has_its_own_per_ip_throttle` |

### Dipendenze (2026-12-17)

- `pip-audit` su `requirements.txt` e `requirements-dev.txt`: nessuna vulnerabilità nota. `npm audit` in `e2e`: nessuna;
  in `frontend`: nessuna in produzione (`--omit=dev`), 4 moderate solo di build (`glob`/`minimatch` dentro `workbox-build`,
  usato da `vite-plugin-pwa` per generare il service worker; non finiscono nel pacchetto servito). La correzione proposta
  da npm è un declassamento (`vite-plugin-pwa@1.1.0`, con `^2.0.0` già in uso): non applicata; si riverifica a ogni
  aggiornamento di `workbox-build`. `npm outdated`: nessun pacchetto con versione compatibile più recente.

### Eccezioni temporanee di `pip-audit`

- **GHSA-rr9w-vmjp-9cg9 / CVE-2026-137940** (Pillow 13.0.0, dal 2026-12-27): `ImageMath` con divisione o modulo
  intero di `INT32_MIN` per `-1` manda in crash il processo; un'immagine di modo `I` con quel valore si ottiene da un
  TIFF costruito ad arte. Non c'è ancora una versione corretta. Brigata **non usa `ImageMath`** e apre le foto con
  `Image.open(..., formats=["JPEG", "PNG", "WEBP"])` (`apps/recipes/photos.py`): un TIFF non viene nemmeno analizzato
  (`test_rejects_invalid_input`), poi la foto è ricodificata in JPEG. La CI ignora solo questo identificativo
  (`--ignore-vuln` in `.github/workflows/ci.yml`); **da togliere** appena esce la versione corretta di Pillow.

I test di regressione sono in `backend/apps/core/tests/test_security_regressions.py`.

## Ripetere i controlli

```bash
cd backend && DJANGO_DEBUG=1 BRIGATA_TEST_DB_NAME=test_brigata_sec .venv/bin/pytest -o addopts="" -q
scripts/check-secrets.sh
```

`scripts/check-backup-encryption.sh` prova la cifratura dei backup senza database. `bandit` (`bandit -q -r apps brigata
-ll`), `pip-audit`, `npm audit` e `gitleaks` sono nella CI; `semgrep` non è una dipendenza del progetto: si installa in
un ambiente temporaneo.

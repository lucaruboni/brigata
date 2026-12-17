# Regole di collaborazione per gli agenti AI

Questo repository è sviluppato anche con agenti AI. Le regole valgono per qualsiasi agente (e per le persone).

## Ruoli

| Ruolo | Responsabilità |
|---|---|
| Coordinatore / responsabile tecnico | architettura, priorità, contratti condivisi (`docs/api-contratto.md`, `docs/calcolo-fabbisogni.md`), motore di calcolo, integrazione, accettazione finale |
| Product / dominio | storie utente, criteri di accettazione, catalogo, guide |
| UX/UI + frontend | `frontend/` |
| Backend + dati | `backend/apps/**` (API, permessi, modelli in accordo con il coordinatore) |
| QA | test indipendenti dalle assunzioni degli implementatori (`e2e/`, test di accettazione) |
| Sicurezza e affidabilità | review di isolamento, segreti, autorizzazioni, dipendenze, backup; audit OWASP, pen test sull'istanza locale di prova e OSINT sui repository pubblici del progetto (definizione dell'agente: `.claude/agents/sicurezza.md`) |
| DevOps / maintainer | CI/CD, Docker, release, documentazione operativa |

## Regole

1. **Compiti delimitati**: ogni agente riceve file o cartelle di competenza, deliverable e criteri di completamento.
   Non modifica file fuori dal proprio perimetro senza accordo con il coordinatore.
2. **Niente modifiche concorrenti agli stessi file.** Per lavori paralleli si usano branch o `git worktree`.
3. **Review incrociata**: una modifica importante è revisionata da un ruolo diverso da chi l'ha implementata.
4. **Verifica prima di dichiarare**: un'attività è "fatta" solo con l'output reale di test, lint e build.
   Non dichiarare risultati, deploy o CI non eseguiti. Distinguere "configurato" da "eseguito con successo".
5. **Test con database separati** quando si lavora in parallelo: `BRIGATA_TEST_DB_NAME=test_brigata_<ruolo>`.
6. **Niente segreti**: mai `.env`, token, dump o dati reali nel repository; usare `.env.example`.
7. **Niente push forzati su `main`**; integrazione tramite PR con CI verde.
8. **Nessuna AI a pagamento** nel funzionamento normale dell'app: i calcoli restano deterministici e spiegabili.
9. Il contratto API e le regole di calcolo sono la fonte condivisa: se cambiano, si aggiorna il documento nella stessa PR.
10. **Memoria condivisa**: prima di iniziare leggere `docs/agenti/memoria-condivisa.md` e il registro dei lavori
    in corso `.agenti/lavori/` (non versionato); registrare il proprio lavoro all'avvio e cancellarlo alla fine.

## Comandi utili

```bash
docker compose up -d db
cd backend && DJANGO_DEBUG=1 .venv/bin/pytest          # test backend
cd backend && .venv/bin/ruff check . && .venv/bin/ruff format --check .
cd frontend && npm run lint && npm run format:check && npm run typecheck && npm test && npm run build
cd e2e && npx playwright test                           # richiede l'app avviata
scripts/check-secrets.sh                                # prima di ogni push
```

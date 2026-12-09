# Contribuire a Brigata

Grazie per l'interesse. Il progetto è sotto licenza **AGPL-3.0**: i contributi sono rilasciati con la stessa licenza.

## Ambiente di sviluppo

Vedi [docs/operazioni/deployment.md](docs/operazioni/deployment.md#1-ambiente-locale-riproducibile).
Scorciatoie: `make dev-db`, `make backend-test`, `make frontend-test`, `make lint`.

## Flusso di lavoro

1. Apri o scegli una issue. Per modifiche ampie discuti prima l'approccio.
2. Crea un branch da `main`: `feat/descrizione-breve`, `fix/...`, `docs/...`, `chore/...`.
3. Fai pull request piccole e focalizzate, compilando il template.
4. **Ogni PR richiede la review di una persona (o di un ruolo) diversa da chi l'ha scritta.**
5. Si unisce solo con la CI verde. **Niente push forzati su `main`**: `main` è protetto.
6. I messaggi di commit sono in italiano o inglese, chiari; [Conventional Commits](https://www.conventionalcommits.org/it/) facoltativi.

## Regole tecniche

- **Isolamento**: ogni endpoint dei dati di una struttura usa `StructureScopedViewSet` / `ScopedRelatedField`
  (`backend/apps/core/tenancy.py`) e ha un test di isolamento (un'altra struttura riceve 404).
- **Calcoli**: le regole sono in [docs/calcolo-fabbisogni.md](docs/calcolo-fabbisogni.md). Ogni modifica al
  motore (`backend/apps/procurement/engine/`) richiede test e l'aggiornamento del documento.
  Usa sempre `Decimal` e mai `float`.
- **Migrazioni**: versionate, generate con `makemigrations`, additive/retrocompatibili quando possibile.
- **Interfaccia**: in italiano, utilizzabile su smartphone in cucina. Non mostrare mai "salvato" se il server non ha risposto.
- **Dati**: solo dati fittizi nel repository. Mai dati reali, dump, `.env` o credenziali (`scripts/check-secrets.sh`).
- Non introdurre servizi AI a pagamento, microservizi o infrastrutture nuove senza un'ADR in `docs/adr/`.

## Segnalare vulnerabilità

Non aprire issue pubbliche: vedi [SECURITY.md](SECURITY.md).

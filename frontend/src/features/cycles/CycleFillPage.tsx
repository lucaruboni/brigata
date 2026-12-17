import { useEffect, useMemo, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import { errorMessage } from "../../api/client";
import { cycles as api } from "../../api/resources";
import { BackLink, Banner, Button, PageHeader, QueryState } from "../../components/ui";
import { ReadOnlyNotice } from "../../components/Layout";
import { useStructure } from "../../hooks/auth";
import { keys, useCycles, useRecipes, useSettings } from "../../hooks/queries";
import { useSave } from "../../hooks/save";
import { SERVICE_TYPES } from "../../lib/labels";
import { plural } from "../../lib/plural";
import { WizardDayStep } from "./WizardDayStep";
import { changedPairs, dishesFor, stateFromCycle, type WizardState } from "./wizardModel";

/** «Compila velocemente»: il passo «Giorno per giorno» su un ciclo esistente. Salva solo i giorni toccati. */
export function CycleFillPage() {
  const { sid, canWrite } = useStructure();
  const id = Number(useParams().id);
  const navigate = useNavigate();
  const qc = useQueryClient();
  const { save } = useSave();
  const cycles = useCycles(sid);
  const recipes = useRecipes(sid);
  const settings = useSettings(sid);
  const cycle = cycles.data?.find((c) => c.id === id);
  const services = settings.data?.services?.length ? settings.data.services : SERVICE_TYPES;
  const initial = useMemo(
    () => (cycle && settings.data ? stateFromCycle(cycle, services) : null),
    [cycle, settings.data, services],
  );
  const [state, setStateRaw] = useState<WizardState | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!state && initial) setStateRaw(initial);
  }, [state, initial]);
  const setState = (fn: (s: WizardState) => WizardState) => setStateRaw((s) => (s ? fn(s) : s));

  const pairs = state && initial ? changedPairs(initial, state) : [];

  const submit = async () => {
    if (!state || busy) return;
    setBusy(true);
    setError(null);
    const r = await save(() =>
      api.bulkDishes(sid, id, { dishes: dishesFor(state, pairs), replace: pairs }),
    );
    setBusy(false);
    if (!r.ok) {
      setError(errorMessage(r.error));
      return;
    }
    await qc.invalidateQueries({ queryKey: keys.cycles(sid) });
    navigate(`/s/${sid}/cicli/${id}`);
  };

  return (
    <div className="page wz">
      <BackLink to={`/s/${sid}/cicli/${id}`}>Torna al ciclo</BackLink>
      <PageHeader title={cycle ? `Compila velocemente · ${cycle.name}` : "Compila velocemente"} />
      <ReadOnlyNotice />
      <QueryState query={cycles}>
        {!cycle ? (
          <Banner tone="warn">Ciclo non trovato.</Banner>
        ) : !canWrite ? (
          <Banner tone="warn">Il tuo ruolo non può modificare i cicli.</Banner>
        ) : (
          state && (
            <>
              <p className="muted">
                Compila giorno per giorno. Salvando vengono sostituiti solo i giorni e i servizi che
                hai modificato qui; gli altri restano com'erano.
              </p>
              <div className="wz-panel">
                <WizardDayStep
                  sid={sid}
                  state={state}
                  setState={setState}
                  recipes={recipes.data ?? []}
                />
              </div>
              {error && (
                <Banner tone="err">
                  <span role="alert">{error}</span>
                </Banner>
              )}
              <div className="wz-footer">
                <Button onClick={() => navigate(`/s/${sid}/cicli/${id}`)} disabled={busy}>
                  Annulla
                </Button>
                <Button
                  variant="primary"
                  busy={busy}
                  disabled={pairs.length === 0}
                  onClick={() => void submit()}
                >
                  {pairs.length === 0
                    ? "Nessuna modifica"
                    : `Salva ${plural(pairs.length, "servizio modificato", "servizi modificati")}`}
                </Button>
              </div>
            </>
          )
        )}
      </QueryState>
    </div>
  );
}

import { useQuery } from "@tanstack/react-query";
import { useNavigate, useParams, useSearchParams } from "react-router-dom";
import { cycles as api } from "../../api/resources";
import { Banner, Button, ErrorBox, PageHeader, Spinner } from "../../components/ui";
import { ReadOnlyNotice } from "../../components/Layout";
import { useStructure } from "../../hooks/auth";
import { keys, useRecipes, useSettings } from "../../hooks/queries";
import { SERVICE_TYPES } from "../../lib/labels";
import { CycleDaysFlow } from "./CycleDaysFlow";

/**
 * Elenco dei cicli sempre riletto all'apertura: la pagina dei giorni parte da una copia fresca, non da una
 * vecchia in cache (altrimenti un piatto appena aggiunto altrove sembrerebbe «da cancellare»).
 */
export function useFreshCycles(sid: number) {
  const q = useQuery({
    queryKey: keys.cycles(sid),
    queryFn: () => api.list(sid),
    refetchOnMount: "always",
  });
  const ready = q.isFetchedAfterMount || (q.isError && q.data !== undefined);
  return { q, ready };
}

/** «Compila velocemente»: la pagina dei giorni su un ciclo esistente, senza il percorso a passi. */
export function CycleFillPage() {
  const { sid, canWrite } = useStructure();
  const id = Number(useParams().id);
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const { q: cycles, ready } = useFreshCycles(sid);
  const recipes = useRecipes(sid);
  const settings = useSettings(sid);
  const cycle = cycles.data?.find((c) => c.id === id);
  const services = settings.data?.services?.length ? settings.data.services : SERVICE_TYPES;
  const back = `/s/${sid}/cicli/${id}`;

  if (!canWrite)
    return (
      <div className="page">
        <PageHeader title="Compila velocemente" />
        <ReadOnlyNotice />
        <Banner tone="warn">Il tuo ruolo non può modificare i cicli.</Banner>
      </div>
    );
  if (cycles.isLoading || settings.isLoading) return <Spinner />;
  if (!cycles.data) return <ErrorBox error={cycles.error} onRetry={() => void cycles.refetch()} />;
  if (!cycle)
    return (
      <div className="page">
        <PageHeader title="Compila velocemente" />
        <Banner tone="warn">Ciclo non trovato.</Banner>
        <Button onClick={() => navigate(`/s/${sid}/cicli`)}>Menu ciclici</Button>
      </div>
    );
  if (!ready || !settings.data) return <Spinner />;
  return (
    <CycleDaysFlow
      key={cycle.id}
      sid={sid}
      cycle={cycle}
      services={services}
      recipes={recipes.data ?? []}
      fetching={cycles.isFetching}
      fetchFailed={cycles.isError}
      mode="fill"
      view={params.get("controllo") ? "check" : "days"}
      goView={(v) =>
        setParams(
          (prev) => {
            const p = new URLSearchParams(prev);
            if (v === "check") p.set("controllo", "1");
            else p.delete("controllo");
            return p;
          },
          { replace: false },
        )
      }
      title={cycle.name}
      lead="Compila velocemente"
      exitTo={back}
      exitLabel="Torna al ciclo"
      onBack={() => navigate(back)}
      activateOnFinish={false}
      onFinished={() => undefined}
    />
  );
}

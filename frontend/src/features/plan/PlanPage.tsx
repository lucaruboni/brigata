import { useMemo, useRef } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { plan as planApi, services as servicesApi } from "../../api/resources";
import type { ServiceType } from "../../api/types";
import { Banner, ErrorBox, Spinner } from "../../components/ui";
import { ReadOnlyNotice } from "../../components/Layout";
import { useStructure } from "../../hooks/auth";
import { useHeaderTitle } from "../../hooks/header";
import { WIDE_QUERY, useMediaQuery } from "../../hooks/useMediaQuery";
import { useHorizontalSwipe } from "../../components/Swipe";
import { keys, useCycles, useRecipes, useSettings, useSuppliers } from "../../hooks/queries";
import { addDays, isISODate, todayISO, weekStart } from "../../lib/dates";
import { SERVICE_LABEL, SERVICE_TYPES, buffetOptions } from "../../lib/labels";
import { DayList } from "./DayList";
import { NeedsPanel } from "./NeedsPanel";
import { ServiceCard } from "./ServiceCard";

type View = "menu" | "ordinare";
const VIEWS: { id: View; label: string }[] = [
  { id: "menu", label: "Menu" },
  { id: "ordinare", label: "Da ordinare" },
];
/** I vecchi link (`vista=fabbisogni` e `vista=ordini`) aprono la vista unica «Da ordinare». */
const VIEW_ALIAS: Record<string, View> = { fabbisogni: "ordinare", ordini: "ordinare" };

/** Schermata principale: comporre il menu e vedere il fabbisogno nello stesso contesto. Stato nell'URL. */
export function PlanPage() {
  const { sid, canWrite } = useStructure();
  const [sp, setSp] = useSearchParams();
  const settings = useSettings(sid);
  const suppliers = useSuppliers(sid);
  const cycles = useCycles(sid);
  const recipes = useRecipes(sid);

  const date = isISODate(sp.get("data")) ? sp.get("data")! : todayISO();
  const available: ServiceType[] = settings.data?.services?.length
    ? settings.data.services
    : SERVICE_TYPES;
  const reqSvc = sp.get("servizio") as ServiceType | null;
  const serviceType: ServiceType =
    reqSvc && SERVICE_TYPES.includes(reqSvc)
      ? reqSvc
      : available.includes("cena")
        ? "cena"
        : available[0];
  const reqView = sp.get("vista") ?? "";
  const view: View = VIEW_ALIAS[reqView] ?? VIEWS.find((v) => v.id === reqView)?.id ?? "menu";
  const periodo = ["giorno", "settimana", "14"].includes(sp.get("periodo") ?? "")
    ? sp.get("periodo")!
    : "settimana";
  const supplierId = sp.get("fornitore") ? Number(sp.get("fornitore")) : undefined;
  // fornitori aperti in «Da ordinare» (ricordati nell'URL); `-` = tutti chiusi; assente = scelta automatica
  const apertiRaw = sp.get("aperti");
  const openIds =
    apertiRaw === null
      ? null
      : apertiRaw
          .split(",")
          .map(Number)
          .filter((n) => Number.isInteger(n) && n > 0);

  const update = (patch: Record<string, string | undefined>) => {
    const next = new URLSearchParams(sp);
    for (const [k, v] of Object.entries(patch)) {
      if (v === undefined || v === "") next.delete(k);
      else next.set(k, v);
    }
    setSp(next, { replace: true });
  };

  const ws = weekStart(date);
  const [needFrom, needTo] =
    periodo === "giorno"
      ? [date, date]
      : periodo === "14"
        ? [date, addDays(date, 13)]
        : [ws, addDays(ws, 6)];
  const svcFrom = needFrom < ws ? needFrom : ws;
  const wEnd = addDays(ws, 6);
  const svcTo = needTo > wEnd ? needTo : wEnd;

  const servicesQ = useQuery({
    queryKey: keys.services(sid, svcFrom, svcTo),
    queryFn: () => servicesApi.list(sid, svcFrom, svcTo),
  });
  const planQ = useQuery({
    queryKey: keys.plan(sid, needFrom, needTo, supplierId),
    queryFn: () => planApi.get(sid, needFrom, needTo, supplierId),
  });

  const service = servicesQ.data?.find((s) => s.date === date && s.service_type === serviceType);
  const planService = useMemo(
    () => planQ.data?.services.find((s) => s.date === date && s.service_type === serviceType),
    [planQ.data, date, serviceType],
  );
  const activeCycle = cycles.data?.find((c) => c.active);

  useHeaderTitle("Pianifica");

  // Swipe su telefono (con le stesse azioni sempre disponibili nei pulsanti visibili):
  // in «Menu» scorre i giorni; in «Da ordinare» torna al menu.
  const wide = useMediaQuery(WIDE_QUERY);
  const gridRef = useRef<HTMLDivElement>(null);
  const viewIdx = VIEWS.findIndex((v) => v.id === view);
  useHorizontalSwipe(
    gridRef,
    {
      onLeft: () =>
        view === "menu"
          ? update({ data: addDays(date, 1) })
          : viewIdx < VIEWS.length - 1 && update({ vista: VIEWS[viewIdx + 1].id }),
      onRight: () =>
        view === "menu"
          ? update({ data: addDays(date, -1) })
          : viewIdx > 0 && update({ vista: VIEWS[viewIdx - 1].id }),
    },
    !wide,
  );

  return (
    <div className="plan">
      <div className="plan-top">
        <ReadOnlyNotice />
        {settings.data && settings.data.services.length === 0 && (
          <Banner tone="warn">
            Nessun servizio configurato: aggiungili in{" "}
            <Link to={`/s/${sid}/impostazioni`}>Impostazioni</Link>.
          </Banner>
        )}
      </div>
      <nav className="plan-switch" aria-label="Sezioni di Pianifica">
        <div className="pl-seg">
          {VIEWS.map((v) => (
            <button
              key={v.id}
              type="button"
              className={v.id === view ? "pl-seg-btn active" : "pl-seg-btn"}
              aria-current={v.id === view ? "page" : undefined}
              onClick={() => update({ vista: v.id })}
            >
              {v.label}
            </button>
          ))}
        </div>
      </nav>
      <div className="plan-grid" data-view={view} ref={gridRef}>
        <div className="plan-col plan-menu" data-col="menu">
          <DayList
            date={date}
            onDate={(d) => update({ data: d })}
            services={servicesQ.data ?? []}
            cycle={activeCycle}
          />
          <section aria-label="Menu del giorno" className="pl-menu-day">
            <div className="pl-seg pl-seg-svc" role="tablist" aria-label="Servizio">
              {available.map((t) => (
                <button
                  key={t}
                  role="tab"
                  type="button"
                  aria-selected={t === serviceType}
                  className={t === serviceType ? "pl-seg-btn active" : "pl-seg-btn"}
                  onClick={() => update({ servizio: t })}
                >
                  {SERVICE_LABEL[t]}
                </button>
              ))}
            </div>
            {servicesQ.isLoading && <Spinner label="Caricamento del menu…" />}
            {servicesQ.isError && (
              <ErrorBox error={servicesQ.error} onRetry={() => void servicesQ.refetch()} />
            )}
            {servicesQ.data && (
              <ServiceCard
                sid={sid}
                date={date}
                serviceType={serviceType}
                service={service}
                planService={planService}
                cycles={cycles.data ?? []}
                recipes={recipes.data ?? []}
                canWrite={canWrite}
                defaultMode={settings.data?.default_planning_mode ?? "misto"}
                buffet={buffetOptions(settings.data)}
                dayHasDishes={(servicesQ.data ?? []).some(
                  (s) => s.date === date && s.dishes.length > 0,
                )}
              />
            )}
          </section>
        </div>

        <div className="plan-col plan-needs" data-col="ordinare">
          <NeedsPanel
            query={planQ}
            periodo={periodo}
            onPeriodo={(v) => update({ periodo: v })}
            supplierId={supplierId}
            onSupplier={(id) =>
              update({ fornitore: id ? String(id) : undefined, aperti: undefined })
            }
            suppliers={suppliers.data ?? []}
            sid={sid}
            from={needFrom}
            to={needTo}
            canWrite={canWrite}
            openIds={openIds}
            onToggle={(id, open) => {
              const cur = new Set(openIds ?? (supplierId ? [supplierId] : []));
              if (open) cur.add(id);
              else cur.delete(id);
              update({ aperti: cur.size ? [...cur].join(",") : "-" });
            }}
          />
        </div>
      </div>
    </div>
  );
}

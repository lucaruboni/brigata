/**
 * Percorso «Pianifica il servizio» in due passi:
 *   1. «Coperti e piatti»: coperti di ogni servizio del giorno (− numero +) e piatti del servizio scelto per portata;
 *   2. «Menu da stampare»: anteprima, condivisione del PDF, stampa.
 * Il passo sta nell'indirizzo (`?passo=2`). Nessun invio di `planning_mode`: la modalità non si tocca da qui.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { plan as planApi, services as servicesApi } from "../../api/resources";
import { errorMessage } from "../../api/client";
import type { Course, Recipe, Service, ServiceType, Serving } from "../../api/types";
import { Banner, Button, ErrorBox, IconButton, Spinner } from "../../components/ui";
import { ReadOnlyNotice } from "../../components/Layout";
import { WizardShell, useWizardStep } from "../../components/Wizard";
import { useStructure } from "../../hooks/auth";
import { keys, useCycles, useRecipes, useSettings } from "../../hooks/queries";
import { useSave } from "../../hooks/save";
import { addDays, formatDateLong, isISODate, todayISO } from "../../lib/dates";
import { cycleDayFor } from "../../lib/cycles";
import { SERVICE_LABEL, SERVICE_TYPES } from "../../lib/labels";
import { plural } from "../../lib/plural";
import "../../styles/wizard-servizio.css";
import { ExistingRow, NewRow, dishInfo, type RowState } from "./servizio/Covers";
import { Dishes, addTitle } from "./servizio/Dishes";
import { MenuStep, useMenuPdf } from "./servizio/MenuStep";
import {
  commonServing,
  cycleSlot,
  defaultOrigin,
  footNote,
  groupByCourse,
  loadDraft,
  nextSort,
  proposalFor,
  saveDraft,
  shownFromService,
  type Draft,
  type Ghost,
  type Origin,
  type ShownDish,
} from "./servizio/model";
import { useServiceOps, type AddAttempt } from "./servizio/ops";
import { RecipeSheet, SourceList, SourceSheet } from "./servizio/Sheets";

type Sheet =
  { kind: "add"; course: Course } | { kind: "change"; dish: ShownDish } | { kind: "source" } | null;

export function ServiceWizardPage() {
  const { sid, canWrite } = useStructure();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const { save } = useSave();
  const [sp, setSp] = useSearchParams();
  const [step, goStep] = useWizardStep(2);
  const settings = useSettings(sid);
  const cyclesQ = useCycles(sid);
  const recipesQ = useRecipes(sid);

  const date = isISODate(sp.get("data")) ? sp.get("data")! : todayISO();
  const available: ServiceType[] = settings.data?.services?.length
    ? settings.data.services
    : SERVICE_TYPES;
  const reqType = sp.get("servizio") as ServiceType | null;
  const type: ServiceType =
    reqType && available.includes(reqType)
      ? reqType
      : available.includes("cena")
        ? "cena"
        : available[0];
  const setParams = useCallback(
    (patch: Record<string, string | undefined>, replace = true) =>
      setSp(
        (prev) => {
          const p = new URLSearchParams(prev);
          for (const [k, v] of Object.entries(patch)) {
            if (v === undefined) p.delete(k);
            else p.set(k, v);
          }
          return p;
        },
        { replace },
      ),
    [setSp],
  );

  // ---- il giorno ----
  const dayQ = useQuery({
    queryKey: keys.services(sid, date, date),
    queryFn: () => servicesApi.list(sid, date, date),
    enabled: isISODate(date),
  });
  const day: Service[] = useMemo(() => dayQ.data ?? [], [dayQ.data]);
  const existing = day.find((s) => s.service_type === type);
  const cycles = useMemo(() => (cyclesQ.data ?? []).filter((c) => c.active), [cyclesQ.data]);
  const refresh = useCallback(async () => {
    await qc.invalidateQueries({ queryKey: ["s", sid, "services"] });
    void qc.invalidateQueries({ queryKey: ["s", sid, "plan"] });
  }, [qc, sid]);

  // ---- bozza dei servizi ancora da creare ----
  const [draft, setDraft] = useState<Draft>(() => loadDraft(sid, date));
  const [draftDate, setDraftDate] = useState(date);
  if (draftDate !== date) {
    setDraftDate(date);
    setDraft(loadDraft(sid, date));
  }
  useEffect(() => saveDraft(sid, draft), [sid, draft]);
  const usual = settings.data?.usual_covers?.[type];
  const coversText = draft.covers[type] ?? (usual !== undefined ? String(usual) : "");
  const coversNumber = /^\d+$/.test(coversText.trim()) ? Number(coversText.trim()) : null;

  // ---- da dove arrivano i piatti (solo per un servizio che non ne ha) ----
  const hasDishes = (existing?.dishes.length ?? 0) > 0;
  const needsOrigin = canWrite && !hasDishes;
  const origin: Origin | null =
    draft.origin[type] ?? (needsOrigin ? defaultOrigin(cycles, date, type) : null);
  const copyFrom = addDays(date, -30);
  const copyTo = addDays(date, 30);
  const copyQ = useQuery({
    queryKey: keys.services(sid, copyFrom, copyTo),
    queryFn: () => servicesApi.list(sid, copyFrom, copyTo),
    enabled: needsOrigin && isISODate(date) && step === 1,
  });
  const copySource =
    origin?.kind === "copia" ? copyQ.data?.find((s) => s.id === origin.serviceId) : undefined;

  // ---- piatti tolti (restano al loro posto, barrati, finché si resta qui) ----
  const scope = `${date}|${type}`;
  const [ghostMap, setGhostMap] = useState<Record<string, Ghost[]>>({});
  const ghosts = useMemo(() => ghostMap[scope] ?? [], [ghostMap, scope]);
  const putGhosts = (fn: (g: Ghost[]) => Ghost[]) =>
    setGhostMap((m) => ({ ...m, [scope]: fn(m[scope] ?? []) }));
  const [announce, setAnnounce] = useState("");

  const proposal = useMemo(
    () =>
      needsOrigin && ghosts.length === 0 ? proposalFor(origin, cycles, copySource, date, type) : [],
    [needsOrigin, ghosts.length, origin, cycles, copySource, date, type],
  );
  const shown: ShownDish[] = useMemo(
    () => (hasDishes ? existing!.dishes.map(shownFromService) : proposal),
    [hasDishes, existing, proposal],
  );
  const groups = useMemo(() => groupByCourse(shown, ghosts), [shown, ghosts]);
  const willCreate = needsOrigin && !hasDishes && proposal.length > 0;
  const solo = (existing?.planning_mode ?? settings.data?.default_planning_mode) === "solo_buffet";

  // se lo chef ha appena tolto piatti qui, un piatto aggiunto non fa rientrare quelli del ciclo o della copia
  const ops = useServiceOps(sid, date, type, {
    covers: coversNumber,
    origin: ghosts.length > 0 ? { kind: "zero" } : origin,
  });

  // ---- salvataggi dei coperti in coda: si completano prima di uscire o di cambiare passo ----
  const [rowState, setRowState] = useState<Partial<Record<ServiceType, RowState>>>({});
  const onRowState = useCallback(
    (t: ServiceType, s: RowState) =>
      setRowState((m) =>
        m[t]?.dirty === s.dirty && m[t]?.error === s.error ? m : { ...m, [t]: s },
      ),
    [],
  );
  const commits = useRef(new Map<ServiceType, () => void>());
  const register = useCallback((t: ServiceType, fn: (() => void) | null) => {
    if (fn) commits.current.set(t, fn);
    else commits.current.delete(t);
  }, []);
  const [waiting, setWaiting] = useState<(() => void) | null>(null);
  const states = Object.values(rowState).filter(Boolean) as RowState[];
  const anyDirty = states.some((s) => s.dirty);
  const anyError = states.some((s) => s.error);
  const afterSaves = (fn: () => void) => {
    // un salvataggio già fallito resta sotto la riga con «Riprova»: non si va avanti sopra un errore
    if (anyError) return;
    if (!anyDirty) return fn();
    commits.current.forEach((c) => c());
    setWaiting(() => fn);
  };
  useEffect(() => {
    if (!waiting) return;
    if (anyError) setWaiting(null);
    else if (!anyDirty) {
      setWaiting(null);
      waiting();
    }
  }, [waiting, anyDirty, anyError]);

  // ---- operazioni sui piatti ----
  const [opBusy, setOpBusy] = useState(false);
  const [opError, setOpError] = useState<{ error: unknown; retry: () => void } | null>(null);
  /** Esegue un'operazione; `after` (es. passare al menu) parte solo a operazione riuscita, anche dopo un «Riprova». */
  const act = async (fn: () => Promise<void>, after?: () => void): Promise<boolean> => {
    setOpError(null);
    setOpBusy(true);
    const r = await save(fn);
    setOpBusy(false);
    if (!r.ok) {
      setOpError({ error: r.error, retry: () => void act(fn, after) });
      return false;
    }
    await refresh();
    after?.();
    return true;
  };
  const patchCache = (fn: (s: Service) => Service) =>
    qc.setQueryData<Service[]>(keys.services(sid, date, date), (old) => old?.map(fn));

  const removing = useRef(new Set<string>());
  const remove = (d: ShownDish) => {
    // un secondo tocco (o swipe) sulla stessa riga mentre la prima richiesta è in corso non fa nulla
    if (removing.current.has(d.key)) return;
    removing.current.add(d.key);
    void act(async () => {
      const out = await ops.remove(d);
      patchCache((s) =>
        s.id === out.serviceId
          ? { ...s, dishes: s.dishes.filter((x) => x.id !== out.removedId) }
          : s,
      );
      putGhosts((g) => [
        ...g,
        {
          serviceId: out.serviceId,
          snapshot: out.snapshot,
          name: out.name,
          removedId: out.removedId,
        },
      ]);
      setAnnounce(`${out.name} tolto. Puoi rimetterlo.`);
    }).finally(() => removing.current.delete(d.key));
  };
  const restore = async (g: Ghost) => {
    const attempt: AddAttempt = { before: null };
    const mark = (patch: Partial<Ghost>) =>
      putGhosts((all) => all.map((x) => (x.removedId === g.removedId ? { ...x, ...patch } : x)));
    mark({ busy: true, error: undefined });
    const r = await save(() => ops.restore(g.serviceId, g.snapshot, attempt));
    if (!r.ok) return mark({ busy: false, error: r.error });
    putGhosts((all) => all.filter((x) => x.removedId !== g.removedId));
    setAnnounce(`${g.name} rimesso.`);
    await refresh();
    // la riga barrata sparisce: il fuoco passa al «Togli» del piatto rimesso, non si perde in cima alla pagina
    setTimeout(() => {
      Array.from(document.querySelectorAll<HTMLElement>(".sv-togli"))
        .find((b) => b.getAttribute("aria-label") === `Togli ${g.name}`)
        ?.focus({ preventScroll: true });
    }, 0);
  };

  // ---- fogli ----
  const [sheet, setSheet] = useState<Sheet>(null);
  const [sheetBusy, setSheetBusy] = useState(false);
  const [sheetError, setSheetError] = useState<string | null>(null);
  const [servingPick, setServingPick] = useState<Serving | null>(null);
  const closeSheet = () => {
    setSheet(null);
    setSheetError(null);
    setServingPick(null);
  };
  const inSheet = async (fn: () => Promise<void>) => {
    setSheetBusy(true);
    setSheetError(null);
    const r = await save(fn);
    setSheetBusy(false);
    if (!r.ok) return setSheetError(errorMessage(r.error));
    closeSheet();
    await refresh();
  };
  const recipes: Recipe[] = recipesQ.data ?? [];
  const attemptRef = useRef<AddAttempt>({ before: null });
  useEffect(() => {
    attemptRef.current = { before: null };
  }, [sheet]);

  // ---- altri servizi del giorno ----
  const [adding, setAdding] = useState<ServiceType | null>(null);
  const [addError, setAddError] = useState<unknown>(null);
  const addOther = async (t: ServiceType) => {
    setAdding(t);
    setAddError(null);
    const u = settings.data?.usual_covers?.[t];
    const r = await save(() => ops.createOther(t, u ?? null));
    setAdding(null);
    if (!r.ok) return setAddError(r.error);
    await refresh();
  };

  // ---- passo 2 ----
  const menuQ = useQuery({
    queryKey: [...keys.planAll(sid), "menu", date, date, ""],
    queryFn: () => planApi.menu(sid, date, date),
    enabled: step === 2 && isISODate(date),
    retry: false,
  });
  const pdfQ = useMenuPdf(sid, date, menuQ.data, step === 2);
  const pushedStep2 = useRef(false);

  const planUrl = `/s/${sid}/pianifica?data=${date}&servizio=${type}`;
  const ordersHref = `${planUrl}&vista=ordinare`;
  const anyDishInDay = day.some((s) => s.dishes.length > 0) || shown.length > 0;
  // un salvataggio dei coperti fallito: i pulsanti non vanno avanti e la riga dice perché
  const saveProblem = anyError
    ? { text: "Coperti non salvati: scegli cosa fare sotto il numero.", blocking: true }
    : null;
  // finché i cicli non sono arrivati non si può dire «nessun piatto»: potrebbero essere lì
  const cyclesPending = canWrite && !hasDishes && (cyclesQ.isLoading || cyclesQ.isError);
  const note =
    step === 1 && dayQ.data
      ? (saveProblem ??
        (cyclesPending
          ? null
          : footNote({
              dishes: shown.length,
              anyDishInDay,
              covers: existing ? existing.covers : coversNumber,
              willCreate,
              type,
              from: origin?.kind === "copia" ? "copiati da un altro giorno" : "del ciclo",
            })))
      : null;

  const showMenu = () => {
    pushedStep2.current = true;
    goStep(2);
  };
  const goMenu = () =>
    afterSaves(() => {
      if (!willCreate) return showMenu();
      void act(
        async () => void (await ops.ensure()),
        () => {
          setDraft((d) => {
            const { [type]: _c, ...covers } = d.covers;
            const { [type]: _o, ...origins } = d.origin;
            return { ...d, covers, origin: origins };
          });
          showMenu();
        },
      );
    });
  const leave = (to: string) => afterSaves(() => navigate(to));

  const originLabel = (() => {
    if (origin?.kind === "ciclo") {
      const c = cycles.find((x) => x.id === origin.cycleId);
      return c ? `Dal ciclo «${c.name}», giorno ${cycleDayFor(c, date)}` : "Dal ciclo";
    }
    if (origin?.kind === "copia") {
      const s = copySource;
      return s
        ? `Copia di ${formatDateLong(s.date)}, ${SERVICE_LABEL[s.service_type]}`
        : "Copia da un altro giorno";
    }
    if (origin?.kind === "zero") return "Lista vuota";
    return null;
  })();
  const cycleDay =
    origin?.kind === "ciclo"
      ? cycleDayFor(
          cycles.find((c) => c.id === origin.cycleId),
          date,
        )
      : null;
  const multiCycle =
    needsOrigin &&
    origin === null &&
    cycles.filter((c) => cycleSlot(c, date, type).dishes.length > 0).length > 1;

  if (step === 2) {
    return (
      <WizardShell
        className="sv"
        step={2}
        total={2}
        title="Menu da stampare"
        exitTo={planUrl}
        exitLabel="Pianifica"
        back={{
          label: "Indietro",
          onClick: () => {
            if (pushedStep2.current) {
              pushedStep2.current = false;
              navigate(-1);
            } else goStep(1, true);
          },
        }}
        primary={{
          label: "Stampa",
          onClick: () => window.print(),
          disabled: !menuQ.data || menuQ.data.days.length === 0,
        }}
      >
        <MenuStep
          sid={sid}
          date={date}
          menuQ={menuQ}
          pdfQ={pdfQ}
          ordersHref={ordersHref}
          onBackToDishes={() => goStep(1, true)}
        />
      </WizardShell>
    );
  }

  const stepper = (
    <div className="sv-date">
      <IconButton
        icon={ChevronLeft}
        label="Giorno prima"
        onClick={() => afterSaves(() => setParams({ data: addDays(date, -1) }))}
      />
      <label className="sv-date-pick">
        <span>{formatDateLong(date)}</span>
        <input
          type="date"
          aria-label="Vai alla data"
          value={date}
          onChange={(e) =>
            isISODate(e.target.value) && afterSaves(() => setParams({ data: e.target.value }))
          }
        />
      </label>
      <IconButton
        icon={ChevronRight}
        label="Giorno dopo"
        onClick={() => afterSaves(() => setParams({ data: addDays(date, 1) }))}
      />
    </div>
  );

  const total = shown.length;
  const primaryBlocked =
    !dayQ.data ||
    dayQ.isError ||
    cyclesPending ||
    (note?.blocking ?? false) ||
    opBusy ||
    waiting !== null;

  return (
    <WizardShell
      className="sv"
      step={1}
      total={2}
      title="Coperti e piatti"
      exitTo={planUrl}
      exitLabel="Pianifica"
      onExit={(e) => {
        if (anyDirty || anyError) {
          e.preventDefault();
          afterSaves(() => navigate(planUrl));
        }
      }}
      back={{ label: "Indietro", onClick: () => leave(planUrl) }}
      primary={{
        label: "Vedi il menu",
        onClick: goMenu,
        busy: opBusy || waiting !== null,
        disabled: primaryBlocked,
      }}
      note={note?.text}
      focusKey={step}
    >
      <ReadOnlyNotice />
      {stepper}
      {dayQ.isError ? (
        <div className="sv-load-error">
          <Banner tone="err" role="alert">
            Non riesco a leggere il servizio.
          </Banner>
          <Button onClick={() => void dayQ.refetch()}>Riprova</Button>
        </div>
      ) : !dayQ.data ? (
        <Spinner label="Caricamento del servizio…" />
      ) : (
        <>
          <ul className="sv-covers" aria-label="Coperti">
            {available.map((t) => {
              const svc = day.find((s) => s.service_type === t);
              const info = dishInfo(
                svc,
                t === type ? proposal.length : 0,
                t === type ? cycleDay : null,
              );
              const shared = {
                type: t,
                usual: settings.data?.usual_covers?.[t],
                info,
                selected: t === type,
              };
              return svc ? (
                <ExistingRow
                  key={svc.id}
                  sid={sid}
                  service={svc}
                  onSaved={() => void refresh()}
                  onState={onRowState}
                  register={register}
                  {...shared}
                />
              ) : (
                <NewRow
                  key={t}
                  {...shared}
                  text={t === type ? coversText : ""}
                  onText={(v) => setDraft((d) => ({ ...d, covers: { ...d.covers, [type]: v } }))}
                  onAdd={() => void addOther(t)}
                  canAdd={canWrite}
                  adding={adding === t}
                  addError={adding === null && t !== type ? addError : null}
                />
              );
            })}
          </ul>
          {available.length > 1 && (
            <div className="sv-seg sv-seg-svc" role="group" aria-label="Servizio">
              {available.map((t) => (
                <button
                  key={t}
                  type="button"
                  className="sv-seg-btn"
                  aria-pressed={t === type}
                  onClick={() => afterSaves(() => setParams({ servizio: t }))}
                >
                  {SERVICE_LABEL[t]}
                </button>
              ))}
            </div>
          )}

          {needsOrigin && cyclesQ.isError && (
            <ErrorBox error={cyclesQ.error} onRetry={() => void cyclesQ.refetch()} />
          )}
          {needsOrigin && (
            <div className="sv-origin">
              <p>
                {originLabel ?? "Da dove prendo i piatti?"}
                {origin?.kind === "ciclo" && ` · ${plural(proposal.length, "piatto", "piatti")}`}
              </p>
              <Button size="sm" onClick={() => setSheet({ kind: "source" })}>
                {origin ? "Cambia" : "Scegli"}
              </Button>
            </div>
          )}
          {multiCycle && (
            <SourceList
              cycles={cycles}
              date={date}
              type={type}
              copyServices={copyQ.data ?? []}
              copyLoading={copyQ.isLoading}
              onPick={(o) => setDraft((d) => ({ ...d, origin: { ...d.origin, [type]: o } }))}
            />
          )}

          {opError && <ErrorBox error={opError.error} onRetry={opError.retry} />}
          <Dishes
            groups={groups}
            canWrite={canWrite}
            altTitle={settings.data?.menu_alternatives_title?.trim() || "Alternative"}
            onRemove={remove}
            onChange={(d) => setSheet({ kind: "change", dish: d })}
            onAdd={(c) => setSheet({ kind: "add", course: c })}
            onRestore={(g) => void restore(g)}
            announce={total === 0 && ghosts.length === 0 ? "" : announce}
          />
        </>
      )}

      {sheet?.kind === "add" && (
        <RecipeSheet
          sid={sid}
          title={addTitle(sheet.course)}
          course={sheet.course}
          recipes={recipes}
          recipesState={recipesQ}
          busy={sheetBusy}
          error={sheetError}
          serving={
            solo
              ? undefined
              : {
                  value: servingPick ?? commonServing(shown, sheet.course, solo),
                  onChange: setServingPick,
                }
          }
          onClose={closeSheet}
          onPick={(r) =>
            void inSheet(() =>
              ops.add(
                sheet.course,
                r,
                solo ? "buffet" : (servingPick ?? commonServing(shown, sheet.course, solo)),
                nextSort(shown, sheet.course, ghosts),
                attemptRef.current,
              ),
            )
          }
        />
      )}
      {sheet?.kind === "change" && (
        <RecipeSheet
          sid={sid}
          title={`Al posto di ${sheet.dish.name}`}
          course={sheet.dish.course}
          recipes={recipes}
          recipesState={recipesQ}
          currentRecipe={sheet.dish.recipe}
          busy={sheetBusy}
          error={sheetError}
          onClose={closeSheet}
          onPick={(r) => void inSheet(() => ops.change(sheet.dish, r))}
        />
      )}
      {sheet?.kind === "source" && (
        <SourceSheet
          cycles={cycles}
          date={date}
          type={type}
          copyServices={copyQ.data ?? []}
          copyLoading={copyQ.isLoading}
          onPick={(o) => setDraft((d) => ({ ...d, origin: { ...d.origin, [type]: o } }))}
          onClose={closeSheet}
        />
      )}
    </WizardShell>
  );
}

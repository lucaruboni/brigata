import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import { errorMessage } from "../../api/client";
import { cycles as api, recipes as recipesApi } from "../../api/resources";
import type { Course, MenuCycle, Recipe, ServiceType, Serving } from "../../api/types";
import { Sheet } from "../../components/Sheet";
import { WizardShell, useWizardStep } from "../../components/Wizard";
import { Banner, Button, ErrorBox, Spinner, TextField } from "../../components/ui";
import { useStructure } from "../../hooks/auth";
import { keys, useRecipes, useSettings } from "../../hooks/queries";
import { useSave, type SaveResult } from "../../hooks/save";
import { WEEKDAYS_LONG, parseISO, todayISO } from "../../lib/dates";
import {
  COURSES,
  COURSE_LABEL,
  COURSE_SINGULAR,
  SERVICE_LABEL,
  SERVICE_TYPES,
  SERVING_LABEL,
} from "../../lib/labels";
import { plural } from "../../lib/plural";
import { CycleDaysFlow } from "./CycleDaysFlow";
import { useFreshCycles } from "./CycleFillPage";
import { RecipeSearch } from "./RecipeSearch";
import { bulkChunks, canonical, inferSchemes, newKey, type Schemes } from "./daysModel";
import { normalizeName } from "./dishSearch";
import { ensureRecipes } from "./newRecipes";
import { CountStepper, SchemeEditor, SwitchRow } from "./parts";
import {
  QUICK_LENGTHS,
  STEP_BASICS,
  STEP_CHECK,
  STEP_COURSES,
  STEP_DAYS,
  WIZARD_STEPS,
  buildFixedDishes,
  buildParticipation,
  clearDraft,
  draftHasWork,
  kindFor,
  lengthOf,
  loadCycleLocal,
  loadDraft,
  newState,
  replaceAll,
  saveCycleLocal,
  saveDraft,
  validateBasics,
  validatePercent,
  workFromLegacyDays,
  type BasicsError,
  type FixedDish,
  type WizardState,
} from "./wizardModel";

const SERVINGS: Serving[] = ["alternativa", "tutti", "buffet"];
const timeOf = (iso: string) =>
  iso ? new Date(iso).toLocaleTimeString("it-IT", { hour: "2-digit", minute: "2-digit" }) : "";

/** Percorso «Nuovo ciclo guidato»: Nome e durata, Portate, Giorni, Controllo. Il ciclo si crea alla fine di «Portate». */
export function CycleWizardPage() {
  const { sid, canWrite } = useStructure();
  const settings = useSettings(sid);
  const recipes = useRecipes(sid);
  const { q: cycles, ready } = useFreshCycles(sid);
  const [params] = useSearchParams();
  const urlCycle = Number(params.get("ciclo")) || null;
  const services: ServiceType[] = useMemo(
    () => (settings.data?.services?.length ? settings.data.services : SERVICE_TYPES),
    [settings.data],
  );
  const initialDraft = useMemo(() => loadDraft(sid), [sid]);
  // il percorso riprende da un ciclo scelto dall'elenco («Da finire») se non è quello della bozza
  const adopting = urlCycle !== null && initialDraft?.state.createdId !== urlCycle;
  const [state, setStateRaw] = useState<WizardState | null>(null);
  const [fromDraft, setFromDraft] = useState(false);

  useEffect(() => {
    if (state || !settings.data) return;
    if (adopting) {
      if (!ready) return;
      const c = cycles.data?.find((x) => x.id === urlCycle);
      if (!c) return;
      const s = newState(services, c.start_date);
      const local = loadCycleLocal(sid, c.id);
      const known = new Set(c.dishes.map((d) => d.service_type));
      setStateRaw({
        ...s,
        name: c.name,
        lengthChoice: "custom",
        customLength: String(c.length_days),
        services: known.size > 0 ? services.filter((x) => known.has(x)) : services,
        schemes: local?.schemes ?? inferSchemes(c, services),
        createdId: c.id,
      });
      return;
    }
    if (initialDraft && draftHasWork(initialDraft.state)) {
      setStateRaw({
        ...initialDraft.state,
        services: initialDraft.state.services.filter((x) => services.includes(x)),
      });
      setFromDraft(true);
    } else setStateRaw(newState(services, todayISO()));
  }, [state, settings.data, adopting, ready, cycles.data, urlCycle, services, initialDraft, sid]);

  const setState = (fn: (s: WizardState) => WizardState) => setStateRaw((s) => (s ? fn(s) : s));

  // numeri delle portate: se la struttura ha già un ciclo, si parte dai suoi (e lo si dice)
  const seeded = useRef(false);
  useEffect(() => {
    if (seeded.current || !state || fromDraft || adopting || !ready || !cycles.data) return;
    seeded.current = true;
    if (state.createdId !== null || state.name.trim() !== "") return;
    const source = [...cycles.data]
      .filter((c) => c.dishes.some((d) => d.sort < 100))
      .sort((a, b) => Number(b.active) - Number(a.active))[0];
    if (!source) return;
    setState((s) => ({ ...s, schemes: inferSchemes(source, services), schemeFrom: source.name }));
  }, [state, fromDraft, adopting, ready, cycles.data, services]);

  // bozza: salvata a ogni modifica (non per un ciclo ripreso dall'elenco)
  const [draftFailed, setDraftFailed] = useState(false);
  const [savedAt, setSavedAt] = useState(initialDraft?.savedAt ?? "");
  useEffect(() => {
    if (!state || adopting || !draftHasWork(state)) return;
    const ok = saveDraft(sid, state);
    setDraftFailed(!ok);
    if (ok) setSavedAt(new Date().toISOString());
  }, [sid, state, adopting]);

  if (!canWrite)
    return (
      <div className="page">
        <Banner tone="warn">Il tuo ruolo non può creare cicli.</Banner>
      </div>
    );
  if (settings.isLoading || !state || (adopting && !ready)) {
    if (adopting && ready && cycles.data && !cycles.data.some((c) => c.id === urlCycle))
      return (
        <div className="page">
          <Banner tone="warn">Ciclo non trovato.</Banner>
        </div>
      );
    if (settings.isError)
      return <ErrorBox error={settings.error} onRetry={() => void settings.refetch()} />;
    return <Spinner />;
  }
  return (
    <WizardBody
      sid={sid}
      state={state}
      setState={setState}
      setStateRaw={setStateRaw}
      services={services}
      recipes={recipes.data ?? []}
      cycles={cycles.data ?? []}
      fetching={cycles.isFetching}
      fetchFailed={cycles.isError}
      draftLine={
        fromDraft && !adopting && draftHasWork(state) ? { savedAt, failed: draftFailed } : null
      }
      draftFailed={draftFailed}
      adopting={adopting}
    />
  );
}

function WizardBody({
  sid,
  state,
  setState,
  setStateRaw,
  services,
  recipes,
  cycles,
  fetching,
  fetchFailed,
  draftLine,
  draftFailed,
  adopting,
}: {
  sid: number;
  state: WizardState;
  setState: (fn: (s: WizardState) => WizardState) => void;
  setStateRaw: (s: WizardState) => void;
  services: ServiceType[];
  recipes: Recipe[];
  cycles: MenuCycle[];
  fetching: boolean;
  fetchFailed: boolean;
  draftLine: { savedAt: string; failed: boolean } | null;
  draftFailed: boolean;
  adopting: boolean;
}) {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const { save } = useSave();
  const [step] = useWizardStep(4);
  const [params, setParams] = useSearchParams();
  const urlCycle = Number(params.get("ciclo")) || null;
  const cycleId = urlCycle ?? state.createdId;
  const created = cycleId !== null;
  const cycle = cycleId !== null ? cycles.find((c) => c.id === cycleId) : undefined;

  const toStep = (n: number, extra: Record<string, string | null> = {}, replace = false) =>
    setParams(
      (prev) => {
        const p = new URLSearchParams(prev);
        if (n <= 1) p.delete("passo");
        else p.set("passo", String(n));
        for (const [k, v] of Object.entries(extra)) {
          if (v === null) p.delete(k);
          else p.set(k, v);
        }
        return p;
      },
      { replace },
    );

  // da «Giorni» in poi serve un ciclo: se manca, si torna a «Portate»
  useEffect(() => {
    if (step >= STEP_DAYS && cycleId === null) toStep(STEP_COURSES, {}, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [step, cycleId]);
  // il ciclo della bozza non esiste più sul server: si potrà crearne uno nuovo
  const gone = created && !fetching && !cycle && !fetchFailed && cycles.length >= 0;
  useEffect(() => {
    if (gone && state.createdId !== null && !adopting) setState((s) => ({ ...s, createdId: null }));
  }, [gone, state.createdId, adopting, setState]);
  useEffect(() => {
    if (state.createdId !== null && urlCycle === null && step >= STEP_DAYS)
      toStep(step, { ciclo: String(state.createdId) }, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const restart = () => {
    clearDraft(sid);
    setStateRaw(newState(services, todayISO()));
    toStep(STEP_BASICS, { ciclo: null, giorno: null }, true);
  };
  const [askRestart, setAskRestart] = useState(false);

  if (step >= STEP_DAYS) {
    if (cycleId === null) return <Spinner />;
    if (!cycle) {
      if (fetching) return <Spinner />;
      return (
        <div className="page">
          <Banner tone="warn">
            Il ciclo non c'è più sul server.{" "}
            <Button onClick={() => toStep(STEP_COURSES, { ciclo: null, giorno: null }, true)}>
              Torna alle portate
            </Button>
          </Banner>
        </div>
      );
    }
    return (
      <CycleDaysFlow
        key={cycle.id}
        sid={sid}
        cycle={cycle}
        services={services}
        recipes={recipes}
        fetching={fetching}
        fetchFailed={fetchFailed}
        mode="wizard"
        view={step === STEP_CHECK ? "check" : "days"}
        goView={(v) => toStep(v === "check" ? STEP_CHECK : STEP_DAYS)}
        title="Giorni"
        lead={`${cycle.name} · ${plural(cycle.length_days, "giorno", "giorni")}`}
        exitTo={`/s/${sid}/cicli`}
        exitLabel="Menu ciclici"
        onBack={() => toStep(STEP_COURSES)}
        activateOnFinish
        onFinished={() => clearDraft(sid)}
        initialSchemes={state.schemes}
      />
    );
  }

  return (
    <>
      {step === STEP_BASICS ? (
        <BasicsStep
          sid={sid}
          state={state}
          setState={setState}
          services={services}
          created={created}
          draftLine={draftLine}
          onRestart={() => setAskRestart(true)}
          onNext={() => toStep(STEP_COURSES)}
          onExit={() => navigate(`/s/${sid}/cicli`)}
        />
      ) : (
        <CoursesStep
          sid={sid}
          state={state}
          setState={setState}
          services={services}
          recipes={recipes}
          cycleId={cycleId}
          draftFailed={draftFailed}
          onBack={() => toStep(STEP_BASICS)}
          onCreated={(id) => toStep(STEP_DAYS, { ciclo: String(id), giorno: "1" })}
          onBadBasics={() => toStep(STEP_BASICS, {}, true)}
          save={save}
          qc={qc}
        />
      )}
      {askRestart && (
        <Sheet
          title="Ricominciare da capo?"
          onClose={() => setAskRestart(false)}
          footer={
            <>
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => setAskRestart(false)}
              >
                Tieni la bozza
              </button>
              <button
                type="button"
                className="btn btn-danger"
                onClick={() => {
                  setAskRestart(false);
                  restart();
                }}
              >
                Cancella la bozza
              </button>
            </>
          }
        >
          <p>
            Cancellare la bozza di «{state.name.trim() || "ciclo senza nome"}»?
            {state.fixed.length > 0 &&
              ` Ci sono ${plural(state.fixed.length, "piatto uguale tutti i giorni", "piatti uguali tutti i giorni")} già scelti.`}
            {state.createdId !== null &&
              " Il ciclo già creato resta nell'elenco dei cicli come «Da finire»."}
          </p>
        </Sheet>
      )}
    </>
  );
}

// ---------- Passo 1: nome e durata ----------
function BasicsStep({
  sid,
  state,
  setState,
  services,
  created,
  draftLine,
  onRestart,
  onNext,
  onExit,
}: {
  sid: number;
  state: WizardState;
  setState: (fn: (s: WizardState) => WizardState) => void;
  services: ServiceType[];
  created: boolean;
  draftLine: { savedAt: string; failed: boolean } | null;
  onRestart: () => void;
  onNext: () => void;
  onExit: () => void;
}) {
  const [shown, setShown] = useState(false);
  const errors = validateBasics(state);
  const err = (f: BasicsError["field"]) =>
    shown ? errors.find((e) => e.field === f)?.message : undefined;
  const set = <K extends keyof WizardState>(k: K, v: WizardState[K]) =>
    setState((s) => ({ ...s, [k]: v }));
  const length = lengthOf(state);
  const root = useRef<HTMLDivElement>(null);

  const next = () => {
    if (errors.length > 0) {
      setShown(true);
      const f = errors[0].field;
      window.setTimeout(
        () => root.current?.querySelector<HTMLElement>(`[data-wz="${f}"]`)?.focus(),
        0,
      );
      return;
    }
    onNext();
  };
  const dayName = state.start
    ? WEEKDAYS_LONG[(parseISO(state.start).getDay() + 6) % 7].toLowerCase()
    : "";
  return (
    <WizardShell
      step={STEP_BASICS}
      total={4}
      title={WIZARD_STEPS[0]}
      lead={
        draftLine ? (
          <>
            Bozza salvata{" "}
            {draftLine.savedAt ? `alle ${timeOf(draftLine.savedAt)}` : "su questo telefono"} ·{" "}
            <button type="button" className="wzc-link" onClick={onRestart}>
              Ricomincia
            </button>
          </>
        ) : undefined
      }
      exitTo={`/s/${sid}/cicli`}
      exitLabel="Menu ciclici"
      back={{ label: "Indietro", onClick: onExit }}
      primary={{ label: "Avanti", onClick: next }}
      note={
        draftLine?.failed
          ? "Questo telefono non riesce a tenere la bozza: non chiudere la pagina."
          : undefined
      }
    >
      <div
        className="wzc-form"
        ref={root}
        onKeyDown={(e) => {
          // Invio nel nome (anche il tasto «avanti» della tastiera del telefono): chiude la tastiera e prosegue
          if (e.key === "Enter" && (e.target as HTMLElement).matches?.('input[data-wz="name"]')) {
            e.preventDefault();
            (e.target as HTMLElement).blur();
            next();
          }
        }}
      >
        {created && (
          <p className="wzc-info">
            Il ciclo è già stato creato: nome, durata e servizi non si cambiano più da qui.
          </p>
        )}
        <TextField
          label="Nome del ciclo"
          value={state.name}
          disabled={created}
          placeholder="Es. Menu invernale"
          data-wz="name"
          error={err("name")}
          autoComplete="off"
          enterKeyHint="next"
          onChange={(e) => set("name", e.target.value)}
        />
        <fieldset className="wzc-fieldset" aria-describedby="wzc-len-hint">
          <legend className="field-label">Durata in giorni</legend>
          <div className="wzc-seg wzc-seg-5" role="radiogroup" aria-label="Durata in giorni">
            {[...QUICK_LENGTHS, "custom" as const].map((n) => {
              const on = state.lengthChoice === n;
              return (
                <label key={n} className={on ? "is-on" : ""}>
                  <input
                    type="radio"
                    name="wzc-length"
                    data-wz={n === 7 ? "length" : undefined}
                    disabled={created}
                    checked={on}
                    onChange={() => set("lengthChoice", n)}
                  />
                  {n === "custom" ? "Altra" : n}
                </label>
              );
            })}
          </div>
          {state.lengthChoice === "custom" && (
            <div className="wzc-custom-len">
              <CountStepper
                name="Giorni"
                fieldLabel="Quanti giorni"
                value={Number(state.customLength) || 0}
                max={90}
                onChange={(n) => set("customLength", String(n))}
              />
            </div>
          )}
          <p
            id="wzc-len-hint"
            className={err("length") ? "field-error" : "field-hint"}
            role={err("length") ? "alert" : undefined}
          >
            {err("length") ??
              (length >= 1 && length <= 90
                ? `Dura ${plural(length, "giorno", "giorni")} e poi ricomincia dal giorno 1.`
                : "")}
          </p>
        </fieldset>
        <TextField
          label="Il giorno 1 è"
          type="date"
          value={state.start}
          disabled={created}
          data-wz="start"
          error={err("start")}
          hint={dayName || undefined}
          onChange={(e) => set("start", e.target.value)}
        />
        {services.length > 1 && (
          <fieldset className="wzc-fieldset">
            <legend className="field-label">Servizi</legend>
            {services.map((sv) => (
              <SwitchRow
                key={sv}
                label={SERVICE_LABEL[sv]}
                checked={state.services.includes(sv)}
                disabled={created}
                onChange={(on) =>
                  set(
                    "services",
                    services.filter((x) => (x === sv ? on : state.services.includes(x))),
                  )
                }
              />
            ))}
            {err("services") && (
              <p className="field-error" role="alert" data-wz="services" tabIndex={-1}>
                {err("services")}
              </p>
            )}
          </fieldset>
        )}
      </div>
    </WizardShell>
  );
}

// ---------- Passo 2: portate e piatti uguali tutti i giorni ----------
function CoursesStep({
  sid,
  state,
  setState,
  services,
  recipes,
  cycleId,
  draftFailed,
  onBack,
  onCreated,
  onBadBasics,
  save,
  qc,
}: {
  sid: number;
  state: WizardState;
  setState: (fn: (s: WizardState) => WizardState) => void;
  services: ServiceType[];
  recipes: Recipe[];
  cycleId: number | null;
  draftFailed: boolean;
  onBack: () => void;
  onCreated: (id: number) => void;
  onBadBasics: () => void;
  save: ReturnType<typeof useSave>["save"];
  qc: ReturnType<typeof useQueryClient>;
}) {
  const [adding, setAdding] = useState(false);
  const [removed, setRemoved] = useState<{ fixed: FixedDish; index: number } | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const running = useRef(false);
  const stateRef = useRef(state);
  stateRef.current = state;
  const created = cycleId !== null;
  const total = state.services.length;
  const shownServices = services.filter((s) => state.services.includes(s));

  // dal momento in cui il ciclo esiste, il percorso lo sa: «setupDone: false» = piatti uguali e partecipazione
  // ancora da salvare (se non riescono, «Riprova» li salva; «Continua» non li salterebbe in silenzio)
  const remember = (id: number) =>
    setState((s) => ({ ...s, createdId: id, creating: null, setupDone: false }));
  /** Il ciclo appena creato entra subito nell'elenco in memoria: finché non si rilegge, il percorso non lo crede sparito. */
  const primeCache = (c: MenuCycle) =>
    qc.setQueryData<MenuCycle[]>(keys.cycles(sid), (old) =>
      old && !old.some((x) => x.id === c.id) ? [...old, c] : old,
    );

  /** Un ciclo con questo nome, mai riempito, creato poco fa da un tentativo senza esito noto. */
  const findOrphan = async (): Promise<number | null> => {
    const list = await api.list(sid);
    const s = stateRef.current;
    qc.setQueryData(keys.cycles(sid), list);
    const hit = list.find(
      (c) =>
        !c.active &&
        c.dishes.length === 0 &&
        c.name === s.name.trim() &&
        c.start_date === s.start &&
        c.length_days === lengthOf(s),
    );
    return hit?.id ?? null;
  };

  const run = async () => {
    if (running.current) return; // un doppio tocco non crea due cicli
    running.current = true;
    setBusy(true);
    setFailure(null);
    try {
      let s = stateRef.current;
      if (validateBasics(s).length > 0) {
        onBadBasics();
        return;
      }
      let id = cycleId;
      if (id === null) {
        // prima i piatti uguali tutti i giorni che hanno solo il nome: si creano (una volta per nome)
        const fresh = s.fixed.filter((f) => f.recipeId === null);
        if (fresh.length > 0) {
          const out = await ensureRecipes(
            fresh.map((f) => ({
              norm: normalizeName(f.recipeName),
              name: f.recipeName,
              course: f.course,
            })),
            {
              list: () => recipesApi.list(sid),
              create: (b) =>
                recipesApi.create(sid, {
                  ...b,
                  reference_portions: "1",
                  quantities_approximate: false,
                  procedure: "",
                  lines: [],
                }),
            },
          );
          const bad = [...out.values()].find((o) => !o.ok);
          setState((cur) => ({
            ...cur,
            fixed: cur.fixed.map((f) => {
              const o = f.recipeId === null ? out.get(normalizeName(f.recipeName)) : undefined;
              return o?.ok ? { ...f, recipeId: o.recipe.id, recipeName: o.recipe.name } : f;
            }),
          }));
          if (bad && !bad.ok) {
            setFailure(
              `Non riesco a creare un piatto uguale tutti i giorni: ${bad.message} Quello che hai scritto resta su questo telefono.`,
            );
            return;
          }
          s = {
            ...s,
            fixed: s.fixed.map((f) => {
              const o = f.recipeId === null ? out.get(normalizeName(f.recipeName)) : undefined;
              return o?.ok ? { ...f, recipeId: o.recipe.id, recipeName: o.recipe.name } : f;
            }),
          };
        }
        // se un tentativo precedente potrebbe essere arrivato al server, si cerca prima quel ciclo
        if (s.creating) {
          try {
            id = await findOrphan();
          } catch {
            id = null;
          }
          if (id !== null) remember(id);
        }
        if (id === null) {
          setState((cur) => ({ ...cur, creating: new Date().toISOString() }));
          const body = {
            name: s.name.trim(),
            kind: kindFor(lengthOf(s)),
            length_days: lengthOf(s),
            start_date: s.start,
            active: false,
          };
          const r = await save(
            () => api.create(sid, body),
            // «Riprova» dell'intestazione: se riesce, il percorso lo sa e non ne crea un secondo
            (res: SaveResult<MenuCycle>) => {
              if (res.ok) {
                primeCache(res.data);
                remember(res.data.id);
                setFailure(null);
                void qc.invalidateQueries({ queryKey: keys.cycles(sid) });
              }
            },
          );
          if (!r.ok) {
            setFailure(
              `Non riesco a creare il ciclo: ${errorMessage(r.error)} Quello che hai scritto resta su questo telefono.`,
            );
            return;
          }
          id = r.data.id;
          primeCache(r.data);
          remember(id);
        }
      }
      const cid = id as number;
      // piatti uguali tutti i giorni e partecipazione: con `replace`, così «Riprova» non duplica
      const fixed = buildFixedDishes(s);
      if (fixed.length > 0) {
        for (const chunk of bulkChunks(fixed, replaceAll(s))) {
          const r = await save(() => api.bulkDishes(sid, cid, chunk));
          if (!r.ok) {
            setFailure(
              `Il ciclo «${s.name.trim()}» è stato creato, ma non riesco a salvare i piatti uguali tutti i giorni: ${errorMessage(r.error)}`,
            );
            return;
          }
        }
      }
      const courses = buildParticipation(s);
      if (courses.length > 0) {
        const r = await save(() => api.putCourses(sid, cid, courses));
        if (!r.ok) {
          setFailure(
            `Il ciclo «${s.name.trim()}» è stato creato, ma non riesco a salvare la partecipazione: ${errorMessage(r.error)}`,
          );
          return;
        }
      }
      finishSetup(cid, s);
    } finally {
      running.current = false;
      setBusy(false);
    }
  };

  /** I numeri delle portate (e i giorni di una bozza vecchia) passano al ciclo; poi si va ai giorni. */
  const finishSetup = (cid: number, s: WizardState) => {
    const prev = loadCycleLocal(sid, cid);
    let work = prev?.work ?? { edits: {}, base: {} };
    if (s.legacyDays) {
      work = workFromLegacyDays(s.legacyDays, canonical([]));
      setState((cur) => ({ ...cur, legacyDays: undefined }));
    }
    saveCycleLocal(sid, cid, { schemes: s.schemes, work });
    setState((cur) => ({ ...cur, setupDone: true }));
    void qc.invalidateQueries({ queryKey: keys.cycles(sid) });
    onCreated(cid);
  };

  // ciclo creato ma piatti uguali o partecipazione non ancora salvati: si riprova, non si salta
  const pending = created && state.setupDone === false;
  const primary =
    created && !pending
      ? { label: "Continua", onClick: () => finishSetup(cycleId as number, stateRef.current) }
      : {
          label: failure ? "Riprova" : pending ? "Salva e continua" : "Crea il ciclo e compila",
          onClick: () => void run(),
          busy,
        };

  const list = useMemo(() => {
    const l = state.fixed.map((f) => ({ f, removed: false }));
    if (removed) l.splice(removed.index, 0, { f: removed.fixed, removed: true });
    return l;
  }, [state.fixed, removed]);

  const onSchemes = (next: Schemes) => {
    setRemoved(null);
    setState((s) => ({ ...s, schemes: next, schemeFrom: null }));
  };

  return (
    <WizardShell
      step={STEP_COURSES}
      total={4}
      title={WIZARD_STEPS[1]}
      lead="Quanti piatti ci sono di solito in un servizio."
      exitTo={`/s/${sid}/cicli`}
      exitLabel="Menu ciclici"
      back={{ label: "Indietro", onClick: onBack }}
      primary={primary}
      note={
        <>
          {failure && <span className="wzc-warn">{failure}</span>}
          {draftFailed && (
            <span className="wzc-warn">
              {" "}
              Questo telefono non riesce a tenere la bozza: non chiudere la pagina.
            </span>
          )}
        </>
      }
    >
      <div className="wzc-form">
        {state.schemeFrom && <p className="wzc-info">Numeri presi da «{state.schemeFrom}».</p>}
        <SchemeEditor schemes={state.schemes} services={shownServices} onChange={onSchemes} />
        <section className="wzc-fixed-block" aria-label="Piatti uguali tutti i giorni">
          <div className="wzc-block-row">
            <h3 className="wzc-block-h">Piatti uguali tutti i giorni</h3>
            {!created && (
              <button type="button" className="wzc-act" onClick={() => setAdding(true)}>
                + Aggiungi
              </button>
            )}
          </div>
          {created && !pending ? (
            <p className="muted">
              Quelli già nel ciclo si vedono in ogni giorno e si cambiano dal dettaglio del ciclo.
            </p>
          ) : list.length === 0 ? (
            <p className="muted">Nessuno. Per esempio le insalate del buffet.</p>
          ) : (
            <ul className="wzc-fixed-list plain-list" aria-label="Piatti uguali tutti i giorni">
              {list.map(({ f, removed: gone }) => (
                <li key={f.key} className={`wzc-fixed-row ${gone ? "is-removed" : ""}`}>
                  <span className="wzc-fixed-text">
                    <strong>{f.recipeName}</strong>
                    {f.recipeId === null && <span className="wzc-tag">nuovo</span>}
                    <span className="muted">
                      {COURSE_SINGULAR[f.course]} · {SERVING_LABEL[f.serving]} ·{" "}
                      {f.services.map((s) => SERVICE_LABEL[s].toLowerCase()).join(", ")}
                    </span>
                  </span>
                  {gone ? (
                    <button
                      type="button"
                      className="wzc-act"
                      aria-label={`Annulla: rimetti ${f.recipeName}`}
                      onClick={() => {
                        setState((s) => {
                          const next = [...s.fixed];
                          next.splice(removed?.index ?? next.length, 0, f);
                          return { ...s, fixed: next };
                        });
                        setRemoved(null);
                      }}
                    >
                      Annulla
                    </button>
                  ) : (
                    <button
                      type="button"
                      className="wzc-act"
                      aria-label={`Togli ${f.recipeName}`}
                      onClick={() => {
                        const index = state.fixed.findIndex((x) => x.key === f.key);
                        setRemoved({ fixed: f, index });
                        setState((s) => {
                          const rest = s.fixed.filter((x) => x.key !== f.key);
                          const participation = { ...s.participation };
                          if (!rest.some((x) => x.course === f.course))
                            delete participation[f.course];
                          return { ...s, fixed: rest, participation };
                        });
                      }}
                    >
                      Togli
                    </button>
                  )}
                </li>
              ))}
            </ul>
          )}
        </section>
        {total === 0 && <p className="field-error">Scegli almeno un servizio nel passo 1.</p>}
      </div>
      {adding && (
        <FixedSheet
          state={state}
          recipes={recipes}
          onClose={() => setAdding(false)}
          onAdd={(f, percent) => {
            setRemoved(null);
            setState((s) => ({
              ...s,
              fixed: [...s.fixed, f],
              participation: { ...s.participation, [f.course]: percent },
            }));
            setAdding(false);
          }}
        />
      )}
    </WizardShell>
  );
}

/** «+ Aggiungi»: piatto (ricerca), portata, tipo di servizio, servizi, quanti ospiti lo prendono. */
function FixedSheet({
  state,
  recipes,
  onClose,
  onAdd,
}: {
  state: WizardState;
  recipes: Recipe[];
  onClose: () => void;
  onAdd: (f: FixedDish, percent: string) => void;
}) {
  const [dish, setDish] = useState<{ id: number | null; name: string } | null>(null);
  const [course, setCourse] = useState<Course>("altro");
  const [serving, setServing] = useState<Serving>("alternativa");
  const [on, setOn] = useState<ServiceType[]>(state.services);
  const [percent, setPercent] = useState(state.participation["altro"] ?? "");
  const [shown, setShown] = useState(false);
  const errors = {
    dish: dish ? undefined : "Scegli il piatto.",
    services: on.length > 0 ? undefined : "Scegli almeno un servizio.",
    percent: validatePercent(percent)
      ? undefined
      : "Scrivi un numero da 0 a 100, al massimo con 2 decimali.",
  };
  const submit = () => {
    setShown(true);
    if (errors.dish || errors.services || errors.percent) return;
    onAdd(
      {
        key: newKey("f"),
        recipeId: dish?.id ?? null,
        recipeName: dish?.name ?? "",
        course,
        serving,
        services: on,
      },
      percent.trim(),
    );
  };
  return (
    <Sheet title="Piatto uguale tutti i giorni" onClose={onClose}>
      <div className="wzc-form">
        {dish ? (
          <div className="wzc-picked">
            <span>
              <strong>{dish.name}</strong>
              {dish.id === null && <span className="wzc-tag">nuovo</span>}
            </span>
            <button type="button" className="wzc-act" onClick={() => setDish(null)}>
              Cambia
            </button>
          </div>
        ) : (
          <>
            <RecipeSearch
              recipes={recipes}
              course={course}
              autoFocus
              allowNew
              onPick={(r) => {
                setDish({ id: r.id, name: r.name });
                setCourse(r.category);
                setPercent(state.participation[r.category] ?? "");
              }}
              onNew={(name) => setDish({ id: null, name })}
            />
            {shown && errors.dish && (
              <p className="field-error" role="alert">
                {errors.dish}
              </p>
            )}
          </>
        )}
        <label className="field">
          <span className="field-label">Portata</span>
          <select
            value={course}
            onChange={(e) => {
              const c = e.target.value as Course;
              setCourse(c);
              setPercent(state.participation[c] ?? "");
            }}
          >
            {COURSES.map((c) => (
              <option key={c} value={c}>
                {COURSE_LABEL[c]}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          <span className="field-label">Tipo di servizio</span>
          <select value={serving} onChange={(e) => setServing(e.target.value as Serving)}>
            {SERVINGS.map((sv) => (
              <option key={sv} value={sv}>
                {SERVING_LABEL[sv]}
              </option>
            ))}
          </select>
        </label>
        {state.services.length > 1 && (
          <fieldset className="wzc-fieldset">
            <legend className="field-label">Servizi</legend>
            {state.services.map((sv) => (
              <SwitchRow
                key={sv}
                label={SERVICE_LABEL[sv]}
                checked={on.includes(sv)}
                onChange={(v) =>
                  setOn(state.services.filter((x) => (x === sv ? v : on.includes(x))))
                }
              />
            ))}
            {shown && errors.services && (
              <p className="field-error" role="alert">
                {errors.services}
              </p>
            )}
          </fieldset>
        )}
        <label className="field">
          <span className="field-label">Quanti ospiti lo prendono (%)</span>
          <input
            type="text"
            inputMode="decimal"
            placeholder="vuoto = tutti"
            value={percent}
            aria-invalid={shown && errors.percent ? true : undefined}
            onChange={(e) => setPercent(e.target.value)}
          />
          {shown && errors.percent ? (
            <span className="field-error" role="alert">
              {errors.percent}
            </span>
          ) : (
            <span className="field-hint">Vale per tutti i piatti uguali di questa portata.</span>
          )}
        </label>
        <Button variant="primary" size="lg" onClick={submit}>
          Aggiungi a tutti i giorni
        </Button>
      </div>
    </Sheet>
  );
}

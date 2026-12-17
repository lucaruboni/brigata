import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import { ApiError, errorMessage } from "../../api/client";
import { cycles as api } from "../../api/resources";
import type { Course, ServiceType, Serving } from "../../api/types";
import {
  BackLink,
  Banner,
  Button,
  CheckField,
  DecimalField,
  PageHeader,
  QueryState,
  SelectField,
  TextField,
} from "../../components/ui";
import { ReadOnlyNotice } from "../../components/Layout";
import { useStructure } from "../../hooks/auth";
import { keys, useRecipes, useSettings } from "../../hooks/queries";
import { useSave } from "../../hooks/save";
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
import { RecipePicker } from "../plan/ServiceDialogs";
import { WizardDayStep } from "./WizardDayStep";
import {
  QUICK_LENGTHS,
  WIZARD_STEPS,
  buildDishes,
  buildParticipation,
  cellSummary,
  clearDraft,
  draftHasWork,
  kindFor,
  lengthOf,
  loadDraft,
  newKey,
  newState,
  replaceAll,
  saveDraft,
  validateBasics,
  validatePercent,
  weekdayOfDay,
  type WizardState,
} from "./wizardModel";

const SERVINGS: Serving[] = ["alternativa", "tutti", "buffet"];

/** Wizard «Nuovo ciclo»: nome e durata, schema, piatti fissi, giorno per giorno, riepilogo. */
export function CycleWizardPage() {
  const { sid, canWrite } = useStructure();
  const settings = useSettings(sid);
  const recipes = useRecipes(sid);
  const initialDraft = useMemo(() => loadDraft(sid), [sid]);
  const [choice, setChoice] = useState<"ask" | "go">(
    initialDraft && draftHasWork(initialDraft.state) ? "ask" : "go",
  );
  const [state, setStateRaw] = useState<WizardState | null>(null);
  const services = useMemo(
    () => (settings.data?.services?.length ? settings.data.services : SERVICE_TYPES),
    [settings.data],
  );

  // stato iniziale (o bozza ripresa) quando le impostazioni sono pronte
  useEffect(() => {
    if (state || choice !== "go" || !settings.data) return;
    setStateRaw(newState(services, todayISO()));
  }, [state, choice, settings.data, services]);

  const setState = (fn: (s: WizardState) => WizardState) => setStateRaw((s) => (s ? fn(s) : s));

  // bozza: salvata a ogni modifica
  useEffect(() => {
    if (state && draftHasWork(state)) saveDraft(sid, state);
  }, [sid, state]);

  return (
    <div className="page wz">
      <BackLink to={`/s/${sid}/cicli`}>Menu ciclici</BackLink>
      <PageHeader title="Nuovo ciclo guidato" />
      <ReadOnlyNotice />
      {!canWrite ? (
        <Banner tone="warn">Il tuo ruolo non può creare cicli.</Banner>
      ) : choice === "ask" && initialDraft ? (
        <div className="wz-draft" role="group" aria-label="Bozza trovata">
          <p>
            Hai una bozza di <strong>{initialDraft.state.name || "un ciclo senza nome"}</strong>
            {initialDraft.savedAt
              ? ` salvata il ${new Date(initialDraft.savedAt).toLocaleString("it-IT")}`
              : ""}
            .
          </p>
          <div className="row">
            <Button
              variant="primary"
              onClick={() => {
                setStateRaw(initialDraft.state);
                setChoice("go");
              }}
            >
              Riprendi la bozza
            </Button>
            <Button
              onClick={() => {
                clearDraft(sid);
                setChoice("go");
              }}
            >
              Ricomincia
            </Button>
          </div>
        </div>
      ) : (
        <QueryState query={settings}>
          {state && (
            <WizardBody
              sid={sid}
              state={state}
              setState={setState}
              services={services}
              recipes={recipes.data ?? []}
              onRestart={() => {
                clearDraft(sid);
                setStateRaw(newState(services, todayISO()));
              }}
            />
          )}
        </QueryState>
      )}
    </div>
  );
}

function WizardBody({
  sid,
  state,
  setState,
  services,
  recipes,
  onRestart,
}: {
  sid: number;
  state: WizardState;
  setState: (fn: (s: WizardState) => WizardState) => void;
  services: ServiceType[];
  recipes: import("../../api/types").Recipe[];
  onRestart: () => void;
}) {
  const step = state.step;
  const errors = step === 0 ? validateBasics(state) : [];
  const percentErrors =
    step === 2 && COURSES.some((c) => !validatePercent(state.participation[c] ?? ""));
  const canNext = step === 0 ? errors.length === 0 : step === 2 ? !percentErrors : true;
  const go = (n: number) => {
    setState((s) => ({ ...s, step: n }));
    window.scrollTo?.({ top: 0 });
  };
  return (
    <>
      <nav aria-label="Passi del wizard">
        <p className="wz-stepline">
          Passo {step + 1} di {WIZARD_STEPS.length} · <strong>{WIZARD_STEPS[step]}</strong>
        </p>
        <ol className="wz-steps">
          {WIZARD_STEPS.map((label, i) => (
            <li
              key={label}
              aria-current={i === step ? "step" : undefined}
              className={i < step ? "done" : ""}
            >
              <button
                type="button"
                disabled={i > step && !canNext}
                onClick={() => (i <= step || canNext) && go(i)}
                aria-label={`Passo ${i + 1}: ${label}`}
              >
                <span className="wz-stepnum" aria-hidden="true">
                  {i + 1}
                </span>
                <span className="wz-steplabel">{label}</span>
              </button>
            </li>
          ))}
        </ol>
      </nav>

      <div className="wz-panel">
        {step === 0 && <StepBasics state={state} setState={setState} services={services} />}
        {step === 1 && <StepScheme state={state} setState={setState} />}
        {step === 2 && <StepFixed sid={sid} state={state} setState={setState} recipes={recipes} />}
        {step === 3 && (
          <WizardDayStep sid={sid} state={state} setState={setState} recipes={recipes} />
        )}
        {step === 4 && (
          <StepSummary sid={sid} state={state} setState={setState} onRestart={onRestart} />
        )}
      </div>

      {step < 4 && (
        <div className="wz-footer">
          <Button disabled={step === 0} onClick={() => go(step - 1)}>
            Indietro
          </Button>
          <Button variant="primary" disabled={!canNext} onClick={() => go(step + 1)}>
            Avanti
          </Button>
        </div>
      )}
    </>
  );
}

// ---------- Passo 1 ----------
function StepBasics({
  state,
  setState,
  services,
}: {
  state: WizardState;
  setState: (fn: (s: WizardState) => WizardState) => void;
  services: ServiceType[];
}) {
  const set = <K extends keyof WizardState>(k: K, v: WizardState[K]) =>
    setState((s) => ({ ...s, [k]: v }));
  const length = lengthOf(state);
  const locked = state.createdId !== null;
  const errors = validateBasics(state);
  const kind = kindFor(length);
  return (
    <div className="stack">
      {locked && (
        <Banner tone="info">
          Il ciclo è già stato creato: nome e durata non si cambiano più da qui.
        </Banner>
      )}
      <TextField
        label="Nome del ciclo"
        required
        disabled={locked}
        value={state.name}
        onChange={(e) => set("name", e.target.value)}
        placeholder="Es. Menu invernale"
      />
      <fieldset className="fieldset">
        <legend>Durata</legend>
        <div className="chips" role="radiogroup" aria-label="Durata del ciclo">
          {[...QUICK_LENGTHS, "custom" as const].map((n) => {
            const on = state.lengthChoice === n;
            return (
              <label key={n} className={`chip ${on ? "chip-on" : ""}`}>
                <input
                  type="radio"
                  name="wz-length"
                  disabled={locked}
                  checked={on}
                  onChange={() => set("lengthChoice", n)}
                />
                {n === "custom" ? "Altra durata" : `${n} giorni`}
              </label>
            );
          })}
        </div>
        {state.lengthChoice === "custom" && (
          <DecimalField
            integer
            label="Quanti giorni (1–90)"
            value={state.customLength}
            disabled={locked}
            onChange={(v) => set("customLength", v)}
          />
        )}
        <p className="field-hint">
          {length >= 1 && length <= 90
            ? `Il ciclo dura ${plural(length, "giorno", "giorni")} e poi ricomincia dal giorno 1.`
            : "Scegli una durata tra 1 e 90 giorni."}
          {kind === "settimanale" && " Lo stesso menu si ripete ogni settimana."}
        </p>
      </fieldset>
      <TextField
        label="Data di partenza (giorno 1 del ciclo)"
        type="date"
        required
        disabled={locked}
        value={state.start}
        onChange={(e) => set("start", e.target.value)}
        hint={
          state.start
            ? `Il giorno 1 è ${WEEKDAYS_LONG[(parseISO(state.start).getDay() + 6) % 7].toLowerCase()}.`
            : undefined
        }
      />
      <fieldset className="fieldset">
        <legend>Servizi coinvolti</legend>
        <div className="stack">
          {services.map((sv) => (
            <CheckField
              key={sv}
              label={SERVICE_LABEL[sv]}
              checked={state.services.includes(sv)}
              onChange={(on) =>
                set(
                  "services",
                  services.filter((x) => (x === sv ? on : state.services.includes(x))),
                )
              }
            />
          ))}
        </div>
      </fieldset>
      {errors.length > 0 && state.name !== "" && (
        <p className="field-hint" role="status">
          {errors.join(" ")}
        </p>
      )}
    </div>
  );
}

// ---------- Passo 2 ----------
function StepScheme({
  state,
  setState,
}: {
  state: WizardState;
  setState: (fn: (s: WizardState) => WizardState) => void;
}) {
  const update = (course: Course, patch: Partial<{ count: number; serving: Serving }>) =>
    setState((s) => ({
      ...s,
      scheme: s.scheme.map((r) => (r.course === course ? { ...r, ...patch } : r)),
    }));
  const total = state.scheme.reduce((n, r) => n + r.count, 0);
  return (
    <div className="stack">
      <p className="muted">
        Per ogni portata, quanti piatti a scelta ci sono di solito in un servizio. Nel passo «Giorno
        per giorno» potrai comunque aggiungere o togliere una casella in un giorno particolare.
      </p>
      <ul className="wz-scheme plain-list">
        {state.scheme.map((r) => (
          <li key={r.course} className="wz-scheme-row">
            <span className="wz-scheme-name">{COURSE_LABEL[r.course]}</span>
            <DecimalField
              integer
              label={`Quanti ${COURSE_LABEL[r.course].toLowerCase()} a scelta`}
              value={String(r.count)}
              onChange={(v) =>
                update(r.course, { count: Math.min(20, Math.max(0, Number(v) || 0)) })
              }
            />
            <SelectField
              label={`Tipo di servizio per ${COURSE_LABEL[r.course].toLowerCase()}`}
              value={r.serving}
              onChange={(e) => update(r.course, { serving: e.target.value as Serving })}
            >
              {SERVINGS.map((sv) => (
                <option key={sv} value={sv}>
                  {SERVING_LABEL[sv]}
                </option>
              ))}
            </SelectField>
          </li>
        ))}
      </ul>
      <p className="field-hint">
        {total === 0
          ? "Nessuna casella: userai solo i piatti fissi o aggiungerai le caselle giorno per giorno."
          : `Ogni servizio avrà ${plural(total, "casella", "caselle")} da compilare.`}
      </p>
    </div>
  );
}

// ---------- Passo 3 ----------
function StepFixed({
  sid,
  state,
  setState,
  recipes,
}: {
  sid: number;
  state: WizardState;
  setState: (fn: (s: WizardState) => WizardState) => void;
  recipes: import("../../api/types").Recipe[];
}) {
  const [course, setCourse] = useState<Course>("altro");
  const [serving, setServing] = useState<Serving>("alternativa");
  const [only, setOnly] = useState<ServiceType[]>(state.services);
  const effective = only.filter((s) => state.services.includes(s));
  const withFixed = COURSES.filter((c) => state.fixed.some((f) => f.course === c));
  return (
    <div className="stack">
      <p className="muted">
        Piatti uguali tutti i giorni (per esempio un buffet di insalate o le alternative sempre
        disponibili). Saranno inseriti in ogni giorno del ciclo, senza doverli ripetere. Puoi
        saltare questo passo.
      </p>
      <div className="wz-fixed-form">
        <SelectField
          label="Portata del piatto fisso"
          value={course}
          onChange={(e) => setCourse(e.target.value as Course)}
        >
          {COURSES.map((c) => (
            <option key={c} value={c}>
              {COURSE_SINGULAR[c]}
            </option>
          ))}
        </SelectField>
        <SelectField
          label="Tipo di servizio"
          value={serving}
          onChange={(e) => setServing(e.target.value as Serving)}
        >
          {SERVINGS.map((sv) => (
            <option key={sv} value={sv}>
              {SERVING_LABEL[sv]}
            </option>
          ))}
        </SelectField>
        <fieldset className="fieldset">
          <legend>In quali servizi</legend>
          <div className="row">
            {state.services.map((sv) => (
              <CheckField
                key={sv}
                label={SERVICE_LABEL[sv]}
                checked={effective.includes(sv)}
                onChange={(on) =>
                  setOnly(state.services.filter((x) => (x === sv ? on : effective.includes(x))))
                }
              />
            ))}
          </div>
        </fieldset>
        <RecipePicker
          sid={sid}
          recipes={recipes}
          course={course}
          label="Aggiungi un piatto fisso"
          onPick={(r) =>
            effective.length > 0 &&
            setState((s) => ({
              ...s,
              fixed: [
                ...s.fixed,
                {
                  key: newKey("f"),
                  recipeId: r.id,
                  recipeName: r.name,
                  course,
                  serving,
                  services: effective,
                },
              ],
            }))
          }
        />
        {effective.length === 0 && (
          <p className="field-error">Scegli almeno un servizio per il piatto fisso.</p>
        )}
      </div>

      {state.fixed.length > 0 && (
        <ul className="plain-list wz-fixed-list" aria-label="Piatti fissi">
          {state.fixed.map((f) => (
            <li key={f.key} className="wz-fixed-item">
              <span>
                <strong>{f.recipeName}</strong>
                <span className="muted">
                  {" "}
                  · {COURSE_SINGULAR[f.course]} · {SERVING_LABEL[f.serving]} ·{" "}
                  {f.services.map((s) => SERVICE_LABEL[s]).join(", ")}
                </span>
              </span>
              <Button
                size="sm"
                variant="ghost"
                aria-label={`Togli ${f.recipeName}`}
                onClick={() =>
                  setState((s) => ({ ...s, fixed: s.fixed.filter((x) => x.key !== f.key) }))
                }
              >
                Togli
              </Button>
            </li>
          ))}
        </ul>
      )}

      {withFixed.length > 0 && (
        <fieldset className="fieldset">
          <legend>Partecipazione (facoltativa)</legend>
          <p className="field-hint">
            Quanti ospiti, in percentuale, prendono la portata. Vuoto = tutti (100%). Utile per
            esempio per le alternative della portata «Altro», che scelgono in pochi.
          </p>
          {withFixed.map((c) => (
            <DecimalField
              key={c}
              label={`Partecipazione «${COURSE_LABEL[c]}» (%)`}
              value={state.participation[c] ?? ""}
              unit="%"
              placeholder="100"
              error={validatePercent(state.participation[c] ?? "") ? undefined : "Da 0 a 100."}
              onChange={(v) =>
                setState((s) => ({ ...s, participation: { ...s.participation, [c]: v } }))
              }
            />
          ))}
        </fieldset>
      )}
    </div>
  );
}

// ---------- Passo 5 ----------
function StepSummary({
  sid,
  state,
  setState,
  onRestart,
}: {
  sid: number;
  state: WizardState;
  setState: (fn: (s: WizardState) => WizardState) => void;
  onRestart: () => void;
}) {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const { save } = useSave();
  const length = lengthOf(state);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<{ message: string; created: boolean } | null>(null);

  const rows = useMemo(() => {
    const out = [];
    for (let d = 1; d <= length; d++) {
      out.push({
        day: d,
        cells: state.services.map((sv) => ({ sv, ...cellSummary(state, d, sv) })),
      });
    }
    return out;
  }, [state, length]);
  const totalDishes = rows.reduce((n, r) => n + r.cells.reduce((m, c) => m + c.dishes, 0), 0);
  const totalEmpty = rows.reduce((n, r) => n + r.cells.reduce((m, c) => m + c.empty, 0), 0);

  const run = async () => {
    if (busy) return;
    setBusy(true);
    setFailure(null);
    let id = state.createdId;
    try {
      if (id === null) {
        const r = await save(() =>
          api.create(sid, {
            name: state.name.trim(),
            kind: kindFor(length),
            length_days: length,
            start_date: state.start,
          }),
        );
        if (!r.ok) {
          setFailure({ message: errorMessage(r.error), created: false });
          return;
        }
        id = r.data.id;
        const createdId = id;
        setState((s) => ({ ...s, createdId }));
      }
      const dishes = buildDishes(state);
      // `replace` rende il «Riprova» sicuro: i piatti già inseriti vengono sostituiti, mai duplicati
      const r2 = await save(() =>
        api.bulkDishes(sid, id as number, { dishes, replace: replaceAll(state) }),
      );
      if (!r2.ok) {
        if (r2.error instanceof ApiError && r2.error.kind === "not_found")
          setState((s) => ({ ...s, createdId: null }));
        setFailure({ message: errorMessage(r2.error), created: true });
        return;
      }
      const courses = buildParticipation(state);
      if (courses.length > 0) {
        const r3 = await save(() => api.putCourses(sid, id as number, courses));
        if (!r3.ok) {
          setFailure({ message: errorMessage(r3.error), created: true });
          return;
        }
      }
      clearDraft(sid);
      void qc.invalidateQueries({ queryKey: keys.cycles(sid) });
      navigate(`/s/${sid}/cicli/${id}`);
    } finally {
      setBusy(false);
    }
  };

  const removeCreated = async () => {
    if (state.createdId === null) return;
    const r = await save(() => api.remove(sid, state.createdId as number));
    if (r.ok || (r.error instanceof ApiError && r.error.kind === "not_found")) {
      setState((s) => ({ ...s, createdId: null }));
      setFailure(null);
      void qc.invalidateQueries({ queryKey: keys.cycles(sid) });
    } else setFailure({ message: errorMessage(r.error), created: true });
  };

  return (
    <div className="stack">
      <h3 className="wz-h">
        {state.name || "Ciclo"} · {plural(length, "giorno", "giorni")} ·{" "}
        {plural(totalDishes, "piatto", "piatti")}
      </h3>
      {totalEmpty > 0 && (
        <Banner tone="warn">
          {plural(totalEmpty, "casella è ancora vuota", "caselle sono ancora vuote")}: non verranno
          salvate, ma potrai completarle dopo dal dettaglio del ciclo.
        </Banner>
      )}
      {totalDishes === 0 && (
        <Banner tone="warn">Non c'è ancora nessun piatto: il ciclo verrà creato vuoto.</Banner>
      )}
      <div className="wz-tablewrap">
        <table className="wz-table">
          <caption className="sr-only">Piatti per giorno e servizio</caption>
          <thead>
            <tr>
              <th scope="col">Giorno</th>
              {state.services.map((sv) => (
                <th key={sv} scope="col">
                  {SERVICE_LABEL[sv]}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.day}>
                <th scope="row">
                  {r.day}
                  <span className="muted"> {weekdayOfDay(state.start, r.day).slice(0, 3)}</span>
                </th>
                {r.cells.map((c) => (
                  <td key={c.sv}>
                    {c.dishes}
                    {c.empty > 0 && (
                      <span className="wz-warn" title={`${c.empty} caselle vuote`}>
                        {" "}
                        · {c.empty} vuote
                      </span>
                    )}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {failure && (
        <Banner tone="err">
          <span role="alert">
            {failure.created
              ? `Il ciclo «${state.name}» è stato creato, ma i piatti non sono stati salvati: ${failure.message}`
              : `Il ciclo non è stato creato: ${failure.message}`}
          </span>
        </Banner>
      )}
      <div className="wz-footer">
        <Button disabled={busy} onClick={() => setState((s) => ({ ...s, step: 3 }))}>
          Indietro
        </Button>
        <span className="row">
          {state.createdId !== null && failure && (
            <Button variant="danger" disabled={busy} onClick={() => void removeCreated()}>
              Elimina il ciclo creato
            </Button>
          )}
          <Button variant="primary" busy={busy} onClick={() => void run()}>
            {failure ? "Riprova" : "Crea il ciclo"}
          </Button>
        </span>
      </div>
      {state.createdId === null && (
        <p>
          <Button size="sm" variant="ghost" disabled={busy} onClick={onRestart}>
            Ricomincia da capo
          </Button>
        </p>
      )}
    </div>
  );
}

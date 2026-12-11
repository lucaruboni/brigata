import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Check, ChevronLeft, ListChecks, Printer, Store, X, Zap } from "lucide-react";
import { useNavigate } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { catalog, cycles, ingredients, structures } from "../../api/resources";
import type {
  CatalogEntry,
  CycleKind,
  MenuCycle,
  OnboardingState,
  PlanningMode,
  Recipe,
  ServiceType,
  Structure,
  Supplier,
} from "../../api/types";
import { ConnectionBanner, ConnectionPill } from "../../components/ConnectionBanner";
import { SaveStatus } from "../../components/SaveStatus";
import {
  Banner,
  Button,
  DecimalField,
  FormError,
  IconButton,
  QueryState,
  SelectField,
  TextField,
  fieldError,
  Spinner,
} from "../../components/ui";
import { useStructure } from "../../hooks/auth";
import { keys, useCycles, useProducts, useSettings, useSuppliers } from "../../hooks/queries";
import { useDirtyFlag, useSave } from "../../hooks/save";
import { useDebounced } from "../../hooks/useDebounced";
import { todayISO } from "../../lib/dates";
import { decimalToInput, parseDecimal } from "../../lib/decimal";
import {
  COURSES,
  COURSE_SINGULAR,
  MODE_HELP,
  MODE_LABEL,
  SERVICE_LABEL,
  SERVICE_TYPES,
} from "../../lib/labels";
import { KINDS } from "../cycles/kinds";
import { CsvImport } from "../shared/CsvImport";
import { ProductForm } from "../shared/ProductForm";
import { RecipeForm } from "../shared/RecipeForm";
import { SupplierForm } from "../shared/SupplierForm";
import type { PickedIngredient } from "../shared/IngredientPicker";

interface StepProps {
  sid: number;
  ob: OnboardingState;
  /** Salva il progresso sul server e passa al passo successivo. */
  next: (data?: Record<string, unknown>) => Promise<void>;
  back: () => void;
  quick: boolean;
}

const STEP_TITLES = [
  "Struttura",
  "Tipo di menu",
  "Fornitori",
  "Ingredienti",
  "Prima ricetta",
  "Coperti",
];

/** Punto in cui i passi "montano" i pulsanti Indietro/Avanti fissi in basso. */
const FooterContext = createContext<HTMLElement | null>(null);

export function OnboardingPage() {
  const { sid, canWrite } = useStructure();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const { save } = useSave();
  const q = useQuery({ queryKey: keys.onboarding(sid), queryFn: () => structures.onboarding(sid) });
  const [saveErr, setSaveErr] = useState<unknown>(null);
  const [override, setOverride] = useState<number | null>(null);
  const [footerEl, setFooterEl] = useState<HTMLElement | null>(null);
  const bodyRef = useRef<HTMLDivElement>(null);

  // un passo nuovo si apre sempre dall'inizio
  const ob0 = q.data;
  const stepNow = override ?? Math.min(Math.max(ob0?.current_step || 1, 1), 6);
  useEffect(() => {
    bodyRef.current?.scrollTo({ top: 0 });
  }, [stepNow]);

  const leave = () => navigate(`/s/${sid}/pianifica`);

  const frame = (children: ReactNode, opts: { stepper?: ReactNode; footer?: boolean } = {}) => (
    <div className="wizard" role="region" aria-label="Configurazione guidata">
      <header className="wizard-top">
        <IconButton
          icon={X}
          label="Chiudi e riprendi più tardi"
          filled
          onClick={leave}
          disabled={!canWrite}
        />
        <h1 className="wizard-title">Configura la tua cucina</h1>
        <span className="spacer" />
        <div className="status-cluster">
          <SaveStatus />
          <ConnectionPill />
        </div>
      </header>
      {opts.stepper}
      <div className="wizard-body" ref={bodyRef}>
        <div className="wizard-inner">
          <ConnectionBanner />
          {children}
        </div>
      </div>
      <footer className="wizard-foot" ref={setFooterEl} hidden={!opts.footer} />
    </div>
  );

  if (!canWrite)
    return frame(
      <Banner tone="info">La configurazione guidata è riservata a chef e amministratori.</Banner>,
    );

  return (
    <FooterContext.Provider value={footerEl}>
      <QueryState query={q}>
        {q.data &&
          (() => {
            const ob = q.data;
            const step = stepNow;
            const patch = async (body: Partial<OnboardingState>) => {
              setSaveErr(null);
              const r = await save(() => structures.updateOnboarding(sid, body));
              if (r.ok) {
                qc.setQueryData(keys.onboarding(sid), r.data);
                return true;
              }
              setSaveErr(r.error);
              return false;
            };
            if (!ob.path) {
              return frame(
                <section className="wizard-step wizard-choice">
                  <div className="wizard-step-head">
                    <p className="eyebrow">Benvenuto</p>
                    <h2>Come vuoi procedere?</h2>
                    <p className="wizard-intro">
                      Potrai sempre completare il resto più tardi, e riprendere da dove sei rimasto.
                    </p>
                  </div>
                  <div className="wizard-step-body stack">
                    <FormError error={saveErr} />
                    <section className="card choice-card">
                      <span className="choice-icon">
                        <Zap size={28} aria-hidden="true" />
                      </span>
                      <h3>Percorso rapido</h3>
                      <p>
                        Pochi fornitori, pochi ingredienti, una ricetta. Ideale per provare subito
                        il calcolo dei fabbisogni.
                      </p>
                      <Button
                        variant="primary"
                        size="lg"
                        onClick={() => void patch({ path: "rapido", current_step: 1 })}
                      >
                        Scelgo il rapido
                      </Button>
                    </section>
                    <section className="card choice-card">
                      <span className="choice-icon">
                        <ListChecks size={28} aria-hidden="true" />
                      </span>
                      <h3>Percorso completo</h3>
                      <p>
                        Tutti i passi con ogni dettaglio: contatti, minimi d'ordine, import da file
                        CSV, resa e confezioni.
                      </p>
                      <Button
                        size="lg"
                        onClick={() => void patch({ path: "completo", current_step: 1 })}
                      >
                        Scelgo il completo
                      </Button>
                    </section>
                  </div>
                </section>,
              );
            }
            const quick = ob.path === "rapido";
            const props: StepProps = {
              sid,
              ob,
              quick,
              back: () => setOverride(Math.max(step - 1, 1)),
              next: async (data) => {
                const done = Array.from(new Set([...ob.completed_steps, step])).sort();
                const last = step === 6;
                const ok = await patch({
                  path: ob.path,
                  current_step: last ? 6 : step + 1,
                  completed_steps: done,
                  data: { ...ob.data, ...(data ?? {}) },
                  completed: last ? true : ob.completed,
                });
                if (ok) {
                  setOverride(null);
                  if (last) navigate(`/s/${sid}/pianifica`);
                }
              },
            };
            const reachable = Math.max(ob.current_step, ...ob.completed_steps, 1);
            const stepper = (
              <nav aria-label="Passi" className="wizard-steps">
                <ol>
                  {STEP_TITLES.map((title, i) => {
                    const n = i + 1;
                    const done = ob.completed_steps.includes(n) && n !== step;
                    const state = n === step ? "In corso" : done ? "Completato" : "Da fare";
                    return (
                      <li
                        key={title}
                        className={n === step ? "current" : done ? "done" : ""}
                        aria-current={n === step ? "step" : undefined}
                      >
                        <button
                          type="button"
                          onClick={() => setOverride(n)}
                          disabled={n > reachable}
                          aria-label={`Passo ${n}: ${title}, ${state.toLowerCase()}`}
                        >
                          <span className="wizard-dot" aria-hidden="true">
                            {done ? <Check size={18} strokeWidth={3} /> : n}
                          </span>
                          <span className="wizard-label">
                            <span className="wizard-step-title">{title}</span>
                            <span className="wizard-step-state">{state}</span>
                          </span>
                        </button>
                      </li>
                    );
                  })}
                </ol>
                <p className="wizard-progress">
                  <span>
                    Passo {step} di 6 · percorso {quick ? "rapido" : "completo"}
                  </span>
                  <button
                    type="button"
                    className="link-btn"
                    onClick={() => void patch({ path: quick ? "completo" : "rapido" })}
                  >
                    Passa al {quick ? "completo" : "rapido"}
                  </button>
                </p>
                <div className="wizard-bar" aria-hidden="true">
                  <span style={{ width: `${(step / 6) * 100}%` }} />
                </div>
              </nav>
            );
            return frame(
              <>
                <FormError error={saveErr} />
                {step === 1 && <Step1 {...props} />}
                {step === 2 && <Step2 {...props} />}
                {step === 3 && <Step3 {...props} />}
                {step === 4 && <Step4 {...props} />}
                {step === 5 && <Step5 {...props} />}
                {step === 6 && <Step6 {...props} />}
              </>,
              { stepper, footer: true },
            );
          })()}
      </QueryState>
    </FooterContext.Provider>
  );
}

/** Porta il focus sul primo campo non valido (dopo che React ha disegnato gli errori). */
function focusFirstInvalid() {
  requestAnimationFrame(() =>
    document.querySelector<HTMLElement>('.wizard [aria-invalid="true"]')?.focus(),
  );
}

/** Cornice di un passo: titolo e spiegazione a sinistra (su schermi larghi), campi a destra. */
function StepFrame({
  n,
  title,
  intro,
  children,
}: {
  n: number;
  title: string;
  intro?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="wizard-step" aria-labelledby={`step-${n}-title`}>
      <div className="wizard-step-head">
        <p className="eyebrow">Passo {n}</p>
        <h2 id={`step-${n}-title`}>{title}</h2>
        {intro ? <div className="wizard-intro">{intro}</div> : null}
      </div>
      <div className="wizard-step-body stack">{children}</div>
    </section>
  );
}

/** Pulsanti Indietro / Avanti, fissi in basso a tutto schermo (montati nel piè di pagina del wizard). */
function Nav({
  back,
  onNext,
  nextLabel = "Avanti",
  busy,
  disabled,
  skip,
  step,
}: {
  back: () => void;
  onNext: () => void;
  nextLabel?: string;
  busy?: boolean;
  disabled?: boolean;
  skip?: () => void;
  step: number;
}) {
  const footer = useContext(FooterContext);
  if (!footer) return null;
  return createPortal(
    <div className="wizard-foot-inner">
      <div className="wizard-foot-side">
        {step > 1 && (
          <Button size="lg" icon={ChevronLeft} onClick={back} disabled={busy}>
            Indietro
          </Button>
        )}
      </div>
      <div className="wizard-foot-side end">
        {skip && (
          <Button size="lg" variant="ghost" onClick={skip} disabled={busy}>
            Salta per ora
          </Button>
        )}
        <Button size="lg" variant="primary" onClick={onNext} busy={busy} disabled={disabled}>
          {nextLabel}
        </Button>
      </div>
    </div>,
    footer,
  );
}

// ---------- Passo 1: struttura ----------
const TZ = [
  "Europe/Rome",
  "Europe/London",
  "Europe/Paris",
  "Europe/Berlin",
  "Europe/Zurich",
  "Europe/Madrid",
  "Atlantic/Canary",
];
function Step1({ sid, ob, next, back }: StepProps) {
  const settings = useSettings(sid);
  return (
    <QueryState query={settings}>
      {settings.data && <Step1Form sid={sid} s={settings.data} ob={ob} next={next} back={back} />}
    </QueryState>
  );
}
function Step1Form({
  sid,
  s,
  next,
}: { sid: number; s: Structure } & Pick<StepProps, "ob" | "next" | "back">) {
  const { save } = useSave();
  const qc = useQueryClient();
  const [name, setName] = useState(s.name);
  const [tz, setTz] = useState(s.timezone || "Europe/Rome");
  const [svc, setSvc] = useState<ServiceType[]>(
    s.services?.length ? s.services : ["colazione", "pranzo", "cena"],
  );
  const [covers, setCovers] = useState<Record<string, string>>(
    Object.fromEntries(Object.entries(s.usual_covers ?? {}).map(([k, v]) => [k, String(v)])),
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [problems, setProblems] = useState<{ name?: string; services?: string }>({});
  useDirtyFlag("onb-1", name !== s.name || tz !== s.timezone);

  const submit = async () => {
    const p: { name?: string; services?: string } = {};
    if (!name.trim()) p.name = "Scrivi il nome della struttura.";
    if (svc.length === 0) p.services = "Scegli almeno un servizio.";
    setProblems(p);
    if (p.name || p.services) {
      focusFirstInvalid();
      return;
    }
    setBusy(true);
    setError(null);
    const usual: Partial<Record<ServiceType, number>> = {};
    for (const k of svc)
      if (covers[k]?.trim() && /^\d+$/.test(covers[k].trim())) usual[k] = Number(covers[k]);
    const r = await save(() =>
      structures.updateSettings(sid, {
        name: name.trim(),
        timezone: tz.trim(),
        services: svc,
        usual_covers: usual,
        row_version: s.row_version,
      }),
    );
    if (r.ok) {
      void qc.invalidateQueries({ queryKey: keys.settings(sid) });
      await next();
    } else setError(r.error);
    setBusy(false);
  };
  return (
    <StepFrame
      n={1}
      title="La tua struttura"
      intro={
        "Come si chiama la tua cucina e quali servizi prepari? Con i coperti abituali l'app ti propone subito i numeri giusti."
      }
    >
      <FormError error={error} known={["name", "timezone", "services", "usual_covers"]} />
      <TextField
        label="Nome della struttura"
        required
        value={name}
        onChange={(e) => setName(e.target.value)}
        error={problems.name ?? fieldError(error, "name")}
      />
      <Field_Tz tz={tz} setTz={setTz} error={fieldError(error, "timezone")} />
      <fieldset className="fieldset">
        <legend>Servizi che prepari</legend>
        <div className="chips" id="onb-services" tabIndex={-1}>
          {SERVICE_TYPES.map((t) => (
            <label key={t} className={`chip ${svc.includes(t) ? "chip-on" : ""}`}>
              <input
                type="checkbox"
                checked={svc.includes(t)}
                onChange={() =>
                  setSvc(
                    svc.includes(t)
                      ? svc.filter((x) => x !== t)
                      : SERVICE_TYPES.filter((x) => x === t || svc.includes(x)),
                  )
                }
              />
              {SERVICE_LABEL[t]}
            </label>
          ))}
        </div>
        {problems.services && (
          <p className="field-error" role="alert">
            {problems.services}
          </p>
        )}
      </fieldset>
      <fieldset className="fieldset">
        <legend>Coperti abituali (facoltativo)</legend>
        <div className="grid-3">
          {svc.map((t) => (
            <DecimalField
              integer
              key={t}
              label={`${SERVICE_LABEL[t]}: coperti`}
              value={covers[t] ?? ""}
              onChange={(v) => setCovers({ ...covers, [t]: v })}
            />
          ))}
        </div>
      </fieldset>
      <Nav step={1} back={() => undefined} onNext={() => void submit()} busy={busy} />
    </StepFrame>
  );
}
function Field_Tz({
  tz,
  setTz,
  error,
}: {
  tz: string;
  setTz: (v: string) => void;
  error?: string;
}) {
  return (
    <>
      <TextField
        label="Fuso orario"
        list="tz-list"
        value={tz}
        onChange={(e) => setTz(e.target.value)}
        error={error}
        hint="Predefinito: Europe/Rome."
      />
      <datalist id="tz-list">
        {TZ.map((z) => (
          <option key={z} value={z} />
        ))}
      </datalist>
    </>
  );
}

// ---------- Passo 2: tipo di menu ----------
function Step2({ sid, ob, next, back }: StepProps) {
  const { save } = useSave();
  const qc = useQueryClient();
  const existing = useCycles(sid);
  const cycleId = typeof ob.data.cycle_id === "number" ? ob.data.cycle_id : null;
  const cyc = existing.data?.find((c) => c.id === cycleId);
  const [kind, setKind] = useState<CycleKind>(cyc?.kind ?? "settimanale");
  const [len, setLen] = useState(String(cyc?.length_days ?? 10));
  const [start, setStart] = useState(cyc?.start_date ?? todayISO());
  const [name, setName] = useState(cyc?.name ?? "Menu base");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const def = KINDS.find((k) => k.kind === kind)!;
  const length = kind === "personalizzato" ? Number(len) : def.days;
  const [problems, setProblems] = useState<{ start?: string; len?: string }>({});
  const submit = async () => {
    const p: { start?: string; len?: string } = {};
    if (!start) p.start = "Scegli la data di partenza.";
    if (!(length >= 1)) p.len = "Indica quanti giorni dura il ciclo (almeno 1).";
    setProblems(p);
    if (p.start || p.len) {
      focusFirstInvalid();
      return;
    }
    setBusy(true);
    setError(null);
    const body: Partial<MenuCycle> = {
      name: name.trim() || "Menu base",
      kind,
      length_days: length,
      start_date: start,
    };
    const r = await save(() =>
      cyc
        ? cycles.update(sid, cyc.id, { ...body, row_version: cyc.row_version })
        : cycles.create(sid, body),
    );
    if (r.ok) {
      void qc.invalidateQueries({ queryKey: keys.cycles(sid) });
      await next({ cycle_id: r.data.id });
    } else setError(r.error);
    setBusy(false);
  };
  return (
    <StepFrame
      n={2}
      title="Tipo di menu"
      intro={
        "Il menu ciclico si ripete nel tempo: lo applichi a un periodo e l'app mette i piatti giusti in ogni data."
      }
    >
      <FormError error={error} known={["name", "kind", "length_days", "start_date"]} />
      <fieldset className="fieldset">
        <legend>Come ruota il tuo menu?</legend>
        <div className="stack">
          {KINDS.map((k) => (
            <label key={k.kind} className={`radio-card ${kind === k.kind ? "on" : ""}`}>
              <input
                type="radio"
                name="kind"
                checked={kind === k.kind}
                onChange={() => setKind(k.kind)}
              />
              <span>
                <strong>{k.label}</strong>
                <span className="field-hint block">{k.help}</span>
              </span>
            </label>
          ))}
        </div>
      </fieldset>
      {kind === "personalizzato" && (
        <DecimalField
          integer
          label="Quanti giorni dura il ciclo"
          value={len}
          onChange={setLen}
          error={problems.len ?? fieldError(error, "length_days")}
        />
      )}
      <TextField
        label="Nome del menu"
        value={name}
        onChange={(e) => setName(e.target.value)}
        error={fieldError(error, "name")}
      />
      <TextField
        label="Data di partenza (giorno 1 del ciclo)"
        type="date"
        value={start}
        onChange={(e) => setStart(e.target.value)}
        error={problems.start ?? fieldError(error, "start_date")}
        hint="Da questa data si conta il giorno del ciclo."
      />
      <Nav step={2} back={back} onNext={() => void submit()} busy={busy} />
    </StepFrame>
  );
}

// ---------- Passo 3: fornitori ----------
function Step3({ sid, next, back, quick }: StepProps) {
  const suppliers = useSuppliers(sid);
  const [editing, setEditing] = useState<Supplier | "new" | null>(null);
  const list = suppliers.data ?? [];
  return (
    <StepFrame
      n={3}
      title="Fornitori"
      intro={
        quick
          ? "Nel percorso rapido bastano uno o due fornitori: nome, giorni di consegna e anticipo."
          : "Aggiungi i fornitori con cui lavori: giorni di consegna, anticipo, orario limite e minimo d'ordine servono a proporre date d'ordine corrette."
      }
    >
      <QueryState query={suppliers}>
        {list.length > 0 && (
          <ul className="list">
            {list.map((s) => (
              <li key={s.id}>
                <div className="list-item">
                  <span className="list-item-icon">
                    <Store size={20} aria-hidden="true" />
                  </span>
                  <span className="list-item-main">
                    <span className="list-item-title">{s.name}</span>
                    <span className="list-item-sub">
                      consegna:{" "}
                      {s.delivery_weekdays.length
                        ? s.delivery_weekdays
                            .map((d) => ["lun", "mar", "mer", "gio", "ven", "sab", "dom"][d])
                            .join(", ")
                        : "non indicata"}
                    </span>
                  </span>
                  <Button size="sm" onClick={() => setEditing(s)}>
                    Modifica
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </QueryState>
      {editing ? (
        <div className="card-lite">
          <SupplierForm
            sid={sid}
            supplier={editing === "new" ? undefined : editing}
            onSaved={() => setEditing(null)}
            onCancel={() => setEditing(null)}
          />
        </div>
      ) : (
        <div>
          <Button onClick={() => setEditing("new")}>+ Aggiungi fornitore</Button>
        </div>
      )}
      {list.length === 0 && (
        <Banner tone="warn">
          Senza almeno un fornitore non potrai generare ordini. Puoi comunque proseguire e
          aggiungerlo più tardi da «Fornitori».
        </Banner>
      )}
      <Nav step={3} back={back} onNext={() => void next()} disabled={!!editing} />
    </StepFrame>
  );
}

// ---------- Passo 4: ingredienti e prodotti ----------
function Step4({ sid, next, back }: StepProps) {
  const suppliers = useSuppliers(sid);
  const [supplierId, setSupplierId] = useState<number | null>(null);
  const [mode, setMode] = useState<"foglio" | "catalogo" | "manuale">("foglio");
  const [q, setQ] = useState("");
  const dq = useDebounced(q.trim(), 250);
  const qc = useQueryClient();
  const { save } = useSave();
  const [picked, setPicked] = useState<PickedIngredient | null>(null);
  const [err, setErr] = useState<unknown>(null);
  const [busyCode, setBusyCode] = useState<string | null>(null);
  const sid2 = supplierId ?? suppliers.data?.[0]?.id ?? null;
  const prods = useProducts(sid, sid2 ? { supplier: sid2 } : {});
  const res = useQuery({
    queryKey: ["catalog", dq],
    queryFn: ({ signal }) => catalog.search(dq, signal),
    enabled: dq.length >= 2 && mode === "catalogo",
  });

  const fromCatalog = async (c: CatalogEntry) => {
    setBusyCode(c.code);
    setErr(null);
    const r = await save(() => ingredients.fromCatalog(sid, c.code));
    setBusyCode(null);
    if (r.ok) {
      void qc.invalidateQueries({ queryKey: ["s", sid, "ingredients"] });
      setPicked({ id: r.data.id, name: r.data.name });
      setMode("manuale");
    } else setErr(r.error);
  };

  return (
    <StepFrame
      n={4}
      title="Ingredienti e prodotti"
      intro={
        <>
          Cosa compri e da chi: l'<strong>ingrediente</strong> (es. «Panna») e la{" "}
          <strong>confezione</strong> che ordini (es. «Panna UHT 1 l»), così Brigata calcola quante
          confezioni servono.
        </>
      }
    >
      <QueryState query={suppliers}>
        <div className="tabs tabs-equal" role="tablist" aria-label="Come aggiungere">
          {(["foglio", "catalogo", "manuale"] as const).map((m) => (
            <button
              key={m}
              role="tab"
              type="button"
              aria-selected={mode === m}
              className={mode === m ? "tab active" : "tab"}
              onClick={() => setMode(m)}
            >
              {m === "foglio" ? "Foglio" : m === "catalogo" ? "Catalogo" : "A mano"}
            </button>
          ))}
        </div>
        {mode === "foglio" ? (
          <SheetPitch sid={sid} />
        ) : !suppliers.data?.length ? (
          <Banner tone="warn">
            Serve almeno un fornitore: aggiungilo al passo 3, oppure usa il foglio, che crea i
            fornitori da solo.
          </Banner>
        ) : (
          <>
            <SelectField
              label="Fornitore"
              value={sid2 ?? ""}
              onChange={(e) => setSupplierId(Number(e.target.value))}
            >
              {suppliers.data.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </SelectField>
            {mode === "catalogo" && (
              <div className="stack">
                <TextField
                  label="Cerca nel catalogo comune"
                  value={q}
                  onChange={(e) => setQ(e.target.value)}
                  placeholder="Es. pomodori, panna, farina…"
                />
                {res.isFetching && <Spinner label="Ricerca…" />}
                {res.isError && <FormError error={res.error} />}
                <ul className="plain-list">
                  {(res.data ?? []).map((c) => (
                    <li key={c.code} className="row between">
                      <span>
                        {c.name} <small className="muted">{c.category}</small>
                      </span>
                      <Button
                        size="sm"
                        busy={busyCode === c.code}
                        onClick={() => void fromCatalog(c)}
                      >
                        Usa questo
                      </Button>
                    </li>
                  ))}
                </ul>
                {dq.length >= 2 && !res.isFetching && res.data?.length === 0 && (
                  <p className="muted">Nessun risultato: usa «Inserisci a mano».</p>
                )}
                <FormError error={err} />
              </div>
            )}
            {mode === "manuale" && sid2 && (
              <div className="card-lite">
                <ProductForm
                  key={`${sid2}-${picked?.id ?? 0}`}
                  sid={sid}
                  supplierId={sid2}
                  defaultIngredient={picked}
                  onSaved={() => setPicked(null)}
                />
              </div>
            )}
            <h3>Prodotti di questo fornitore ({prods.data?.length ?? 0})</h3>
            <ul className="plain-list">
              {(prods.data ?? []).map((p) => (
                <li key={p.id}>
                  {p.display_name ?? p.name}{" "}
                  <span className="muted">→ {p.ingredient_name ?? "senza ingrediente"}</span>
                </li>
              ))}
            </ul>
          </>
        )}
      </QueryState>
      <Nav step={4} back={back} onNext={() => void next()} />
    </StepFrame>
  );
}

/** Il foglio unico è il modo consigliato: pochi campi obbligatori, si compila in Excel o a penna. */
function SheetPitch({ sid }: { sid: number }) {
  return (
    <div className="stack">
      <div className="sheet-pitch">
        <h3>
          Un solo foglio per tutti i fornitori <span className="tag">consigliato</span>
        </h3>
        <ul className="sheet-benefits">
          <li>
            <Zap size={22} aria-hidden="true" />
            <span>
              <strong>Più veloce che a mano.</strong> Copia le righe dal listino del fornitore nel
              modello Excel: decine di prodotti in una volta.
            </span>
          </li>
          <li>
            <Printer size={22} aria-hidden="true" />
            <span>
              <strong>Anche a penna.</strong> Stampa il foglio e compilalo in magazzino, poi riporta
              le righe nel modello.
            </span>
          </li>
          <li>
            <ListChecks size={22} aria-hidden="true" />
            <span>
              <strong>Niente sorprese.</strong> Prima di salvare vedi l'anteprima e le righe da
              correggere.
            </span>
          </li>
        </ul>
        <p className="sheet-required">
          Per ogni riga bastano <strong>fornitore</strong>, <strong>ingrediente</strong>,{" "}
          <strong>contenuto</strong> e <strong>unità</strong>. Il prezzo puoi aggiungerlo più
          avanti.
        </p>
      </div>
      <CsvImport sid={sid} />
    </div>
  );
}

// ---------- Passo 5: prima ricetta e primo menu ----------
function Step5({ sid, ob, next, back, quick }: StepProps) {
  const cyc = useCycles(sid);
  const cycleId = typeof ob.data.cycle_id === "number" ? ob.data.cycle_id : null;
  const cycle = cyc.data?.find((c) => c.id === cycleId) ?? cyc.data?.[0];
  const [recipe, setRecipe] = useState<Recipe | null>(null);
  const [day, setDay] = useState("1");
  const [svc, setSvc] = useState<ServiceType>("cena");
  const [course, setCourse] = useState<(typeof COURSES)[number]>("primo");
  const [added, setAdded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const { save } = useSave();
  const qc = useQueryClient();

  const addToCycle = async () => {
    if (!cycle || !recipe) return;
    setBusy(true);
    setError(null);
    const r = await save(() =>
      cycles.addDish(sid, cycle.id, {
        day_index: Number(day),
        service_type: svc,
        course,
        recipe: recipe.id,
        serving: "tutti",
      }),
    );
    setBusy(false);
    if (r.ok) {
      setAdded(true);
      void qc.invalidateQueries({ queryKey: keys.cycles(sid) });
    } else setError(r.error);
  };

  return (
    <StepFrame n={5} title="Prima ricetta e primo menu">
      {!recipe ? (
        <>
          <p className="muted">
            {quick
              ? "Una ricetta semplice è sufficiente per vedere il fabbisogno."
              : "Scrivi la tua prima ricetta con gli ingredienti: se manca un ingrediente puoi crearlo al volo."}
          </p>
          <RecipeForm sid={sid} onSaved={(r) => setRecipe(r)} />
        </>
      ) : (
        <>
          <Banner tone="ok" role="status">
            Ricetta «{recipe.name}» creata.
          </Banner>
          {cycle ? (
            <div className="stack">
              <h3>Aggiungila a un giorno del ciclo «{cycle.name}»</h3>
              <FormError error={error} known={["day_index", "service_type", "course", "recipe"]} />
              <div className="grid-3">
                <DecimalField
                  integer
                  label={`Giorno del ciclo (1–${cycle.length_days})`}
                  value={day}
                  onChange={setDay}
                  error={fieldError(error, "day_index")}
                />
                <SelectField
                  label="Servizio"
                  value={svc}
                  onChange={(e) => setSvc(e.target.value as ServiceType)}
                >
                  {SERVICE_TYPES.map((t) => (
                    <option key={t} value={t}>
                      {SERVICE_LABEL[t]}
                    </option>
                  ))}
                </SelectField>
                <SelectField
                  label="Portata"
                  value={course}
                  onChange={(e) => setCourse(e.target.value as (typeof COURSES)[number])}
                >
                  {COURSES.map((c) => (
                    <option key={c} value={c}>
                      {COURSE_SINGULAR[c]}
                    </option>
                  ))}
                </SelectField>
              </div>
              <div className="row">
                <Button
                  variant="primary"
                  busy={busy}
                  disabled={added || !(Number(day) >= 1 && Number(day) <= cycle.length_days)}
                  onClick={() => void addToCycle()}
                >
                  Aggiungi al menu
                </Button>
                {added && <span role="status">Aggiunta al giorno {day}.</span>}
                <Button
                  onClick={() => {
                    setRecipe(null);
                    setAdded(false);
                  }}
                >
                  Crea un'altra ricetta
                </Button>
              </div>
            </div>
          ) : (
            <Banner tone="warn">Non c'è ancora un ciclo di menu: torna al passo 2.</Banner>
          )}
        </>
      )}
      <Nav
        step={5}
        back={back}
        onNext={() => void next(recipe ? { recipe_id: recipe.id } : undefined)}
        skip={quick || !recipe ? () => void next() : undefined}
        nextLabel={recipe ? "Avanti" : "Avanti senza ricetta"}
      />
    </StepFrame>
  );
}

// ---------- Passo 6: organizzazione coperti ----------
const WHEN_COVERS = [
  "Il giorno prima",
  "La mattina stessa",
  "Qualche giorno prima",
  "Una settimana prima",
  "Non lo so con anticipo",
];
const WHEN_CONFIRM = [
  "Il giorno prima",
  "La mattina stessa",
  "Poco prima del servizio",
  "Non confermo le quantità",
];
function Step6({ sid, next, back }: StepProps) {
  const settings = useSettings(sid);
  return (
    <QueryState query={settings}>
      {settings.data && <Step6Form sid={sid} s={settings.data} next={next} back={back} />}
    </QueryState>
  );
}
function Step6Form({
  sid,
  s,
  next,
  back,
}: { sid: number; s: Structure } & Pick<StepProps, "next" | "back">) {
  const { save } = useSave();
  const qc = useQueryClient();
  const [known, setKnown] = useState(s.covers_known_when || WHEN_COVERS[0]);
  const [choose, setChoose] = useState(s.guests_choose_in_advance || "no");
  const [conf, setConf] = useState(s.quantities_confirmed_when || WHEN_CONFIRM[0]);
  const [margin, setMargin] = useState(decimalToInput(s.default_margin_percent) || "5");
  const [mode, setMode] = useState<PlanningMode>(s.default_planning_mode || "misto");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [marginErr, setMarginErr] = useState<string | undefined>();
  const submit = async () => {
    const m = parseDecimal(margin);
    if (margin.trim() === "" || m === null || m.startsWith("-")) {
      setMarginErr("Indica il margine in percentuale (es. 5 oppure 10).");
      focusFirstInvalid();
      return;
    }
    setMarginErr(undefined);
    setBusy(true);
    setError(null);
    const r = await save(() =>
      structures.updateSettings(sid, {
        covers_known_when: known,
        guests_choose_in_advance: choose,
        quantities_confirmed_when: conf,
        default_margin_percent: parseDecimal(margin) ?? "0",
        default_planning_mode: mode,
        row_version: s.row_version,
      }),
    );
    if (r.ok) {
      void qc.invalidateQueries({ queryKey: keys.settings(sid) });
      await next();
    } else setError(r.error);
    setBusy(false);
  };
  return (
    <StepFrame
      n={6}
      title="Come organizzi i coperti"
      intro={"Servono a stimare le porzioni: potrai cambiare tutto per ogni singolo servizio."}
    >
      <FormError
        error={error}
        known={[
          "covers_known_when",
          "guests_choose_in_advance",
          "quantities_confirmed_when",
          "default_margin_percent",
          "default_planning_mode",
        ]}
      />
      <SelectField
        label="Quando conosci i coperti?"
        value={known}
        onChange={(e) => setKnown(e.target.value)}
      >
        {WHEN_COVERS.map((w) => (
          <option key={w}>{w}</option>
        ))}
      </SelectField>
      <SelectField
        label="Gli ospiti scelgono il piatto in anticipo?"
        value={choose}
        onChange={(e) => setChoose(e.target.value)}
      >
        <option value="si">Sì</option>
        <option value="no">No</option>
        <option value="in_parte">In parte</option>
      </SelectField>
      <SelectField
        label="Quando confermi le quantità?"
        value={conf}
        onChange={(e) => setConf(e.target.value)}
      >
        {WHEN_CONFIRM.map((w) => (
          <option key={w}>{w}</option>
        ))}
      </SelectField>
      <DecimalField
        label="Margine prudenziale"
        unit="%"
        value={margin}
        onChange={setMargin}
        error={marginErr ?? fieldError(error, "default_margin_percent")}
        hint="Porzioni in più per sicurezza, arrotondate per eccesso."
      />
      <fieldset className="fieldset">
        <legend>Modalità predefinita</legend>
        <div className="stack">
          {(Object.keys(MODE_LABEL) as PlanningMode[]).map((m) => (
            <label key={m} className={`radio-card ${mode === m ? "on" : ""}`}>
              <input type="radio" name="mode" checked={mode === m} onChange={() => setMode(m)} />
              <span>
                <strong>{MODE_LABEL[m]}</strong>
                <span className="field-hint block">{MODE_HELP[m]}</span>
              </span>
            </label>
          ))}
        </div>
        <p className="field-hint">
          Potrai cambiare modalità, coperti e margine per ogni singolo servizio dalla schermata
          «Pianifica».
        </p>
      </fieldset>
      <Nav
        step={6}
        back={back}
        onNext={() => void submit()}
        busy={busy}
        nextLabel="Termina e vai a Pianifica"
      />
    </StepFrame>
  );
}

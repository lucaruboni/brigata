/**
 * Percorso guidato «Pianifica il servizio»: data e servizio → da dove prendo il menu → piatti per portata →
 * riepilogo (con «Stampa il menu del giorno» e «Vedi cosa ordinare»). Un passo per schermata, avanti e indietro.
 */
import { useEffect, useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import { Trash2 } from "lucide-react";
import { cycles as cyclesApi, services as servicesApi } from "../../api/resources";
import type { Course, PlanningMode, Recipe, Service, ServiceType, Serving } from "../../api/types";
import {
  BackLink,
  Banner,
  Button,
  DecimalField,
  FormError,
  IconButton,
  PageHeader,
  SelectField,
  Spinner,
  TextField,
} from "../../components/ui";
import { ReadOnlyNotice } from "../../components/Layout";
import { useStructure } from "../../hooks/auth";
import { keys, useCycles, useRecipes, useSettings } from "../../hooks/queries";
import { useSave, type SaveResult } from "../../hooks/save";
import { addDays, formatDateLong, formatDateShort, isISODate, todayISO } from "../../lib/dates";
import {
  COURSES,
  COURSE_LABEL,
  COURSE_SINGULAR,
  MODE_HELP,
  MODE_LABEL,
  SERVICE_LABEL,
  SERVICE_TYPES,
  SERVING_LABEL,
} from "../../lib/labels";
import { plural } from "../../lib/plural";
import { RecipePicker } from "./ServiceDialogs";

type Source = "ciclo" | "copia" | "zero" | "esistente";
const STEPS = [
  { n: 1, label: "Data e servizio" },
  { n: 2, label: "Da dove parto" },
  { n: 3, label: "Piatti" },
  { n: 4, label: "Riepilogo" },
] as const;

const firstId = (xs: { id: number }[]): number | "" => (xs.length > 0 ? xs[0].id : "");

export function ServiceWizardPage() {
  const { sid, canWrite } = useStructure();
  const [sp] = useSearchParams();
  const qc = useQueryClient();
  const { save } = useSave();
  const settings = useSettings(sid);
  const cyclesQ = useCycles(sid);
  const recipesQ = useRecipes(sid);

  const [step, setStep] = useState<1 | 2 | 3 | 4>(1);
  const [date, setDate] = useState(isISODate(sp.get("data")) ? sp.get("data")! : todayISO());
  const reqType = sp.get("servizio") as ServiceType | null;
  const [type, setType] = useState<ServiceType>(
    reqType && SERVICE_TYPES.includes(reqType) ? reqType : "cena",
  );
  const [coversInput, setCoversInput] = useState<string | null>(null);
  const [modeInput, setModeInput] = useState<PlanningMode | null>(null);
  const [source, setSource] = useState<Source | null>(null);
  const [cycleId, setCycleId] = useState<number | "">("");
  const [copyId, setCopyId] = useState<number | "">("");
  const [createdId, setCreatedId] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);

  const available: ServiceType[] = settings.data?.services?.length
    ? settings.data.services
    : SERVICE_TYPES;
  const usual = settings.data?.usual_covers?.[type];
  const covers = coversInput ?? (usual !== undefined ? String(usual) : "");
  const mode: PlanningMode = modeInput ?? settings.data?.default_planning_mode ?? "misto";

  const dayQ = useQuery({
    queryKey: keys.services(sid, date, date),
    queryFn: () => servicesApi.list(sid, date, date),
    enabled: isISODate(date),
  });
  const existing = dayQ.data?.find((s) => s.service_type === type);
  const serviceId = createdId ?? existing?.id ?? null;
  const service = dayQ.data?.find((s) => s.id === serviceId);
  const alreadyThere = existing !== undefined && createdId === null;

  // Servizi con dei piatti nelle settimane intorno, da copiare.
  const copyFrom = addDays(date, -30);
  const copyTo = addDays(date, 30);
  const copyQ = useQuery({
    queryKey: keys.services(sid, copyFrom, copyTo),
    queryFn: () => servicesApi.list(sid, copyFrom, copyTo),
    enabled: step === 2 && isISODate(date),
  });
  const copyChoices = useMemo(
    () =>
      (copyQ.data ?? [])
        .filter((s) => s.dishes.length > 0 && !(s.date === date && s.service_type === type))
        .sort(
          (a, b) =>
            Math.abs(Date.parse(a.date) - Date.parse(date)) -
            Math.abs(Date.parse(b.date) - Date.parse(date)),
        )
        .slice(0, 40),
    [copyQ.data, date, type],
  );

  const activeCycles = (cyclesQ.data ?? []).filter((c) => c.active);
  const dayFor = useQueries({
    queries: activeCycles.map((c) => ({
      queryKey: [...keys.cycles(sid), c.id, "day-for", date],
      queryFn: () => cyclesApi.dayFor(sid, c.id, date),
      enabled: step === 2 && isISODate(date),
    })),
  });
  const dayOf = (id: number) => {
    const i = activeCycles.findIndex((c) => c.id === id);
    return i >= 0 ? dayFor[i]?.data?.day_index : undefined;
  };

  // Scelte predefinite del passo 2.
  const effCycle: number | "" = cycleId === "" ? firstId(activeCycles) : cycleId;
  const effCopy: number | "" = copyId === "" ? firstId(copyChoices) : copyId;
  useEffect(() => {
    if (step === 2 && source === null && !alreadyThere)
      setSource(activeCycles.length > 0 ? "ciclo" : "zero");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [step, alreadyThere, activeCycles.length]);

  const refresh = async () => {
    await qc.invalidateQueries({ queryKey: ["s", sid, "services"] });
    void qc.invalidateQueries({ queryKey: ["s", sid, "plan"] });
  };

  const coversNumber = /^\d+$/.test(covers.trim()) ? Number(covers.trim()) : null;

  /** Dopo la creazione per ciclo o copia: coperti e modalità scelti nel passo 1 (il servizio nasce con i valori predefiniti). */
  const applyBasics = async (created: Service) => {
    const patch: Partial<Service> = {};
    if (coversNumber !== null && created.covers !== coversNumber) patch.covers = coversNumber;
    if (created.planning_mode !== mode) patch.planning_mode = mode;
    if (Object.keys(patch).length === 0) return;
    await servicesApi.update(sid, created.id, { ...patch, row_version: created.row_version });
  };

  const create = async (): Promise<{ id: number; next: 3 | 4 } | null> => {
    if (source === "ciclo") {
      if (effCycle === "") return null;
      const out = await cyclesApi.apply(sid, effCycle, {
        date_from: date,
        date_to: date,
        service_types: [type],
        overwrite: "skip",
      });
      if (out.created < 1) {
        const why = out.skipped[0]?.reason;
        throw new Error(
          why
            ? `Il ciclo non ha creato il servizio: ${why}`
            : "Il ciclo non ha piatti per questo servizio in quel giorno.",
        );
      }
      const list = await servicesApi.list(sid, date, date);
      const created = list.find((s) => s.service_type === type);
      if (!created) throw new Error("Il servizio creato dal ciclo non è stato trovato.");
      await applyBasics(created);
      return { id: created.id, next: 4 };
    }
    if (source === "copia") {
      const src = copyChoices.find((s) => s.id === effCopy);
      if (!src) return null;
      const created = await servicesApi.duplicate(sid, src.id, {
        to_date: date,
        service_type: type,
      });
      await applyBasics(created);
      return { id: created.id, next: 3 };
    }
    const created = await servicesApi.create(sid, {
      date,
      service_type: type,
      planning_mode: mode,
      ...(coversNumber !== null ? { covers: coversNumber } : {}),
    });
    return { id: created.id, next: 3 };
  };

  const goFromSource = async () => {
    setError(null);
    if (source === "esistente" || alreadyThere) {
      setStep(3);
      return;
    }
    setBusy(true);
    const settle = (r: SaveResult<{ id: number; next: 3 | 4 } | null>) => {
      setBusy(false);
      if (!r.ok) return setError(r.error);
      if (!r.data) return;
      setCreatedId(r.data.id);
      void refresh().then(() => setStep(r.data!.next));
    };
    settle(await save(create, settle));
  };

  if (!canWrite)
    return (
      <div className="page narrow">
        <BackLink to={`/s/${sid}/pianifica`}>Pianifica</BackLink>
        <PageHeader title="Pianifica il servizio" />
        <Banner tone="warn">Solo chef e amministratori possono pianificare i servizi.</Banner>
      </div>
    );

  const next = () => {
    setError(null);
    if (step === 1) setStep(2);
    else if (step === 2) void goFromSource();
    else if (step === 3) setStep(4);
  };
  const back = () => {
    setError(null);
    // dopo la creazione non si torna ai passi 1-2: il servizio c'è già (si modifica dal passo 3)
    if (step === 4) setStep(3);
    else if (step === 3) setStep(serviceId !== null && !alreadyThere ? 3 : 2);
    else if (step === 2) setStep(1);
  };
  const canBack = step > 1 && !(step === 3 && serviceId !== null && !alreadyThere);

  const planUrl = `/s/${sid}/pianifica?data=${date}&servizio=${type}`;
  const stepLabel = STEPS[step - 1].label;

  return (
    <div className="page narrow sw">
      <BackLink to={planUrl}>Pianifica</BackLink>
      <PageHeader title="Pianifica il servizio" />
      <ReadOnlyNotice />
      <nav className="sw-steps" aria-label="Passi">
        <p className="sw-now" aria-live="polite">
          Passo {step} di {STEPS.length} · <strong>{stepLabel}</strong>
        </p>
        <ol className="sw-list">
          {STEPS.map((s) => (
            <li
              key={s.n}
              className={
                s.n === step ? "sw-step is-current" : s.n < step ? "sw-step is-done" : "sw-step"
              }
              aria-current={s.n === step ? "step" : undefined}
            >
              <span className="sw-num" aria-hidden="true">
                {s.n}
              </span>
              <span className="sw-name">{s.label}</span>
            </li>
          ))}
        </ol>
      </nav>

      <section className="sw-body" aria-label={stepLabel}>
        {step === 1 && (
          <div className="stack">
            <TextField
              label="Data"
              type="date"
              value={date}
              onChange={(e) => {
                setDate(e.target.value);
                setCreatedId(null);
              }}
            />
            <SelectField
              label="Servizio"
              value={type}
              onChange={(e) => {
                setType(e.target.value as ServiceType);
                setCoversInput(null);
                setCreatedId(null);
              }}
            >
              {available.map((t) => (
                <option key={t} value={t}>
                  {SERVICE_LABEL[t]}
                </option>
              ))}
            </SelectField>
            <DecimalField
              integer
              label="Coperti previsti"
              value={covers}
              onChange={setCoversInput}
              hint={usual !== undefined ? "Precompilati dai coperti abituali." : undefined}
            />
            <SelectField
              label="Come pianifico"
              value={mode}
              onChange={(e) => setModeInput(e.target.value as PlanningMode)}
              hint={MODE_HELP[mode]}
            >
              {(Object.keys(MODE_LABEL) as PlanningMode[]).map((m) => (
                <option key={m} value={m}>
                  {MODE_LABEL[m]}
                </option>
              ))}
            </SelectField>
            {alreadyThere && (
              <Banner tone="info" role="status">
                Per {formatDateLong(date)} c'è già il servizio di {SERVICE_LABEL[type]}: il percorso
                lo completa senza cambiarlo.
              </Banner>
            )}
          </div>
        )}

        {step === 2 && (
          <fieldset className="fieldset sw-sources">
            <legend>Da dove prendo il menu</legend>
            {alreadyThere ? (
              <label className="radio-card">
                <input type="radio" name="src" checked onChange={() => setSource("esistente")} />
                <span>
                  <strong>Continua con quello che c'è</strong>
                  <span className="field-hint block">
                    Il servizio ha già {plural(existing?.dishes.length ?? 0, "piatto", "piatti")}.
                  </span>
                </span>
              </label>
            ) : (
              <>
                <label className="radio-card">
                  <input
                    type="radio"
                    name="src"
                    checked={source === "ciclo"}
                    disabled={activeCycles.length === 0}
                    onChange={() => setSource("ciclo")}
                  />
                  <span>
                    <strong>Dal ciclo</strong>
                    <span className="field-hint block">
                      {activeCycles.length === 0
                        ? "Non c'è nessun ciclo attivo."
                        : "Compila tutto in automatico, poi puoi ancora modificare."}
                    </span>
                  </span>
                </label>
                {source === "ciclo" && activeCycles.length > 0 && (
                  <div className="sw-sub">
                    <SelectField
                      label="Ciclo"
                      value={effCycle}
                      onChange={(e) => setCycleId(Number(e.target.value))}
                    >
                      {activeCycles.map((c) => {
                        const day = dayOf(c.id);
                        return (
                          <option key={c.id} value={c.id}>
                            {c.name}
                            {day ? ` — giorno ${day} di ${c.length_days}` : ""}
                          </option>
                        );
                      })}
                    </SelectField>
                    {effCycle !== "" && dayOf(effCycle) !== undefined && (
                      <p className="field-hint">
                        Il {formatDateShort(date)} cade nel giorno {dayOf(effCycle)} del ciclo.
                      </p>
                    )}
                  </div>
                )}
                <label className="radio-card">
                  <input
                    type="radio"
                    name="src"
                    checked={source === "copia"}
                    onChange={() => setSource("copia")}
                  />
                  <span>
                    <strong>Copia da un altro giorno</strong>
                    <span className="field-hint block">
                      Porta qui piatti e portate di un servizio già pianificato.
                    </span>
                  </span>
                </label>
                {source === "copia" && (
                  <div className="sw-sub">
                    {copyQ.isLoading ? (
                      <Spinner label="Cerco i servizi pianificati…" />
                    ) : copyChoices.length === 0 ? (
                      <Banner tone="info">Non ci sono servizi con dei piatti da copiare.</Banner>
                    ) : (
                      <SelectField
                        label="Copia da"
                        value={effCopy}
                        onChange={(e) => setCopyId(Number(e.target.value))}
                      >
                        {copyChoices.map((s) => (
                          <option key={s.id} value={s.id}>
                            {formatDateShort(s.date)} · {SERVICE_LABEL[s.service_type]} ·{" "}
                            {plural(s.dishes.length, "piatto", "piatti")}
                          </option>
                        ))}
                      </SelectField>
                    )}
                  </div>
                )}
                <label className="radio-card">
                  <input
                    type="radio"
                    name="src"
                    checked={source === "zero"}
                    onChange={() => setSource("zero")}
                  />
                  <span>
                    <strong>Parto da zero</strong>
                    <span className="field-hint block">Aggiungi i piatti uno alla volta.</span>
                  </span>
                </label>
              </>
            )}
          </fieldset>
        )}

        {step === 3 && service && (
          <DishesStep
            sid={sid}
            service={service}
            recipes={recipesQ.data ?? []}
            onChanged={() => void refresh()}
          />
        )}
        {step === 3 && !service && <Spinner label="Caricamento del servizio…" />}

        {step === 4 && service && <Summary service={service} date={date} type={type} />}

        <FormError error={error} />
      </section>

      <div className="sw-nav">
        {step === 4 && service ? (
          <>
            <Link
              className="btn btn-primary btn-lg"
              to={`/s/${sid}/pianifica/menu?dal=${date}&al=${date}`}
            >
              Stampa il menu del giorno
            </Link>
            <Link
              className="btn btn-secondary btn-lg"
              to={`/s/${sid}/pianifica?data=${date}&servizio=${type}&vista=ordinare`}
            >
              Vedi cosa ordinare
            </Link>
            <Button size="lg" onClick={back}>
              Modifica i piatti
            </Button>
          </>
        ) : (
          <>
            {canBack ? (
              <Button size="lg" onClick={back} disabled={busy}>
                Indietro
              </Button>
            ) : (
              <span />
            )}
            <Button
              variant="primary"
              size="lg"
              busy={busy}
              disabled={
                !isISODate(date) ||
                (step === 2 &&
                  !alreadyThere &&
                  (source === null ||
                    (source === "ciclo" && effCycle === "") ||
                    (source === "copia" && effCopy === "")))
              }
              onClick={next}
            >
              {step === 3 ? "Al riepilogo" : "Avanti"}
            </Button>
          </>
        )}
      </div>
    </div>
  );
}

// ---------- Passo 3: piatti per portata ----------
function DishesStep({
  sid,
  service,
  recipes,
  onChanged,
}: {
  sid: number;
  service: Service;
  recipes: Recipe[];
  onChanged: () => void;
}) {
  const { save } = useSave();
  const solo = service.planning_mode === "solo_buffet";
  const [course, setCourse] = useState<Course>("primo");
  const [serving, setServing] = useState<Serving>("tutti");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);

  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    setError(null);
    const settle = (r: SaveResult<unknown>) => {
      setBusy(false);
      if (r.ok) onChanged();
      else setError(r.error);
    };
    settle(await save(fn, settle));
  };
  const add = (r: Recipe) =>
    run(() =>
      servicesApi.addDish(sid, service.id, {
        course,
        recipe: r.id,
        serving: solo ? "buffet" : serving,
      }),
    );
  const remove = (id: number) => run(() => servicesApi.removeDish(sid, service.id, id));

  const groups = COURSES.map((c) => ({
    course: c,
    dishes: service.dishes
      .filter((d) => d.course === c)
      .sort((a, b) => a.sort - b.sort || a.id - b.id),
  })).filter((g) => g.dishes.length > 0);

  return (
    <div className="stack">
      <div className="sw-add" role="group" aria-label="Aggiungi un piatto">
        <SelectField
          label="Portata"
          value={course}
          onChange={(e) => setCourse(e.target.value as Course)}
        >
          {COURSES.map((c) => (
            <option key={c} value={c}>
              {COURSE_SINGULAR[c]}
            </option>
          ))}
        </SelectField>
        {!solo && (
          <SelectField
            label="Come si serve"
            value={serving}
            onChange={(e) => setServing(e.target.value as Serving)}
          >
            <option value="tutti">{SERVING_LABEL.tutti}</option>
            <option value="alternativa">{SERVING_LABEL.alternativa}</option>
            <option value="buffet">{SERVING_LABEL.buffet}</option>
          </SelectField>
        )}
        <RecipePicker
          sid={sid}
          recipes={recipes}
          course={course}
          onPick={(r) => void add(r)}
          label="Piatto da aggiungere"
        />
        {busy && <p className="pl-note">Un attimo…</p>}
        <FormError error={error} />
      </div>
      {groups.length === 0 ? (
        <p className="muted">Nessun piatto ancora: aggiungine uno qui sopra.</p>
      ) : (
        groups.map((g) => (
          <section
            key={g.course}
            className="sw-course"
            role="group"
            aria-label={COURSE_LABEL[g.course]}
          >
            <h3 className="pl-sechead">{COURSE_LABEL[g.course]}</h3>
            <ul className="list">
              {g.dishes.map((d) => (
                <li key={d.id} className="sw-dish">
                  <span className="sw-dish-name">
                    {d.recipe_name}
                    <small>
                      {d.serving === "buffet"
                        ? "Buffet"
                        : d.serving === "alternativa"
                          ? "Alternativa"
                          : "Per tutti"}
                    </small>
                  </span>
                  <IconButton
                    icon={Trash2}
                    label={`Rimuovi ${d.recipe_name}`}
                    onClick={() => void remove(d.id)}
                    disabled={busy}
                  />
                </li>
              ))}
            </ul>
          </section>
        ))
      )}
    </div>
  );
}

// ---------- Passo 4: riepilogo ----------
function Summary({ service, date, type }: { service: Service; date: string; type: ServiceType }) {
  const groups = COURSES.map((c) => ({
    course: c,
    dishes: service.dishes
      .filter((d) => d.course === c)
      .sort((a, b) => a.sort - b.sort || a.id - b.id),
  })).filter((g) => g.dishes.length > 0);
  return (
    <div className="stack">
      <h2 className="pl-sechead">
        {SERVICE_LABEL[type]} — {formatDateLong(date)}
      </h2>
      <p>
        {service.covers !== null ? (
          <>
            <strong>{service.covers}</strong> coperti
          </>
        ) : (
          "Coperti non indicati"
        )}
        {" · "}
        {MODE_LABEL[service.planning_mode]}
      </p>
      {groups.length === 0 ? (
        <Banner tone="warn">Il servizio non ha ancora nessun piatto.</Banner>
      ) : (
        groups.map((g) => (
          <section
            key={g.course}
            className="sw-course"
            role="group"
            aria-label={COURSE_LABEL[g.course]}
          >
            <h3 className="pl-sechead">{COURSE_LABEL[g.course]}</h3>
            <ul className="list">
              {g.dishes.map((d) => (
                <li key={d.id} className="sw-dish">
                  <span className="sw-dish-name">{d.recipe_name}</span>
                </li>
              ))}
            </ul>
          </section>
        ))
      )}
    </div>
  );
}

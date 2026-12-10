import { useEffect, useState } from "react";
import { Copy, CopyPlus, Ellipsis, Repeat } from "lucide-react";
import { useQueryClient } from "@tanstack/react-query";
import { services as api } from "../../api/resources";
import type {
  Course,
  MenuCycle,
  PlanDish,
  PlanServiceInfo,
  Recipe,
  Service,
  ServiceDish,
  ServiceType,
  PlanningMode,
} from "../../api/types";
import { ConfirmDialog, Dialog } from "../../components/Dialog";
import {
  Badge,
  Banner,
  Button,
  CheckField,
  IconButton,
  ListItem,
  DecimalField,
  FormError,
  SelectField,
  TextAreaField,
  fieldError,
} from "../../components/ui";
import { useDirtyFlag, useSave, type SaveResult } from "../../hooks/save";
import { formatDateLong } from "../../lib/dates";
import { decimalToInput, formatNumber, parseDecimal } from "../../lib/decimal";
import {
  COURSES,
  COURSE_LABEL,
  COURSE_SINGULAR,
  MODE_HELP,
  MODE_LABEL,
  SERVICE_LABEL,
} from "../../lib/labels";
import { errorMessage, ApiError } from "../../api/client";
import { WarningList } from "./WarningList";
import {
  ApplyCycleDialog,
  DuplicateDayDialog,
  DuplicateDialog,
  RecipePicker,
} from "./ServiceDialogs";

interface Props {
  sid: number;
  date: string;
  serviceType: ServiceType;
  service: Service | undefined;
  planService: PlanServiceInfo | undefined;
  cycles: MenuCycle[];
  recipes: Recipe[];
  canWrite: boolean;
  defaultMode: PlanningMode;
}

function useRefresh(sid: number) {
  const qc = useQueryClient();
  return () => {
    void qc.invalidateQueries({ queryKey: ["s", sid, "services"] });
    void qc.invalidateQueries({ queryKey: ["s", sid, "plan"] });
  };
}

export function ServiceCard(p: Props) {
  const { sid, date, serviceType, service, canWrite } = p;
  const { save } = useSave();
  const refresh = useRefresh(sid);
  const [dialog, setDialog] = useState<"actions" | "dup" | "dupday" | "apply" | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);

  const create = async () => {
    setBusy(true);
    setError(null);
    const settle = (r: SaveResult<unknown>) => {
      setBusy(false);
      if (r.ok) refresh();
      else setError(r.error);
    };
    settle(
      await save(
        () => api.create(sid, { date, service_type: serviceType, planning_mode: p.defaultMode }),
        settle,
      ),
    );
  };

  const title = `${SERVICE_LABEL[serviceType]} — ${formatDateLong(date)}`;
  if (!service) {
    return (
      <section className="card stack" aria-label={title}>
        <h2>{title}</h2>
        <p className="muted">Per questo servizio non c'è ancora nulla.</p>
        <FormError error={error} />
        <div className="row">
          <Button variant="primary" busy={busy} disabled={!canWrite} onClick={() => void create()}>
            Crea il servizio
          </Button>
          <Button disabled={!canWrite} onClick={() => setDialog("apply")}>
            Applica il ciclo…
          </Button>
        </div>
        {!canWrite && (
          <p className="field-hint">Solo chef e amministratori possono creare servizi.</p>
        )}
        {dialog === "apply" && (
          <ApplyCycleDialog
            sid={sid}
            cycles={p.cycles}
            date={date}
            onClose={() => setDialog(null)}
          />
        )}
      </section>
    );
  }

  const planDishes = new Map<number, PlanDish>(
    (p.planService?.dishes ?? []).map((d) => [d.dish_id, d]),
  );
  const byCourse = COURSES.map((c) => ({
    course: c,
    dishes: service.dishes
      .filter((d) => d.course === c)
      .sort((a, b) => a.sort - b.sort || a.id - b.id),
  })).filter((g) => g.dishes.length > 0);
  const participants = p.planService?.participants;

  return (
    <section className="card stack service-card" aria-label={title}>
      <div className="service-head">
        <div>
          <h2>{title}</h2>
          <div className="row" style={{ marginTop: 8 }}>
            {service.cycle_day ? (
              <Badge tone="info">Giorno {service.cycle_day} del ciclo</Badge>
            ) : null}
            {service.is_exception ? (
              <Badge tone="warn" title="Modificato rispetto al ciclo">
                Modificato a mano
              </Badge>
            ) : null}
          </div>
        </div>
        <IconButton
          icon={Ellipsis}
          label="Altre azioni sul servizio"
          filled
          disabled={!canWrite}
          onClick={() => setDialog("actions")}
        />
      </div>

      <ServiceSettings
        key={`${service.id}-${service.row_version}`}
        sid={sid}
        service={service}
        canWrite={canWrite}
        onSaved={refresh}
      />
      <WarningList warnings={p.planService?.warnings} />

      {byCourse.length === 0 && <p className="muted">Nessun piatto: aggiungine uno qui sotto.</p>}
      {byCourse.map(({ course, dishes }) => (
        <CourseSection
          key={course}
          sid={sid}
          service={service}
          course={course}
          dishes={dishes}
          planDishes={planDishes}
          participants={participants?.[course]}
          canWrite={canWrite}
          recipes={p.recipes}
          onChanged={refresh}
        />
      ))}

      <AddDish
        sid={sid}
        service={service}
        recipes={p.recipes}
        canWrite={canWrite}
        onAdded={refresh}
      />

      {dialog === "actions" && (
        <Dialog title="Azioni sul servizio" onClose={() => setDialog(null)}>
          <ul className="list">
            <ListItem
              icon={Copy}
              title="Duplica servizio"
              sub="Copia questo servizio su un'altra data o servizio"
              chevron
              onClick={() => setDialog("dup")}
            />
            <ListItem
              icon={CopyPlus}
              title="Duplica giorno"
              sub="Copia tutti i servizi del giorno"
              chevron
              onClick={() => setDialog("dupday")}
            />
            <ListItem
              icon={Repeat}
              title="Applica ciclo…"
              sub="Genera i servizi da un menu ciclico"
              chevron
              onClick={() => setDialog("apply")}
            />
          </ul>
        </Dialog>
      )}
      {dialog === "dup" && (
        <DuplicateDialog sid={sid} service={service} onClose={() => setDialog(null)} />
      )}
      {dialog === "dupday" && (
        <DuplicateDayDialog sid={sid} date={date} onClose={() => setDialog(null)} />
      )}
      {dialog === "apply" && (
        <ApplyCycleDialog sid={sid} cycles={p.cycles} date={date} onClose={() => setDialog(null)} />
      )}
    </section>
  );
}

// ---------- Impostazioni del servizio ----------
function ServiceSettings({
  sid,
  service,
  canWrite,
  onSaved,
}: {
  sid: number;
  service: Service;
  canWrite: boolean;
  onSaved: () => void;
}) {
  const { save } = useSave();
  const init = {
    covers: service.covers === null ? "" : String(service.covers),
    confirmed: service.covers_confirmed,
    mode: service.planning_mode,
    margin: service.margin_percent === null ? "" : decimalToInput(service.margin_percent),
    notes: service.notes,
  };
  const [f, setF] = useState(init);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const dirty = JSON.stringify(f) !== JSON.stringify(init);
  useDirtyFlag(`service-${service.id}`, dirty);
  const set = <K extends keyof typeof f>(k: K, v: (typeof f)[K]) => setF((x) => ({ ...x, [k]: v }));

  const submit = async () => {
    setBusy(true);
    setError(null);
    // Stessa elaborazione per il salvataggio normale e per «Riprova»: la risposta del server
    // aggiorna lo stato locale (onSaved ricarica il servizio e quindi la row_version).
    const settle = (r: SaveResult<unknown>) => {
      setBusy(false);
      if (r.ok) onSaved();
      else setError(r.error);
    };
    settle(
      await save(
        () =>
          api.update(sid, service.id, {
            covers: f.covers.trim() === "" ? null : Number(f.covers),
            covers_confirmed: f.confirmed,
            planning_mode: f.mode,
            margin_percent: f.margin.trim() === "" ? null : (parseDecimal(f.margin) ?? undefined),
            ...(canWrite ? { notes: f.notes } : {}),
            row_version: service.row_version,
          }),
        settle,
      ),
    );
  };
  const conflict = error instanceof ApiError && error.kind === "conflict";

  return (
    <form
      className="stack card-lite service-settings"
      aria-label="Impostazioni del servizio"
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      <div className="grid-3">
        <DecimalField
          integer
          label="Coperti"
          value={f.covers}
          onChange={(v) => set("covers", v)}
          error={fieldError(error, "covers")}
        />
        <SelectField
          label="Modalità"
          value={f.mode}
          onChange={(e) => set("mode", e.target.value as PlanningMode)}
          error={fieldError(error, "planning_mode")}
          hint={MODE_HELP[f.mode]}
        >
          {(Object.keys(MODE_LABEL) as PlanningMode[]).map((m) => (
            <option key={m} value={m}>
              {MODE_LABEL[m]}
            </option>
          ))}
        </SelectField>
        <DecimalField
          label="Margine prudenziale"
          unit="%"
          value={f.margin}
          onChange={(v) => set("margin", v)}
          error={fieldError(error, "margin_percent")}
          placeholder={decimalToInput(service.effective_margin_percent)}
          hint={
            f.margin.trim() === ""
              ? `Vuoto = predefinito (${formatNumber(service.effective_margin_percent)}%)`
              : undefined
          }
        />
      </div>
      <CheckField
        label="Coperti confermati"
        hint="Spunta quando il numero dei coperti è definitivo."
        checked={f.confirmed}
        onChange={(v) => set("confirmed", v)}
      />
      <TextAreaField
        label="Note del servizio"
        value={f.notes}
        disabled={!canWrite}
        onChange={(e) => set("notes", e.target.value)}
      />
      {error != null && !conflict && (
        <FormError
          error={error}
          known={["covers", "covers_confirmed", "planning_mode", "margin_percent"]}
        />
      )}
      {conflict && (
        <Banner tone="err" role="alert">
          {errorMessage(error)}{" "}
          <Button size="sm" onClick={onSaved}>
            Ricarica
          </Button>
        </Banner>
      )}
      <div className="row">
        <Button type="submit" variant="primary" busy={busy} disabled={!dirty}>
          Salva servizio
        </Button>
        {dirty && <span className="muted">Modifiche non salvate</span>}
      </div>
    </form>
  );
}

// ---------- Portata ----------
function CourseSection({
  sid,
  service,
  course,
  dishes,
  planDishes,
  participants,
  canWrite,
  recipes,
  onChanged,
}: {
  sid: number;
  service: Service;
  course: Course;
  dishes: ServiceDish[];
  planDishes: Map<number, PlanDish>;
  participants: number | null | undefined;
  canWrite: boolean;
  recipes: Recipe[];
  onChanged: () => void;
}) {
  const { save } = useSave();
  const current = service.courses.find((c) => c.course === course)?.participation_percent ?? "100";
  const [part, setPart] = useState(decimalToInput(current));
  const [error, setError] = useState<unknown>(null);
  const dirty = parseDecimal(part) !== null && Number(parseDecimal(part)) !== Number(current);
  useDirtyFlag(`course-${service.id}-${course}`, dirty);

  const alts = dishes.filter((d) => d.serving === "alternativa");
  const shareSum = alts.reduce(
    (n, d) => n + (d.share_percent === null ? 0 : Number(d.share_percent)),
    0,
  );
  const serverSaysInconsistent = (p: PlanDish | undefined) =>
    p?.warnings.some((w) => typeof w !== "string" && w.code === "shares_inconsistent");
  const localInconsistent =
    service.planning_mode !== "confermato" &&
    alts.length > 1 &&
    Math.abs(shareSum - 100) > 0.001 &&
    !alts.some((d) => serverSaysInconsistent(planDishes.get(d.id)));

  const savePart = async () => {
    const v = parseDecimal(part);
    if (v === null) return;
    setError(null);
    const all = [
      ...service.courses.filter((c) => c.course !== course),
      { course, participation_percent: v },
    ];
    const settle = (r: SaveResult<unknown>) => {
      if (r.ok) onChanged();
      else setError(r.error);
    };
    settle(await save(() => api.putCourses(sid, service.id, all), settle));
  };

  return (
    <div className="course" role="group" aria-label={COURSE_LABEL[course]}>
      <div className="row between">
        <h3>{COURSE_LABEL[course]}</h3>
        <div className="row">
          <DecimalField
            label="Partecipazione"
            unit="%"
            className="inline-field"
            value={part}
            onChange={setPart}
            disabled={!canWrite}
            error={fieldError(error, "participation_percent")}
          />
          {dirty && (
            <Button size="sm" onClick={() => void savePart()}>
              Salva %
            </Button>
          )}
          {participants !== undefined && participants !== null && (
            <Badge title="Ospiti che prendono questa portata">{participants} partecipanti</Badge>
          )}
        </div>
      </div>
      {error != null && <FormError error={error} known={["participation_percent"]} />}
      {localInconsistent && (
        <Banner tone="warn" role="status">
          Le percentuali delle alternative sommano a {formatNumber(shareSum)}% invece di 100%.
        </Banner>
      )}
      <ul className="dishes">
        {dishes.map((d) => (
          <DishRow
            key={d.id}
            sid={sid}
            service={service}
            dish={d}
            plan={planDishes.get(d.id)}
            canWrite={canWrite}
            recipes={recipes}
            onChanged={onChanged}
          />
        ))}
      </ul>
    </div>
  );
}

// ---------- Piatto ----------
function PortionInfo({ plan, mode }: { plan: PlanDish | undefined; mode: PlanningMode }) {
  if (!plan) return null;
  const status = plan.status;
  const tone =
    status === "confermato"
      ? "ok"
      : status === "mancante"
        ? "err"
        : status === "misto"
          ? "info"
          : "neutral";
  return (
    <div className="portions" aria-label="Porzioni">
      <Badge tone={tone} dashed={status === "stimato"}>
        {status === "confermato"
          ? "✔ Confermato"
          : status === "stimato"
            ? "≈ Stimato"
            : status === "misto"
              ? "Misto"
              : "Quantità mancante"}
      </Badge>
      {plan.confirmed_portions != null &&
        (plan.confirmed_portions > 0 || status === "confermato") && (
          <span className="p-confirmed" title="Porzioni confermate">
            confermate <strong>{plan.confirmed_portions}</strong>
          </span>
        )}
      {plan.estimated_portions != null && (plan.estimated_portions > 0 || status === "stimato") && (
        <span className="p-estimated" title="Porzioni stimate con le percentuali">
          stimate <em>≈{plan.estimated_portions}</em>
        </span>
      )}
      <span title={mode === "confermato" ? "Porzioni di partenza" : "Confermate più stimate"}>
        base {plan.base_portions ?? "—"}
      </span>
      <span title="Con il margine prudenziale">
        pianificate <strong>{plan.planned_portions ?? "—"}</strong>
      </span>
    </div>
  );
}

function DishRow({
  sid,
  service,
  dish,
  plan,
  canWrite,
  recipes,
  onChanged,
}: {
  sid: number;
  service: Service;
  dish: ServiceDish;
  plan: PlanDish | undefined;
  canWrite: boolean;
  recipes: Recipe[];
  onChanged: () => void;
}) {
  const { save } = useSave();
  const [serving, setServing] = useState(dish.serving);
  const [share, setShare] = useState(decimalToInput(dish.share_percent));
  const [conf, setConf] = useState(
    dish.confirmed_portions === null ? "" : String(dish.confirmed_portions),
  );
  const [error, setError] = useState<unknown>(null);
  // Allinea i campi ai valori del server solo quando questi cambiano (es. dopo un salvataggio riuscito).
  useEffect(() => {
    setServing(dish.serving);
    setShare(decimalToInput(dish.share_percent));
    setConf(dish.confirmed_portions === null ? "" : String(dish.confirmed_portions));
  }, [dish.serving, dish.share_percent, dish.confirmed_portions]);
  const [confirmDel, setConfirmDel] = useState(false);
  const [replacing, setReplacing] = useState(false);
  const [busy, setBusy] = useState(false);

  const shareNum = share.trim() === "" ? null : parseDecimal(share);
  const confNum =
    conf.trim() === "" ? null : /^\d+$/.test(conf.trim()) ? Number(conf.trim()) : undefined;
  const sameNum = (x: string | null, y: string | null) =>
    (x === null && y === null) || (x !== null && y !== null && Number(x) === Number(y));
  const changed =
    serving !== dish.serving ||
    !sameNum(shareNum, dish.share_percent) ||
    (confNum ?? null) !== dish.confirmed_portions;
  useDirtyFlag(`dish-${dish.id}`, changed);

  const commit = async () => {
    if (!changed || busy) return;
    if (shareNum === null && share.trim() !== "")
      return setError(new Error("Percentuale non valida"));
    if (confNum === undefined) return setError(new Error("Inserisci un numero intero di porzioni"));
    setBusy(true);
    setError(null);
    const body: Partial<ServiceDish> = {
      serving,
      share_percent: shareNum,
      confirmed_portions: confNum,
    };
    const settle = (r: SaveResult<unknown>) => {
      setBusy(false);
      if (r.ok) onChanged();
      else setError(r.error);
    };
    settle(await save(() => api.updateDish(sid, service.id, dish.id, body), settle));
  };

  const remove = async () => {
    setBusy(true);
    const settle = (r: SaveResult<unknown>) => {
      setBusy(false);
      if (r.ok) {
        setConfirmDel(false);
        onChanged();
      } else setError(r.error);
    };
    settle(await save(() => api.removeDish(sid, service.id, dish.id), settle));
  };

  const replaceWith = async (recipe: Recipe) => {
    setBusy(true);
    setError(null);
    const settle = (r: SaveResult<unknown>) => {
      setBusy(false);
      if (r.ok) {
        setReplacing(false);
        onChanged();
      } else setError(r.error);
    };
    settle(
      await save(async () => {
        await api.addDish(sid, service.id, {
          course: dish.course,
          recipe: recipe.id,
          serving: dish.serving,
          share_percent: dish.share_percent,
          confirmed_portions: dish.confirmed_portions,
        });
        await api.removeDish(sid, service.id, dish.id);
      }, settle),
    );
  };

  const updateVersion = async () => {
    const recipe = recipes.find((r) => r.id === dish.recipe);
    if (recipe) await replaceWith(recipe);
  };

  const newVersion = dish.latest_version_number > dish.recipe_version_number;
  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === "Enter") {
      e.preventDefault();
      void commit();
    }
  };

  return (
    <li className="dish" onKeyDown={onKey}>
      <div className="row between">
        <div>
          <strong className="dish-name">{dish.recipe_name}</strong>{" "}
          <small className="muted">v{dish.recipe_version_number}</small>
          {newVersion && (
            <>
              {" "}
              <Badge tone="info" title="La ricetta è stata aggiornata dopo l'inserimento nel menu">
                Nuova versione disponibile (v{dish.latest_version_number})
              </Badge>{" "}
              {canWrite && (
                <Button size="sm" onClick={() => void updateVersion()} busy={busy}>
                  Usa la nuova
                </Button>
              )}
            </>
          )}
        </div>
        {canWrite && (
          <div className="row">
            <Button size="sm" onClick={() => setReplacing(true)} disabled={busy}>
              Sostituisci
            </Button>
            <Button
              size="sm"
              variant="danger"
              onClick={() => setConfirmDel(true)}
              disabled={busy}
              aria-label={`Rimuovi ${dish.recipe_name}`}
            >
              Rimuovi
            </Button>
          </div>
        )}
      </div>
      <PortionInfo plan={plan} mode={service.planning_mode} />
      <div className="dish-edit grid-3">
        <SelectField
          label="Servizio del piatto"
          value={serving}
          disabled={!canWrite}
          onChange={(e) => setServing(e.target.value as "alternativa" | "tutti")}
          onBlur={() => void commit()}
        >
          <option value="tutti">Servito a tutti</option>
          <option value="alternativa">Alternativa (scelta)</option>
        </SelectField>
        {serving === "alternativa" && (
          <DecimalField
            label="% stimata"
            unit="%"
            value={share}
            onChange={setShare}
            onBlur={() => void commit()}
          />
        )}
        <DecimalField
          integer
          label="Porzioni confermate"
          value={conf}
          onChange={setConf}
          onBlur={() => void commit()}
        />
      </div>
      {changed && !busy && (
        <div className="row">
          <Button size="sm" variant="primary" onClick={() => void commit()}>
            Salva piatto
          </Button>
          <span className="muted">Modifiche non salvate</span>
        </div>
      )}
      {error != null && (
        <Banner tone="err" role="alert">
          {error instanceof Error && !(error instanceof ApiError)
            ? error.message
            : errorMessage(error)}
        </Banner>
      )}
      <WarningList warnings={plan?.warnings} inline />
      {confirmDel && (
        <ConfirmDialog
          title="Rimuovere il piatto?"
          confirmLabel="Rimuovi"
          danger
          busy={busy}
          onConfirm={() => void remove()}
          onClose={() => setConfirmDel(false)}
        >
          «{dish.recipe_name}» verrà tolto da questo servizio. La ricetta resta nell'archivio.
        </ConfirmDialog>
      )}
      {replacing && (
        <Dialog title={`Sostituisci «${dish.recipe_name}»`} onClose={() => setReplacing(false)}>
          <p className="muted">
            Scegli la ricetta al suo posto: la percentuale e le porzioni confermate vengono
            mantenute.
          </p>
          <RecipePicker
            sid={sid}
            recipes={recipes}
            course={dish.course}
            onPick={(r) => void replaceWith(r)}
            label="Nuova ricetta"
          />
          {error != null && <FormError error={error} />}
        </Dialog>
      )}
    </li>
  );
}

// ---------- Aggiunta rapida ----------
function AddDish({
  sid,
  service,
  recipes,
  canWrite,
  onAdded,
}: {
  sid: number;
  service: Service;
  recipes: Recipe[];
  canWrite: boolean;
  onAdded: () => void;
}) {
  const { save } = useSave();
  const [course, setCourse] = useState<Course>("primo");
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  if (!canWrite) return null;
  const add = async (r: Recipe) => {
    setBusy(true);
    setError(null);
    const settle = (r2: SaveResult<unknown>) => {
      setBusy(false);
      if (r2.ok) onAdded();
      else setError(r2.error);
    };
    settle(
      await save(
        () => api.addDish(sid, service.id, { course, recipe: r.id, serving: "tutti" }),
        settle,
      ),
    );
  };
  return (
    <div className="add-dish card-lite" role="group" aria-label="Aggiungi un piatto">
      <h3>Aggiungi un piatto</h3>
      <div className="grid-2">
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
        <RecipePicker sid={sid} recipes={recipes} course={course} onPick={(r) => void add(r)} />
      </div>
      {busy && <p className="muted">Aggiunta in corso…</p>}
      {error != null && <FormError error={error} />}
    </div>
  );
}

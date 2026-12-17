import { useEffect, useId, useState } from "react";
import { ChevronRight, Copy, CopyPlus, Ellipsis, Repeat, Trash2 } from "lucide-react";
import { Link } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import { services as api } from "../../api/resources";
import type {
  Course,
  MenuCycle,
  PlanDish,
  PlanServiceInfo,
  Recipe,
  BuffetOptions,
  Service,
  ServiceDish,
  ServiceType,
  Serving,
  PlanningMode,
} from "../../api/types";
import { ConfirmDialog, Dialog } from "../../components/Dialog";
import { SwipeRow } from "../../components/Swipe";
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
  TextField,
  fieldError,
} from "../../components/ui";
import { useDirtyFlag, useSave, type SaveResult } from "../../hooks/save";
import { formatDateLong, formatDateShort, todayISO } from "../../lib/dates";
import { plural } from "../../lib/plural";
import { decimalToInput, formatNumber, parseDecimal } from "../../lib/decimal";
import {
  COURSES,
  COURSE_LABEL,
  COURSE_SINGULAR,
  BUFFET_SHARE_HINT,
  NO_BUFFET_OPTIONS,
  MODE_HELP,
  MODE_LABEL,
  SERVICE_LABEL,
  SERVING_LABEL,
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
  /** Opzioni buffet della struttura (campi in più nei piatti a buffet). */
  buffet?: BuffetOptions;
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

  const label = SERVICE_LABEL[serviceType];
  const title = `${label} — ${formatDateLong(date)}`;
  const heading = (
    <h2 className="pl-svc-title" aria-label={title}>
      {label}
      <span className="pl-svc-date">{formatDateLong(date)}</span>
    </h2>
  );
  if (!service) {
    return (
      <section className="pl-service" aria-label={title}>
        <header className="pl-svc-head">
          <div>{heading}</div>
        </header>
        <div className="pl-group pl-empty-card">
          <p className="pl-empty">Per questo servizio non c'è ancora nulla.</p>
          <FormError error={error} />
          <div className="pl-actions">
            {canWrite && (
              <Link
                className="btn btn-primary btn-lg"
                to={`/s/${sid}/pianifica/servizio?data=${date}&servizio=${serviceType}`}
              >
                Pianifica il servizio
              </Link>
            )}
            <Button size="lg" busy={busy} disabled={!canWrite} onClick={() => void create()}>
              Crea il servizio
            </Button>
            <Button size="lg" disabled={!canWrite} onClick={() => setDialog("apply")}>
              Applica il ciclo…
            </Button>
          </div>
          {!canWrite && (
            <p className="pl-note">Solo chef e amministratori possono creare servizi.</p>
          )}
        </div>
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
  const buffet = p.buffet ?? NO_BUFFET_OPTIONS;
  const hasBuffet =
    service.planning_mode === "solo_buffet" || service.dishes.some((d) => d.serving === "buffet");

  return (
    <section className="pl-service" aria-label={title}>
      <header className="pl-svc-head">
        <div>
          {heading}
          {(service.cycle_day || service.is_exception) && (
            <div className="pl-badges">
              {service.cycle_day ? (
                <Badge tone="info">Giorno {service.cycle_day} del ciclo</Badge>
              ) : null}
              {service.is_exception ? (
                <Badge tone="warn" title="Modificato rispetto al ciclo">
                  Modificato a mano
                </Badge>
              ) : null}
            </div>
          )}
        </div>
        <IconButton
          icon={Ellipsis}
          label="Altre azioni sul servizio"
          filled
          disabled={!canWrite}
          onClick={() => setDialog("actions")}
        />
      </header>

      <ServiceSettings
        key={`${service.id}-${service.row_version}`}
        sid={sid}
        service={service}
        canWrite={canWrite}
        onSaved={refresh}
      />
      <WarningList warnings={p.planService?.warnings} />
      <div className="pl-actions">
        <Link
          className="btn btn-secondary btn-sm"
          to={`/s/${sid}/pianifica/menu?dal=${date}&al=${date}`}
        >
          Menu da stampare
        </Link>
        {buffet.buffet_trays && hasBuffet && (
          <Link className="btn btn-secondary btn-sm" to={`/s/${sid}/pianifica/buffet?data=${date}`}>
            Produzione buffet
          </Link>
        )}
      </div>

      {byCourse.length === 0 && (
        <p className="pl-empty">Nessun piatto: aggiungine uno qui sotto.</p>
      )}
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
          buffet={buffet}
          onChanged={refresh}
        />
      ))}

      <AddDish
        sid={sid}
        service={service}
        recipes={p.recipes}
        canWrite={canWrite}
        stationLabel={!buffet.buffet_trays && p.defaultMode === "solo_buffet"}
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
  const [more, setMore] = useState(false);
  const moreId = useId();
  const hiddenError =
    fieldError(error, "planning_mode") !== undefined ||
    fieldError(error, "margin_percent") !== undefined;
  const moreOpen = more || hiddenError;
  const marginText =
    f.margin.trim() === "" ? `${formatNumber(service.effective_margin_percent)}%` : `${f.margin}%`;

  return (
    <form
      className="pl-set"
      aria-label="Impostazioni del servizio"
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      <h3 className="pl-sechead">Coperti e calcolo</h3>
      <div className="pl-group">
        <DecimalField
          integer
          label="Coperti"
          value={f.covers}
          onChange={(v) => set("covers", v)}
          error={fieldError(error, "covers")}
        />
        <CheckField
          label="Coperti confermati"
          checked={f.confirmed}
          onChange={(v) => set("confirmed", v)}
        />
        <button
          type="button"
          className="pl-disc"
          aria-expanded={moreOpen}
          aria-controls={moreId}
          onClick={() => setMore(!moreOpen)}
        >
          <span className="pl-disc-main">Calcolo e note</span>
          <span className="pl-disc-val">
            {MODE_LABEL[f.mode]} · margine {marginText}
          </span>
          <ChevronRight className="pl-disc-chev" size={18} aria-hidden="true" />
        </button>
        {moreOpen && (
          <div id={moreId} className="pl-more">
            <SelectField
              label="Modalità"
              value={f.mode}
              onChange={(e) => set("mode", e.target.value as PlanningMode)}
              error={fieldError(error, "planning_mode")}
            >
              {(Object.keys(MODE_LABEL) as PlanningMode[]).map((m) => (
                <option key={m} value={m}>
                  {MODE_LABEL[m]}
                </option>
              ))}
            </SelectField>
            <p className="pl-note pl-mode-help">{MODE_HELP[f.mode]}</p>
            <DecimalField
              label="Margine prudenziale"
              unit="%"
              value={f.margin}
              onChange={(v) => set("margin", v)}
              error={fieldError(error, "margin_percent")}
              placeholder={decimalToInput(service.effective_margin_percent)}
            />
            <TextAreaField
              className="pl-notes"
              label="Note del servizio"
              value={f.notes}
              disabled={!canWrite}
              onChange={(e) => set("notes", e.target.value)}
            />
          </div>
        )}
        <div className="pl-foot">
          {dirty ? <span className="pl-dirty">Modifiche non salvate</span> : <span />}
          <Button type="submit" variant="primary" busy={busy} disabled={!dirty}>
            Salva servizio
          </Button>
        </div>
      </div>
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
  buffet,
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
  buffet: BuffetOptions;
  onChanged: () => void;
}) {
  const { save } = useSave();
  const current = service.courses.find((c) => c.course === course)?.participation_percent ?? "100";
  const [part, setPart] = useState(decimalToInput(current));
  const [error, setError] = useState<unknown>(null);
  const dirty = parseDecimal(part) !== null && Number(parseDecimal(part)) !== Number(current);
  useDirtyFlag(`course-${service.id}-${course}`, dirty);

  // Buffet «grammi a testa»: grammi della portata per partecipante.
  const storedGrams = service.courses.find((c) => c.course === course)?.grams_per_head;
  const [grams, setGrams] = useState(decimalToInput(storedGrams ?? null));
  useEffect(() => setGrams(decimalToInput(storedGrams ?? null)), [storedGrams]);
  const gramsParsed = grams.trim() === "" ? null : parseDecimal(grams);
  const gramsDirty =
    (grams.trim() === "" || gramsParsed !== null) &&
    (gramsParsed === null ? null : Number(gramsParsed)) !==
      (storedGrams == null ? null : Number(storedGrams));
  useDirtyFlag(`course-grams-${service.id}-${course}`, gramsDirty);
  const showGrams =
    buffet.buffet_grams_per_head &&
    (service.planning_mode === "solo_buffet" || dishes.some((d) => d.serving === "buffet"));
  const saveGrams = async () => {
    setError(null);
    const all = [
      ...service.courses.filter((c) => c.course !== course),
      {
        course,
        participation_percent: parseDecimal(part) ?? current,
        grams_per_head: gramsParsed,
      },
    ];
    const settle = (r: SaveResult<unknown>) => {
      if (r.ok) onChanged();
      else setError(r.error);
    };
    settle(await save(() => api.putCourses(sid, service.id, all), settle));
  };

  const alts = dishes.filter((d) => d.serving === "alternativa");
  const shareSum = alts.reduce(
    (n, d) => n + (d.share_percent === null ? 0 : Number(d.share_percent)),
    0,
  );
  const serverSaysInconsistent = (p: PlanDish | undefined) =>
    p?.warnings.some((w) => typeof w !== "string" && w.code === "shares_inconsistent");
  const localInconsistent =
    service.planning_mode !== "confermato" &&
    service.planning_mode !== "solo_buffet" &&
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
    <section className="pl-course" role="group" aria-label={COURSE_LABEL[course]}>
      <div className="pl-sechead-row">
        <h3 className="pl-sechead">{COURSE_LABEL[course]}</h3>
        {participants !== undefined && participants !== null && (
          <span className="pl-part-count" title="Ospiti che prendono questa portata">
            {participants} partecipanti
          </span>
        )}
        <div className="pl-part-edit">
          <DecimalField
            label="Partecipazione"
            unit="%"
            className="pl-part"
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
        </div>
      </div>
      {showGrams && (
        <div className="pl-part-edit pl-grams">
          <DecimalField
            label="Grammi a testa"
            unit="g"
            className="pl-part"
            value={grams}
            onChange={setGrams}
            disabled={!canWrite}
            error={fieldError(error, "grams_per_head")}
            hint="Vuoto = si usa la quota di ogni piatto"
          />
          {gramsDirty && (
            <Button size="sm" onClick={() => void saveGrams()}>
              Salva g
            </Button>
          )}
        </div>
      )}
      {error != null && (
        <FormError error={error} known={["participation_percent", "grams_per_head"]} />
      )}
      {localInconsistent && (
        <Banner tone="warn" role="status">
          Le percentuali delle alternative sommano a {formatNumber(shareSum)}% invece di 100%.
        </Banner>
      )}
      <ul className="pl-group pl-dishes">
        {dishes.map((d) => (
          <DishRow
            key={d.id}
            sid={sid}
            service={service}
            dish={d}
            plan={planDishes.get(d.id)}
            canWrite={canWrite}
            recipes={recipes}
            buffet={buffet}
            onChanged={onChanged}
          />
        ))}
      </ul>
    </section>
  );
}

// ---------- Piatto ----------
const STATUS_TEXT: Record<string, string> = {
  confermato: "✔ Confermato",
  stimato: "≈ Stimato",
  misto: "Misto",
};

/** Stato delle porzioni del piatto: un badge piccolo. */
function PortionStatus({ plan }: { plan: PlanDish | undefined }) {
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
    <Badge tone={tone} dashed={status === "stimato"}>
      {STATUS_TEXT[status] ?? "Quantità mancante"}
    </Badge>
  );
}

/** Porzioni a destra della riga: pianificate in evidenza, base sotto (cifre tabulari). */
function PortionNumbers({ plan }: { plan: PlanDish | undefined }) {
  return (
    <div className="pd-portions" aria-label="Porzioni">
      <span className="pd-cap">pianificate</span> <strong>{plan?.planned_portions ?? "—"}</strong>{" "}
      <small title="Porzioni di partenza, prima del margine prudenziale">
        base {plan?.base_portions ?? "—"}
      </small>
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
  buffet,
  onChanged,
}: {
  sid: number;
  service: Service;
  dish: ServiceDish;
  plan: PlanDish | undefined;
  canWrite: boolean;
  recipes: Recipe[];
  buffet: BuffetOptions;
  onChanged: () => void;
}) {
  const { save } = useSave();
  // «Solo buffet»: ogni piatto è a buffet, si indica solo la quota (niente scelta del servizio né quantità confermate).
  const solo = service.planning_mode === "solo_buffet";
  const [serving_, setServing] = useState(dish.serving);
  const [share, setShare] = useState(decimalToInput(dish.share_percent));
  const [conf, setConf] = useState(
    dish.confirmed_portions === null ? "" : String(dish.confirmed_portions),
  );
  const [minP, setMinP] = useState(dish.min_portions === null ? "" : String(dish.min_portions));
  const [station, setStation] = useState(dish.station);
  const [left, setLeft] = useState(decimalToInput(dish.leftover_portions));
  const [error, setError] = useState<unknown>(null);
  // Allinea i campi ai valori del server solo quando questi cambiano (es. dopo un salvataggio riuscito).
  useEffect(() => {
    setServing(dish.serving);
    setShare(decimalToInput(dish.share_percent));
    setConf(dish.confirmed_portions === null ? "" : String(dish.confirmed_portions));
    setMinP(dish.min_portions === null ? "" : String(dish.min_portions));
    setStation(dish.station);
    setLeft(decimalToInput(dish.leftover_portions));
  }, [
    dish.serving,
    dish.share_percent,
    dish.confirmed_portions,
    dish.min_portions,
    dish.station,
    dish.leftover_portions,
  ]);
  const [confirmDel, setConfirmDel] = useState(false);
  const [replacing, setReplacing] = useState(false);
  const [busy, setBusy] = useState(false);

  const shareNum = share.trim() === "" ? null : parseDecimal(share);
  const confNum =
    conf.trim() === "" ? null : /^\d+$/.test(conf.trim()) ? Number(conf.trim()) : undefined;
  const sameNum = (x: string | null, y: string | null) =>
    (x === null && y === null) || (x !== null && y !== null && Number(x) === Number(y));
  const minNum =
    minP.trim() === "" ? null : /^\d+$/.test(minP.trim()) ? Number(minP.trim()) : undefined;
  const leftNum = left.trim() === "" ? null : parseDecimal(left);
  const isBuffet = solo || serving_ === "buffet";
  const showMin = isBuffet && buffet.buffet_min_display;
  const showStation = isBuffet && buffet.buffet_trays;
  // Gli avanzi si registrano a servizio concluso (oggi o passato).
  const showLeft =
    (solo || dish.serving === "buffet") &&
    buffet.buffet_learn_leftovers &&
    service.date <= todayISO();
  const minChanged = showMin && (minNum ?? null) !== dish.min_portions;
  const stationChanged = showStation && station.trim() !== dish.station;
  const leftChanged = showLeft && !sameNum(leftNum, dish.leftover_portions);
  const changed =
    (!solo && serving_ !== dish.serving) ||
    !sameNum(shareNum, dish.share_percent) ||
    (!solo && (confNum ?? null) !== dish.confirmed_portions) ||
    minChanged ||
    stationChanged ||
    leftChanged;
  useDirtyFlag(`dish-${dish.id}`, changed);

  const commit = async () => {
    if (!changed || busy) return;
    if (shareNum === null && share.trim() !== "")
      return setError(new Error("Percentuale non valida"));
    if (confNum === undefined) return setError(new Error("Inserisci un numero intero di porzioni"));
    if (minNum === undefined)
      return setError(new Error("Il minimo in esposizione è un numero intero"));
    if (leftNum === null && left.trim() !== "") return setError(new Error("Avanzi non validi"));
    setBusy(true);
    setError(null);
    const body: Partial<ServiceDish> = solo
      ? { share_percent: shareNum }
      : { serving: serving_, share_percent: shareNum, confirmed_portions: confNum };
    // I campi buffet si inviano solo se modificati: l'operatore può registrare gli avanzi ma non il resto.
    if (minChanged) body.min_portions = minNum;
    if (stationChanged) body.station = station.trim();
    if (leftChanged) body.leftover_portions = leftNum;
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
          min_portions: dish.min_portions,
          station: dish.station,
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

  const [open, setOpen] = useState(false);
  const editId = useId();
  const warns = plan?.warnings ?? [];
  const sharePart = dish.share_percent !== null ? ` ${formatNumber(dish.share_percent)}%` : "";
  const isBuffetNow = solo || dish.serving === "buffet";
  const serving = isBuffetNow
    ? `Buffet${sharePart ? ` · quota${sharePart}` : ""}${dish.station ? ` · ${dish.station}` : ""}`
    : dish.serving === "alternativa"
      ? `Alternativa${sharePart}`
      : "Per tutti";

  return (
    <li className={`pl-dish ${open ? "is-open" : ""}`} onKeyDown={onKey}>
      <SwipeRow
        className="pl-swipe"
        left={
          canWrite
            ? {
                label: "Rimuovi",
                tone: "danger",
                icon: <Trash2 size={20} aria-hidden="true" />,
                onTrigger: () => setConfirmDel(true),
              }
            : undefined
        }
      >
        <div className="pl-dish-row">
          <button
            type="button"
            className="pl-dish-head"
            aria-expanded={open}
            aria-controls={editId}
            onClick={() => setOpen(!open)}
          >
            <span className="pd-main">
              <span className="pd-name dish-name">
                {dish.recipe_name} <small>v{dish.recipe_version_number}</small>
              </span>
              <span className="pd-meta">
                <PortionStatus plan={plan} />
                <span className="pd-serving">{serving}</span>
                {newVersion && (
                  <Badge
                    tone="info"
                    title="La ricetta è stata aggiornata dopo l'inserimento nel menu"
                  >
                    Nuova versione
                  </Badge>
                )}
                {warns.length > 0 && (
                  <Badge tone="warn" title="Apri la riga per leggere gli avvisi">
                    {plural(warns.length, "avviso", "avvisi")}
                  </Badge>
                )}
              </span>
            </span>
            <ChevronRight className="pd-chev" size={18} aria-hidden="true" />
          </button>
          <PortionNumbers plan={plan} />
        </div>
      </SwipeRow>
      {open && (
        <div id={editId} className="pl-dish-edit">
          <div className="pl-edit-rows">
            {!solo && (
              <SelectField
                label="Servizio del piatto"
                value={serving_}
                disabled={!canWrite}
                onChange={(e) => {
                  const next = e.target.value as Serving;
                  setServing(next);
                  // La percentuale cambia significato (alternativa ≠ quota buffet) e il buffet è sempre
                  // stimato: i valori rimasti da prima non devono restare nascosti.
                  setShare("");
                  if (next === "buffet") setConf("");
                }}
                onBlur={() => void commit()}
              >
                <option value="tutti">{SERVING_LABEL.tutti}</option>
                <option value="alternativa">{SERVING_LABEL.alternativa}</option>
                <option value="buffet">{SERVING_LABEL.buffet}</option>
              </SelectField>
            )}
            {!solo && serving_ === "alternativa" && (
              <DecimalField
                label="% stimata"
                unit="%"
                value={share}
                onChange={setShare}
                onBlur={() => void commit()}
              />
            )}
            {(solo || serving_ === "buffet") && (
              <DecimalField
                label="Quota ospiti"
                unit="%"
                hint={BUFFET_SHARE_HINT}
                value={share}
                onChange={setShare}
                onBlur={() => void commit()}
              />
            )}
            {showMin && (
              <DecimalField
                integer
                label="Minimo in esposizione"
                hint="Porzioni minime sempre pronte sul buffet"
                value={minP}
                onChange={setMinP}
                onBlur={() => void commit()}
                disabled={!canWrite}
              />
            )}
            {showStation && (
              <TextField
                label="Banco"
                value={station}
                maxLength={40}
                onChange={(e) => setStation(e.target.value)}
                onBlur={() => void commit()}
                disabled={!canWrite}
              />
            )}
            {showLeft && (
              <DecimalField
                label="Porzioni avanzate"
                hint="A servizio finito: quante porzioni sono rimaste"
                value={left}
                onChange={setLeft}
                onBlur={() => void commit()}
              />
            )}
            {!solo && serving_ !== "buffet" && (
              <DecimalField
                integer
                label="Porzioni confermate"
                value={conf}
                onChange={setConf}
                onBlur={() => void commit()}
              />
            )}
          </div>
          {plan?.explanation && <p className="pd-explain">{plan.explanation}</p>}
          {buffet.buffet_learn_leftovers &&
            isBuffet &&
            plan?.suggested_share_percent != null &&
            Number(plan.suggested_share_percent) !== Number(shareNum ?? NaN) && (
              <p className="pd-suggest">
                <span
                  title={(plan.suggestion_basis ?? [])
                    .map(
                      (b) =>
                        `${formatDateShort(b.date)}: ${b.planned} pianificate, ${formatNumber(b.leftover)} avanzate su ${b.participants} partecipanti`,
                    )
                    .join("\n")}
                >
                  Proposta: <strong>{formatNumber(plan.suggested_share_percent)}%</strong> (media di{" "}
                  {plural(plan.suggestion_basis?.length ?? 0, "servizio", "servizi")})
                </span>
                <Button
                  size="sm"
                  onClick={() => setShare(decimalToInput(plan.suggested_share_percent ?? null))}
                >
                  Usa
                </Button>
              </p>
            )}
          {plan && (
            <p className="pd-detail">
              {plan.confirmed_portions != null && (
                <span>
                  confermate <strong>{plan.confirmed_portions}</strong>
                </span>
              )}
              {plan.estimated_portions != null && (
                <span>
                  stimate <strong>≈{plan.estimated_portions}</strong>
                </span>
              )}
              <span>
                con margine <strong>{plan.planned_portions ?? "—"}</strong>
              </span>
            </p>
          )}
          {changed && !busy && (
            <div className="pl-actions">
              <Button size="sm" variant="primary" onClick={() => void commit()}>
                Salva piatto
              </Button>
              <span className="pl-dirty">Modifiche non salvate</span>
            </div>
          )}
          {canWrite && (
            <div className="pl-actions">
              {newVersion && (
                <Button size="sm" onClick={() => void updateVersion()} busy={busy}>
                  Usa la nuova (v{dish.latest_version_number})
                </Button>
              )}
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
          {error != null && (
            <Banner tone="err" role="alert">
              {error instanceof Error && !(error instanceof ApiError)
                ? error.message
                : errorMessage(error)}
            </Banner>
          )}
          <WarningList warnings={warns} inline />
        </div>
      )}
      {error != null && !open && (
        <Banner tone="err" role="alert">
          {error instanceof Error && !(error instanceof ApiError)
            ? error.message
            : errorMessage(error)}
        </Banner>
      )}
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
  stationLabel,
  onAdded,
}: {
  /** Struttura «solo buffet»: la portata del nuovo piatto si chiama «Banco». */
  stationLabel?: boolean;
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
        () =>
          api.addDish(sid, service.id, {
            course,
            recipe: r.id,
            serving: service.planning_mode === "solo_buffet" ? "buffet" : "tutti",
          }),
        settle,
      ),
    );
  };
  return (
    <section className="pl-add" role="group" aria-label="Aggiungi un piatto">
      <h3 className="pl-sechead">Aggiungi un piatto</h3>
      <div className="pl-group pl-add-rows">
        <SelectField
          label={stationLabel ? "Banco" : "Portata"}
          value={course}
          onChange={(e) => setCourse(e.target.value as Course)}
        >
          {COURSES.map((c) => (
            <option key={c} value={c}>
              {COURSE_SINGULAR[c]}
            </option>
          ))}
        </SelectField>
        <div className="pl-picker">
          <RecipePicker sid={sid} recipes={recipes} course={course} onPick={(r) => void add(r)} />
        </div>
      </div>
      {busy && <p className="pl-note">Aggiunta in corso…</p>}
      {error != null && <FormError error={error} />}
    </section>
  );
}

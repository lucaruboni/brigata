import { useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { cycles as api } from "../../api/resources";
import type {
  BuffetOptions,
  Course,
  CycleDish,
  MenuCycle,
  Recipe,
  ServiceType,
  Serving,
} from "../../api/types";
import { errorMessage } from "../../api/client";
import { ConfirmDialog } from "../../components/Dialog";
import { Badge, Banner, Button, DecimalField, SelectField, TextField } from "../../components/ui";
import { keys } from "../../hooks/queries";
import { useDirtyFlag, useSave } from "../../hooks/save";
import { todayISO } from "../../lib/dates";
import { formatDayMonth, upcomingDatesForDay } from "../../lib/cycles";
import { decimalToInput, formatNumber, parseDecimal } from "../../lib/decimal";
import {
  BUFFET_SHARE_HINT,
  NO_BUFFET_OPTIONS,
  COURSES,
  COURSE_LABEL,
  COURSE_SINGULAR,
  SERVICE_LABEL,
  SERVING_LABEL,
} from "../../lib/labels";
import { RecipePicker } from "../plan/ServiceDialogs";

interface GridProps {
  sid: number;
  cycle: MenuCycle;
  services: ServiceType[];
  recipes: Recipe[];
  canWrite: boolean;
  /** Opzioni buffet della struttura (campi in più nei piatti a buffet). */
  buffet?: BuffetOptions;
  /** Data di riferimento per "prossime date" (di norma oggi). */
  today?: string;
}

/** Griglia giorno 1..N × servizi della struttura. */
export function CycleGrid({
  sid,
  cycle,
  services,
  recipes,
  canWrite,
  buffet = NO_BUFFET_OPTIONS,
  today = todayISO(),
}: GridProps) {
  const days = Array.from({ length: cycle.length_days }, (_, i) => i + 1);
  return (
    <div className="cycle-grid" role="list" aria-label="Giorni del ciclo">
      {days.map((day) => {
        const dates = upcomingDatesForDay(cycle, day, today, 4);
        return (
          <section
            key={day}
            className="card cycle-day"
            role="listitem"
            aria-label={`Giorno ${day}`}
          >
            <h3>
              Giorno {day}
              {dates.length > 0 && (
                <span className="muted cycle-dates">
                  {" "}
                  → {dates.map(formatDayMonth).join(", ")}…
                </span>
              )}
            </h3>
            <div className="cycle-cells">
              {services.map((svc) => (
                <CycleCell
                  key={svc}
                  sid={sid}
                  cycle={cycle}
                  day={day}
                  service={svc}
                  recipes={recipes}
                  canWrite={canWrite}
                  buffet={buffet}
                />
              ))}
            </div>
          </section>
        );
      })}
    </div>
  );
}

function CycleCell({
  sid,
  cycle,
  day,
  service,
  recipes,
  canWrite,
  buffet,
}: {
  sid: number;
  cycle: MenuCycle;
  day: number;
  service: ServiceType;
  recipes: Recipe[];
  canWrite: boolean;
  buffet: BuffetOptions;
}) {
  const { save } = useSave();
  const qc = useQueryClient();
  const [adding, setAdding] = useState(false);
  const [course, setCourse] = useState<Course>("primo");
  const [error, setError] = useState<string | null>(null);
  const dishes = cycle.dishes
    .filter((d) => d.day_index === day && d.service_type === service)
    .sort((a, b) => a.sort - b.sort || a.id - b.id);
  const refresh = () => void qc.invalidateQueries({ queryKey: keys.cycles(sid) });
  const groups = COURSES.map((c) => ({
    course: c,
    dishes: dishes.filter((d) => d.course === c),
  })).filter((g) => g.dishes.length > 0);
  const label = `${SERVICE_LABEL[service]} del giorno ${day}`;

  const add = async (r: Recipe) => {
    setError(null);
    const res = await save(() =>
      api.addDish(sid, cycle.id, {
        day_index: day,
        service_type: service,
        course,
        recipe: r.id,
        serving: "tutti",
      }),
    );
    if (res.ok) {
      refresh();
      setAdding(false);
    } else setError(errorMessage(res.error));
  };

  return (
    <div className="cycle-cell" role="group" aria-label={label}>
      <h4>{SERVICE_LABEL[service]}</h4>
      {groups.length === 0 && <p className="muted">Nessun piatto.</p>}
      {groups.map((g) => (
        <CellCourse
          key={g.course}
          sid={sid}
          cycle={cycle}
          day={day}
          service={service}
          course={g.course}
          dishes={g.dishes}
          canWrite={canWrite}
          buffet={buffet}
          onChanged={refresh}
        />
      ))}
      {error && (
        <Banner tone="err" role="alert">
          {error}
        </Banner>
      )}
      {canWrite &&
        (adding ? (
          <div
            className="card-lite stack"
            role="group"
            aria-label={`Aggiungi un piatto a ${label}`}
          >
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
            <div>
              <Button size="sm" onClick={() => setAdding(false)}>
                Chiudi
              </Button>
            </div>
          </div>
        ) : (
          <Button
            size="sm"
            onClick={() => setAdding(true)}
            aria-label={`Aggiungi piatto a ${label}`}
          >
            + Aggiungi piatto
          </Button>
        ))}
    </div>
  );
}

function CellCourse({
  sid,
  cycle,
  day,
  service,
  course,
  dishes,
  canWrite,
  buffet,
  onChanged,
}: {
  sid: number;
  cycle: MenuCycle;
  day: number;
  service: ServiceType;
  course: Course;
  dishes: CycleDish[];
  canWrite: boolean;
  buffet: BuffetOptions;
  onChanged: () => void;
}) {
  const { save } = useSave();
  const stored = cycle.courses.find(
    (c) => c.day_index === day && c.service_type === service && c.course === course,
  )?.participation_percent;
  const serverText = stored ? decimalToInput(stored) : "100";
  const [part, setPart] = useState(serverText);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => setPart(serverText), [serverText]);
  const parsed = parseDecimal(part);
  const dirty = parsed !== null && Number(parsed) !== Number(stored ?? 100);
  useDirtyFlag(`cycle-course-${cycle.id}-${day}-${service}-${course}`, dirty);

  // Buffet «grammi a testa» della portata.
  const storedGrams = cycle.courses.find(
    (c) => c.day_index === day && c.service_type === service && c.course === course,
  )?.grams_per_head;
  const gramsText = decimalToInput(storedGrams ?? null);
  const [grams, setGrams] = useState(gramsText);
  useEffect(() => setGrams(gramsText), [gramsText]);
  const gramsParsed = grams.trim() === "" ? null : parseDecimal(grams);
  const gramsDirty =
    (grams.trim() === "" || gramsParsed !== null) &&
    (gramsParsed === null ? null : Number(gramsParsed)) !==
      (storedGrams == null ? null : Number(storedGrams));
  useDirtyFlag(`cycle-grams-${cycle.id}-${day}-${service}-${course}`, gramsDirty);
  const showGrams = buffet.buffet_grams_per_head && dishes.some((d) => d.serving === "buffet");
  const saveGrams = async () => {
    setError(null);
    const r = await save(() =>
      api.putCourses(sid, cycle.id, [
        {
          day_index: day,
          service_type: service,
          course,
          participation_percent: parsed ?? stored ?? "100",
          grams_per_head: gramsParsed,
        },
      ]),
    );
    if (r.ok) onChanged();
    else setError(errorMessage(r.error));
  };

  const alts = dishes.filter((d) => d.serving === "alternativa");
  const sum = alts.reduce(
    (n, d) => n + (d.share_percent === null ? 0 : Number(d.share_percent)),
    0,
  );

  const savePart = async () => {
    if (parsed === null) return;
    setError(null);
    const r = await save(() =>
      api.putCourses(sid, cycle.id, [
        { day_index: day, service_type: service, course, participation_percent: parsed },
      ]),
    );
    if (r.ok) onChanged();
    else setError(errorMessage(r.error));
  };

  return (
    <div
      className="course"
      role="group"
      aria-label={`${COURSE_LABEL[course]}, giorno ${day}, ${SERVICE_LABEL[service]}`}
    >
      <div className="row between">
        <strong>{COURSE_LABEL[course]}</strong>
        <span className="row">
          <DecimalField
            label={`Partecipazione ${COURSE_LABEL[course]} (giorno ${day}, ${SERVICE_LABEL[service]})`}
            unit="%"
            className="cell-field"
            value={part}
            disabled={!canWrite}
            onChange={setPart}
          />
          {dirty && (
            <Button size="sm" variant="primary" onClick={() => void savePart()}>
              Salva %
            </Button>
          )}
        </span>
      </div>
      {showGrams && (
        <span className="row">
          <DecimalField
            label={`Grammi a testa ${COURSE_LABEL[course]} (giorno ${day}, ${SERVICE_LABEL[service]})`}
            unit="g"
            className="cell-field"
            value={grams}
            disabled={!canWrite}
            onChange={setGrams}
          />
          {gramsDirty && (
            <Button size="sm" variant="primary" onClick={() => void saveGrams()}>
              Salva g
            </Button>
          )}
        </span>
      )}
      {error && (
        <p className="field-error" role="alert">
          {error}
        </p>
      )}
      {alts.length > 1 && Math.abs(sum - 100) > 0.001 && (
        <Badge tone="warn">Le percentuali sommano a {formatNumber(sum)}%, non a 100%</Badge>
      )}
      <ul className="dishes">
        {dishes.map((d) => (
          <CycleDishRow
            key={d.id}
            sid={sid}
            cycleId={cycle.id}
            dish={d}
            canWrite={canWrite}
            buffet={buffet}
            onChanged={onChanged}
          />
        ))}
      </ul>
    </div>
  );
}

function CycleDishRow({
  sid,
  cycleId,
  dish,
  canWrite,
  buffet,
  onChanged,
}: {
  sid: number;
  cycleId: number;
  dish: CycleDish;
  canWrite: boolean;
  buffet: BuffetOptions;
  onChanged: () => void;
}) {
  const { save } = useSave();
  const [serving, setServing] = useState(dish.serving);
  const [share, setShare] = useState(decimalToInput(dish.share_percent));
  const [minP, setMinP] = useState(dish.min_portions === null ? "" : String(dish.min_portions));
  const [station, setStation] = useState(dish.station);
  const [error, setError] = useState<string | null>(null);
  const [del, setDel] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    setServing(dish.serving);
    setShare(decimalToInput(dish.share_percent));
    setMinP(dish.min_portions === null ? "" : String(dish.min_portions));
    setStation(dish.station);
  }, [dish.serving, dish.share_percent, dish.min_portions, dish.station]);
  const shareNum = share.trim() === "" ? null : parseDecimal(share);
  const same = (a: string | null, b: string | null) =>
    (a === null && b === null) || (a !== null && b !== null && Number(a) === Number(b));
  const minNum =
    minP.trim() === "" ? null : /^\d+$/.test(minP.trim()) ? Number(minP.trim()) : undefined;
  const showMin = serving === "buffet" && buffet.buffet_min_display;
  const showStation = serving === "buffet" && buffet.buffet_trays;
  const minChanged = showMin && (minNum ?? null) !== dish.min_portions;
  const stationChanged = showStation && station.trim() !== dish.station;
  const changed =
    serving !== dish.serving || !same(shareNum, dish.share_percent) || minChanged || stationChanged;
  useDirtyFlag(`cycle-dish-${dish.id}`, changed);

  const commit = async () => {
    if (!changed || busy) return;
    if (shareNum === null && share.trim() !== "") return setError("Percentuale non valida");
    if (minNum === undefined) return setError("Il minimo in esposizione è un numero intero");
    setBusy(true);
    setError(null);
    const r = await save(() =>
      api.updateDish(sid, cycleId, dish.id, {
        serving,
        share_percent: serving === "tutti" ? null : shareNum,
        ...(minChanged ? { min_portions: minNum } : {}),
        ...(stationChanged ? { station: station.trim() } : {}),
      }),
    );
    setBusy(false);
    if (r.ok) onChanged();
    else setError(errorMessage(r.error));
  };
  const remove = async () => {
    setBusy(true);
    const r = await save(() => api.removeDish(sid, cycleId, dish.id));
    setBusy(false);
    setDel(false);
    if (r.ok) onChanged();
    else setError(errorMessage(r.error));
  };

  return (
    <li
      className="dish"
      onKeyDown={(e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          void commit();
        }
      }}
    >
      <div className="row between">
        <strong className="dish-name">
          {dish.recipe_name}
          {dish.serving === "buffet" && (
            <Badge tone="neutral" title="Servito a buffet: ognuno si serve da solo">
              Buffet
            </Badge>
          )}
        </strong>
        {canWrite && (
          <Button
            size="sm"
            variant="danger"
            onClick={() => setDel(true)}
            aria-label={`Rimuovi ${dish.recipe_name}`}
          >
            Rimuovi
          </Button>
        )}
      </div>
      <div className="dish-edit grid-2">
        <SelectField
          label={`Servizio di ${dish.recipe_name}`}
          value={serving}
          disabled={!canWrite}
          onChange={(e) => {
            setServing(e.target.value as Serving);
            setShare(""); // la percentuale cambia significato fra alternativa e quota buffet
          }}
          onBlur={() => void commit()}
        >
          <option value="tutti">{SERVING_LABEL.tutti}</option>
          <option value="alternativa">{SERVING_LABEL.alternativa}</option>
          <option value="buffet">{SERVING_LABEL.buffet}</option>
        </SelectField>
        {serving === "buffet" && (
          <DecimalField
            label={`Quota ospiti di ${dish.recipe_name}`}
            unit="%"
            hint={BUFFET_SHARE_HINT}
            value={share}
            disabled={!canWrite}
            onChange={setShare}
            onBlur={() => void commit()}
          />
        )}
        {showMin && (
          <DecimalField
            integer
            label={`Minimo in esposizione di ${dish.recipe_name}`}
            value={minP}
            disabled={!canWrite}
            onChange={setMinP}
            onBlur={() => void commit()}
          />
        )}
        {showStation && (
          <TextField
            label={`Banco di ${dish.recipe_name}`}
            value={station}
            maxLength={40}
            disabled={!canWrite}
            onChange={(e) => setStation(e.target.value)}
            onBlur={() => void commit()}
          />
        )}
        {serving === "alternativa" && (
          <DecimalField
            label={`% stimata di ${dish.recipe_name}`}
            unit="%"
            value={share}
            disabled={!canWrite}
            onChange={setShare}
            onBlur={() => void commit()}
          />
        )}
      </div>
      {changed && !busy && canWrite && (
        <div className="row">
          <Button size="sm" variant="primary" onClick={() => void commit()}>
            Salva piatto
          </Button>
          <span className="muted">Modifiche non salvate</span>
        </div>
      )}
      {error && (
        <p className="field-error" role="alert">
          {error}
        </p>
      )}
      {del && (
        <ConfirmDialog
          title="Togliere il piatto dal ciclo?"
          confirmLabel="Rimuovi"
          danger
          busy={busy}
          onConfirm={() => void remove()}
          onClose={() => setDel(false)}
        >
          «{dish.recipe_name}» verrà tolto da questo giorno del ciclo. I servizi già generati non
          cambiano.
        </ConfirmDialog>
      )}
    </li>
  );
}

import { useState } from "react";
import { Link } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import { cycles as cyclesApi, services as servicesApi } from "../../api/resources";
import type { Course, MenuCycle, Recipe, Service, ServiceType } from "../../api/types";
import { Autocomplete } from "../../components/Autocomplete";
import { Dialog } from "../../components/Dialog";
import {
  Banner,
  Button,
  CheckField,
  FormError,
  SelectField,
  TextField,
  fieldError,
} from "../../components/ui";
import { useSave, type SaveResult } from "../../hooks/save";
import { addDays, diffDays, formatDateShort } from "../../lib/dates";
import { SERVICE_LABEL, SERVICE_TYPES } from "../../lib/labels";
import { RecipeForm } from "../shared/RecipeForm";
import { plural } from "../../lib/plural";

function useRefreshPlan(sid: number) {
  const qc = useQueryClient();
  return () => {
    void qc.invalidateQueries({ queryKey: ["s", sid, "services"] });
    void qc.invalidateQueries({ queryKey: ["s", sid, "plan"] });
  };
}

const norm = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

/** Scelta ricetta con autocompletamento e creazione veloce. */
export function RecipePicker({
  sid,
  recipes,
  course,
  onPick,
  label = "Cerca ricetta",
}: {
  sid: number;
  recipes: Recipe[];
  course: Course;
  onPick: (r: Recipe) => void;
  label?: string;
}) {
  const [q, setQ] = useState("");
  const [creating, setCreating] = useState<string | null>(null);
  const items = recipes
    .filter((r) => r.active && (!q.trim() || norm(r.name).includes(norm(q.trim()))))
    .sort(
      // i piatti prima, le preparazioni di base dopo (con l'etichetta «Base»)
      (a, b) =>
        Number(!!a.is_base) - Number(!!b.is_base) ||
        Number(b.category === course) - Number(a.category === course) ||
        a.name.localeCompare(b.name, "it"),
    )
    .slice(0, 8)
    .map((r) => ({
      id: r.id,
      label: r.name,
      sublabel: r.is_base ? undefined : r.category,
      tag: r.is_base ? "Base" : undefined,
    }));
  return (
    <>
      <Autocomplete
        label={label}
        query={q}
        onQueryChange={setQ}
        items={items}
        onSelect={(it) => {
          const r = recipes.find((x) => x.id === it.id);
          if (r) {
            onPick(r);
            setQ("");
          }
        }}
        onCreate={(n) => setCreating(n)}
        createLabel={(n) => `+ Crea ricetta veloce «${n}»`}
        placeholder="Scrivi il nome del piatto…"
      />
      {creating !== null && (
        <Dialog title="Nuova ricetta veloce" wide onClose={() => setCreating(null)}>
          <p className="muted">
            Inserisci almeno nome, porzioni e gli ingredienti principali. Potrai completarla dopo da
            «Ricette».
          </p>
          <RecipeForm
            sid={sid}
            initialName={creating}
            initialCategory={course}
            onCancel={() => setCreating(null)}
            onSaved={(r) => {
              setCreating(null);
              setQ("");
              onPick(r);
            }}
          />
        </Dialog>
      )}
    </>
  );
}

export function DuplicateDialog({
  sid,
  service,
  onClose,
}: {
  sid: number;
  service: Service;
  onClose: () => void;
}) {
  const { save } = useSave();
  const refresh = useRefreshPlan(sid);
  const [to, setTo] = useState(addDays(service.date, 1));
  const [type, setType] = useState<ServiceType>(service.service_type);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [done, setDone] = useState(false);
  const submit = async () => {
    setBusy(true);
    setError(null);
    const settle = (r: SaveResult<unknown>) => {
      setBusy(false);
      if (r.ok) {
        setDone(true);
        refresh();
      } else setError(r.error);
    };
    settle(
      await save(
        () => servicesApi.duplicate(sid, service.id, { to_date: to, service_type: type }),
        settle,
      ),
    );
  };
  return (
    <Dialog
      wide
      title="Duplica servizio"
      onClose={onClose}
      footer={
        done ? (
          <Button variant="primary" onClick={onClose}>
            Chiudi
          </Button>
        ) : (
          <>
            <Button onClick={onClose} disabled={busy}>
              Annulla
            </Button>
            <Button variant="primary" busy={busy} disabled={!to} onClick={() => void submit()}>
              Duplica
            </Button>
          </>
        )
      }
    >
      {done ? (
        <Banner tone="ok" role="status">
          Servizio copiato al {formatDateShort(to)}.
        </Banner>
      ) : (
        <div className="stack">
          <p>
            Copia piatti, portate e modalità di {SERVICE_LABEL[service.service_type].toLowerCase()}{" "}
            del {formatDateShort(service.date)}. Le porzioni confermate non vengono copiate.
          </p>
          <FormError error={error} known={["to_date", "service_type"]} />
          <TextField
            label="Copia al giorno"
            type="date"
            value={to}
            onChange={(e) => setTo(e.target.value)}
            error={fieldError(error, "to_date")}
          />
          <SelectField
            label="Servizio di destinazione"
            value={type}
            onChange={(e) => setType(e.target.value as ServiceType)}
            error={fieldError(error, "service_type")}
          >
            {SERVICE_TYPES.map((t) => (
              <option key={t} value={t}>
                {SERVICE_LABEL[t]}
              </option>
            ))}
          </SelectField>
        </div>
      )}
    </Dialog>
  );
}

export function DuplicateDayDialog({
  sid,
  date,
  onClose,
}: {
  sid: number;
  date: string;
  onClose: () => void;
}) {
  const { save } = useSave();
  const refresh = useRefreshPlan(sid);
  const [to, setTo] = useState(addDays(date, 1));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [done, setDone] = useState(false);
  const submit = async () => {
    setBusy(true);
    setError(null);
    const settle = (r: SaveResult<unknown>) => {
      setBusy(false);
      if (r.ok) {
        setDone(true);
        refresh();
      } else setError(r.error);
    };
    settle(
      await save(() => servicesApi.duplicateDay(sid, { from_date: date, to_date: to }), settle),
    );
  };
  return (
    <Dialog
      wide
      title="Duplica giorno"
      onClose={onClose}
      footer={
        done ? (
          <Button variant="primary" onClick={onClose}>
            Chiudi
          </Button>
        ) : (
          <>
            <Button onClick={onClose} disabled={busy}>
              Annulla
            </Button>
            <Button variant="primary" busy={busy} disabled={!to} onClick={() => void submit()}>
              Duplica il giorno
            </Button>
          </>
        )
      }
    >
      {done ? (
        <Banner tone="ok" role="status">
          Giorno copiato al {formatDateShort(to)}.
        </Banner>
      ) : (
        <div className="stack">
          <p>Copia tutti i servizi del {formatDateShort(date)} (non i confermati).</p>
          <FormError error={error} known={["to_date"]} />
          <TextField
            label="Copia al giorno"
            type="date"
            value={to}
            onChange={(e) => setTo(e.target.value)}
            error={fieldError(error, "to_date")}
          />
        </div>
      )}
    </Dialog>
  );
}

/** Dopo aver applicato il ciclo: apre i menu del periodo da stampare (massimo 31 giorni). */
function PrintPeriodLink({ sid, from, to }: { sid: number; from: string; to: string }) {
  const days = diffDays(from, to) + 1;
  const end = days > 31 ? addDays(from, 30) : to;
  return (
    <div className="stack">
      <Link className="btn btn-primary" to={`/s/${sid}/pianifica/menu?dal=${from}&al=${end}`}>
        Stampa i menu del periodo
      </Link>
      {days > 31 && (
        <p className="field-hint">
          Il periodo è più lungo di 31 giorni: si stampano i primi 31 (fino al{" "}
          {formatDateShort(end)}).
        </p>
      )}
    </div>
  );
}

export function ApplyCycleDialog({
  sid,
  cycles,
  date,
  cycleId: presetCycle,
  defaultOverwrite = "skip",
  onClose,
}: {
  sid: number;
  cycles: MenuCycle[];
  date: string;
  cycleId?: number;
  defaultOverwrite?: "skip" | "replace_unmodified";
  onClose: () => void;
}) {
  const { save } = useSave();
  const refresh = useRefreshPlan(sid);
  const active = cycles.filter((c) => c.active || c.id === presetCycle);
  const [cycleId, setCycleId] = useState<number | "">(presetCycle ?? active[0]?.id ?? "");
  const [from, setFrom] = useState(date);
  const [to, setTo] = useState(addDays(date, 6));
  const [types, setTypes] = useState<ServiceType[]>([...SERVICE_TYPES]);
  const [overwrite, setOverwrite] = useState<"skip" | "replace_unmodified">(defaultOverwrite);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [result, setResult] = useState<{
    created: number;
    replaced: number;
    skipped: { date: string; service_type: string; reason: string }[];
  } | null>(null);
  const submit = async () => {
    if (cycleId === "") return;
    setBusy(true);
    setError(null);
    const settle = (r: SaveResult<NonNullable<typeof result>>) => {
      setBusy(false);
      if (r.ok) {
        setResult(r.data);
        refresh();
      } else setError(r.error);
    };
    settle(
      await save(
        () =>
          cyclesApi.apply(sid, cycleId, {
            date_from: from,
            date_to: to,
            service_types: types,
            overwrite,
          }),
        settle,
      ),
    );
  };
  return (
    <Dialog
      wide
      title="Applica il ciclo a un periodo"
      onClose={onClose}
      footer={
        result ? (
          <Button variant="primary" onClick={onClose}>
            Chiudi
          </Button>
        ) : (
          <>
            <Button onClick={onClose} disabled={busy}>
              Annulla
            </Button>
            <Button
              variant="primary"
              busy={busy}
              disabled={cycleId === "" || types.length === 0 || !from || !to}
              onClick={() => void submit()}
            >
              Applica
            </Button>
          </>
        )
      }
    >
      {result ? (
        <div className="stack">
          <Banner tone="ok" role="status">
            Creati {result.created} servizi, sostituiti {result.replaced}, saltati{" "}
            {result.skipped.length}.
          </Banner>
          <PrintPeriodLink sid={sid} from={from} to={to} />
          {result.skipped.length > 0 && (
            <ul>
              {result.skipped.map((s, i) => (
                <li key={i}>
                  {formatDateShort(s.date)} · {s.service_type}: {s.reason}
                </li>
              ))}
            </ul>
          )}
        </div>
      ) : active.length === 0 ? (
        <Banner tone="warn">
          Non c'è nessun ciclo di menu attivo. Creane uno dalla configurazione guidata.
        </Banner>
      ) : (
        <div className="stack">
          <FormError error={error} known={["date_from", "date_to", "service_types", "overwrite"]} />
          <SelectField
            label="Ciclo"
            value={cycleId}
            onChange={(e) => setCycleId(Number(e.target.value))}
          >
            {active.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name} ({plural(c.length_days, "giorno", "giorni")})
              </option>
            ))}
          </SelectField>
          <div className="grid-2">
            <TextField
              label="Dal giorno"
              type="date"
              value={from}
              onChange={(e) => setFrom(e.target.value)}
              error={fieldError(error, "date_from")}
            />
            <TextField
              label="Al giorno"
              type="date"
              value={to}
              onChange={(e) => setTo(e.target.value)}
              error={fieldError(error, "date_to")}
            />
          </div>
          <fieldset className="fieldset">
            <legend>Servizi</legend>
            {SERVICE_TYPES.map((t) => (
              <CheckField
                key={t}
                label={SERVICE_LABEL[t]}
                checked={types.includes(t)}
                onChange={(v) => setTypes(v ? [...types, t] : types.filter((x) => x !== t))}
              />
            ))}
          </fieldset>
          <fieldset className="fieldset">
            <legend>Se esistono già dei servizi</legend>
            <label className="radio-card">
              <input
                type="radio"
                name="ow"
                checked={overwrite === "skip"}
                onChange={() => setOverwrite("skip")}
              />
              <span>
                <strong>Non toccarli</strong>
                <span className="field-hint block">Si creano solo i servizi mancanti.</span>
              </span>
            </label>
            <label className="radio-card">
              <input
                type="radio"
                name="ow"
                checked={overwrite === "replace_unmodified"}
                onChange={() => setOverwrite("replace_unmodified")}
              />
              <span>
                <strong>Rigenera quelli non modificati a mano</strong>
                <span className="field-hint block">
                  Le eccezioni e i servizi con ordini confermati restano intatti.
                </span>
              </span>
            </label>
          </fieldset>
          <p className="field-hint">
            Modificare il ciclo in seguito non cambia i servizi già creati: per aggiornarli serve
            applicarlo di nuovo con «Rigenera quelli non modificati a mano».
          </p>
        </div>
      )}
    </Dialog>
  );
}

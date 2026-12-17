import { useMemo, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { cycles as api } from "../../api/resources";
import type { CycleKind, MenuCycle } from "../../api/types";
import { Dialog } from "../../components/Dialog";
import {
  Button,
  CheckField,
  DecimalField,
  FormError,
  TextAreaField,
  TextField,
  fieldError,
} from "../../components/ui";
import { keys } from "../../hooks/queries";
import { useDirtyFlag, useSave, type SaveResult } from "../../hooks/save";
import { todayISO } from "../../lib/dates";
import { KINDS } from "./kinds";

/** Crea o modifica un ciclo di menu (usa row_version in modifica). */
export function CycleDialog({
  sid,
  cycle,
  onClose,
  onSaved,
}: {
  sid: number;
  cycle?: MenuCycle;
  onClose: () => void;
  onSaved: (c: MenuCycle) => void;
}) {
  const qc = useQueryClient();
  const { save } = useSave();
  const init = useMemo(
    () => ({
      name: cycle?.name ?? "",
      kind: (cycle?.kind ?? "settimanale") as CycleKind,
      len: String(cycle?.length_days ?? 10),
      start: cycle?.start_date ?? todayISO(),
      notes: cycle?.notes ?? "",
      active: cycle?.active ?? true,
    }),
    [cycle],
  );
  const [f, setF] = useState(init);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  useDirtyFlag(`cycle-form-${cycle?.id ?? "new"}`, JSON.stringify(f) !== JSON.stringify(init));
  const set = <K extends keyof typeof f>(k: K, v: (typeof f)[K]) => setF((x) => ({ ...x, [k]: v }));
  const def = KINDS.find((k) => k.kind === f.kind)!;
  const length = f.kind === "personalizzato" ? Number(f.len) : def.days;
  const shortening = !!cycle && length < cycle.length_days;

  const submit = async () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    const body: Partial<MenuCycle> = {
      name: f.name.trim(),
      kind: f.kind,
      length_days: length,
      start_date: f.start,
      notes: f.notes,
      active: f.active,
    };
    const settle = (r: SaveResult<MenuCycle>) => {
      setBusy(false);
      if (r.ok) {
        void qc.invalidateQueries({ queryKey: keys.cycles(sid) });
        onSaved(r.data);
      } else setError(r.error);
    };
    settle(
      await save(
        () =>
          cycle
            ? api.update(sid, cycle.id, { ...body, row_version: cycle.row_version })
            : api.create(sid, body),
        settle,
      ),
    );
  };

  return (
    <Dialog
      title={cycle ? "Modifica il ciclo" : "Nuovo ciclo di menu"}
      wide
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose} disabled={busy}>
            Annulla
          </Button>
          <Button
            variant="primary"
            busy={busy}
            disabled={!f.name.trim() || !f.start || !(length >= 1 && length <= 90)}
            onClick={() => void submit()}
          >
            {cycle ? "Salva ciclo" : "Crea ciclo"}
          </Button>
        </>
      }
    >
      <form
        className="stack"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <FormError error={error} known={["name", "kind", "length_days", "start_date", "notes"]} />
        <TextField
          label="Nome del ciclo"
          required
          value={f.name}
          onChange={(e) => set("name", e.target.value)}
          error={fieldError(error, "name")}
        />
        <fieldset className="fieldset">
          <legend>Tipo</legend>
          <div className="stack">
            {KINDS.map((k) => (
              <label key={k.kind} className={`radio-card ${f.kind === k.kind ? "on" : ""}`}>
                <input
                  type="radio"
                  name="cycle-kind"
                  checked={f.kind === k.kind}
                  onChange={() => set("kind", k.kind)}
                />
                <span>
                  <strong>{k.label}</strong>
                  <span className="field-hint block">{k.help}</span>
                </span>
              </label>
            ))}
          </div>
          {fieldError(error, "kind") && <p className="field-error">{fieldError(error, "kind")}</p>}
        </fieldset>
        {f.kind === "personalizzato" && (
          <DecimalField
            integer
            label="Quanti giorni dura il ciclo (1–90)"
            value={f.len}
            onChange={(v) => set("len", v)}
            error={fieldError(error, "length_days")}
          />
        )}
        {shortening && (
          <p className="field-hint">
            Accorciando il ciclo devi prima togliere i piatti dei giorni oltre l'ultimo.
          </p>
        )}
        {fieldError(error, "length_days") && f.kind !== "personalizzato" && (
          <p className="field-error">{fieldError(error, "length_days")}</p>
        )}
        <TextField
          label="Data di partenza (giorno 1 del ciclo)"
          type="date"
          required
          value={f.start}
          onChange={(e) => set("start", e.target.value)}
          error={fieldError(error, "start_date")}
          hint="Da questa data si conta il giorno del ciclo. Cambiarla sposta la rotazione sulle date future."
        />
        <TextAreaField
          label="Note"
          value={f.notes}
          onChange={(e) => set("notes", e.target.value)}
          error={fieldError(error, "notes")}
        />
        <CheckField
          label="Ciclo attivo"
          hint="Solo i cicli attivi si possono applicare alle date."
          checked={f.active}
          onChange={(v) => set("active", v)}
        />
      </form>
    </Dialog>
  );
}

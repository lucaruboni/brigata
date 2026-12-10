import { useMemo, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { suppliers } from "../../api/resources";
import type { Supplier } from "../../api/types";
import {
  Button,
  CheckField,
  DecimalField,
  TextAreaField,
  TextField,
  fieldError,
  FormError,
} from "../../components/ui";
import { keys, useSupplierCategories } from "../../hooks/queries";
import { useDirtyFlag, useSave } from "../../hooks/save";
import { decimalToInput, parseDecimal } from "../../lib/decimal";
import { WEEKDAYS_LONG, WEEKDAYS_SHORT } from "../../lib/dates";

interface FormState {
  name: string;
  categories: number[];
  contact_name: string;
  phone: string;
  email: string;
  delivery_weekdays: number[];
  order_lead_days: string;
  order_cutoff_time: string;
  min_order_amount: string;
  min_order_notes: string;
  notes: string;
  active: boolean;
}

const fromSupplier = (s?: Supplier): FormState => ({
  name: s?.name ?? "",
  categories: s?.categories ?? [],
  contact_name: s?.contact_name ?? "",
  phone: s?.phone ?? "",
  email: s?.email ?? "",
  delivery_weekdays: s?.delivery_weekdays ?? [],
  order_lead_days: s ? String(s.order_lead_days) : "1",
  order_cutoff_time: s?.order_cutoff_time?.slice(0, 5) ?? "",
  min_order_amount: decimalToInput(s?.min_order_amount),
  min_order_notes: s?.min_order_notes ?? "",
  notes: s?.notes ?? "",
  active: s?.active ?? true,
});

export function SupplierForm({
  sid,
  supplier,
  onSaved,
  onCancel,
  readOnly,
  submitLabel = "Salva fornitore",
}: {
  sid: number;
  supplier?: Supplier;
  onSaved: (s: Supplier) => void;
  onCancel?: () => void;
  readOnly?: boolean;
  submitLabel?: string;
}) {
  const qc = useQueryClient();
  const { save } = useSave();
  const initial = useMemo(() => fromSupplier(supplier), [supplier]);
  const [f, setF] = useState<FormState>(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const cats = useSupplierCategories(sid);
  const dirty = JSON.stringify(f) !== JSON.stringify(initial);
  useDirtyFlag(`supplier-${supplier?.id ?? "new"}`, dirty);
  const set = <K extends keyof FormState>(k: K, v: FormState[K]) => setF((p) => ({ ...p, [k]: v }));
  const toggle = (k: "categories" | "delivery_weekdays", n: number) =>
    set(k, f[k].includes(n) ? f[k].filter((x) => x !== n) : [...f[k], n].sort((a, b) => a - b));

  const submit = async () => {
    if (busy || readOnly) return;
    setBusy(true);
    setError(null);
    const body: Partial<Supplier> = {
      name: f.name.trim(),
      categories: f.categories,
      contact_name: f.contact_name.trim(),
      phone: f.phone.trim(),
      email: f.email.trim(),
      delivery_weekdays: f.delivery_weekdays,
      order_lead_days: Number(f.order_lead_days) || 0,
      order_cutoff_time: f.order_cutoff_time || null,
      min_order_amount: parseDecimal(f.min_order_amount),
      min_order_notes: f.min_order_notes,
      notes: f.notes,
      active: f.active,
    };
    const r = await save(() =>
      supplier
        ? suppliers.update(sid, supplier.id, { ...body, row_version: supplier.row_version })
        : suppliers.create(sid, body),
    );
    setBusy(false);
    if (r.ok) {
      void qc.invalidateQueries({ queryKey: keys.suppliers(sid) });
      onSaved(r.data);
    } else setError(r.error);
  };

  const known = [
    "name",
    "categories",
    "contact_name",
    "phone",
    "email",
    "delivery_weekdays",
    "order_lead_days",
    "order_cutoff_time",
    "min_order_amount",
    "min_order_notes",
    "notes",
  ];
  return (
    <form
      className="stack"
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      <FormError error={error} known={known} />
      <TextField
        label="Nome del fornitore"
        required
        value={f.name}
        disabled={readOnly}
        onChange={(e) => set("name", e.target.value)}
        error={fieldError(error, "name")}
      />
      <fieldset className="fieldset">
        <legend>Categorie (puoi sceglierne più di una)</legend>
        {cats.isLoading ? <span className="muted">Caricamento…</span> : null}
        <div className="chips">
          {(cats.data ?? []).map((c) => (
            <label key={c.id} className={`chip ${f.categories.includes(c.id) ? "chip-on" : ""}`}>
              <input
                type="checkbox"
                checked={f.categories.includes(c.id)}
                disabled={readOnly}
                onChange={() => toggle("categories", c.id)}
              />
              {c.name}
            </label>
          ))}
        </div>
        {fieldError(error, "categories") && (
          <p className="field-error">{fieldError(error, "categories")}</p>
        )}
      </fieldset>
      <fieldset className="fieldset">
        <legend>Giorni di consegna</legend>
        <div className="chips">
          {WEEKDAYS_SHORT.map((d, i) => (
            <label
              key={d}
              className={`chip ${f.delivery_weekdays.includes(i) ? "chip-on" : ""}`}
              title={WEEKDAYS_LONG[i]}
            >
              <input
                type="checkbox"
                checked={f.delivery_weekdays.includes(i)}
                disabled={readOnly}
                onChange={() => toggle("delivery_weekdays", i)}
                aria-label={WEEKDAYS_LONG[i]}
              />
              {d}
            </label>
          ))}
        </div>
        <p className="field-hint">
          Senza giorni di consegna il fabbisogno viene proposto in un'unica consegna e con un
          avviso.
        </p>
        {fieldError(error, "delivery_weekdays") && (
          <p className="field-error">{fieldError(error, "delivery_weekdays")}</p>
        )}
      </fieldset>
      <div className="grid-3">
        <DecimalField
          integer
          label="Anticipo d'ordine"
          unit="giorni"
          value={f.order_lead_days}
          disabled={readOnly}
          onChange={(v) => set("order_lead_days", v)}
          error={fieldError(error, "order_lead_days")}
          hint="Quanti giorni prima della consegna si ordina."
        />
        <TextField
          label="Orario limite ordine"
          type="time"
          value={f.order_cutoff_time}
          disabled={readOnly}
          onChange={(e) => set("order_cutoff_time", e.target.value)}
          error={fieldError(error, "order_cutoff_time")}
        />
        <DecimalField
          label="Minimo d'ordine"
          unit="€"
          value={f.min_order_amount}
          disabled={readOnly}
          onChange={(v) => set("min_order_amount", v)}
          error={fieldError(error, "min_order_amount")}
        />
      </div>
      <TextField
        label="Note sul minimo d'ordine"
        value={f.min_order_notes}
        disabled={readOnly}
        onChange={(e) => set("min_order_notes", e.target.value)}
        error={fieldError(error, "min_order_notes")}
      />
      <div className="grid-3">
        <TextField
          label="Referente (facoltativo)"
          value={f.contact_name}
          disabled={readOnly}
          onChange={(e) => set("contact_name", e.target.value)}
          error={fieldError(error, "contact_name")}
        />
        <TextField
          label="Telefono (facoltativo)"
          type="tel"
          inputMode="tel"
          value={f.phone}
          disabled={readOnly}
          onChange={(e) => set("phone", e.target.value)}
          error={fieldError(error, "phone")}
        />
        <TextField
          label="Email (facoltativa)"
          type="email"
          inputMode="email"
          value={f.email}
          disabled={readOnly}
          onChange={(e) => set("email", e.target.value)}
          error={fieldError(error, "email")}
        />
      </div>
      <TextAreaField
        label="Note"
        value={f.notes}
        disabled={readOnly}
        onChange={(e) => set("notes", e.target.value)}
        error={fieldError(error, "notes")}
      />
      {supplier && (
        <CheckField
          label="Fornitore attivo"
          hint="Per smettere di usarlo disattivalo: non si elimina se ha prodotti o ordini."
          checked={f.active}
          disabled={readOnly}
          onChange={(v) => set("active", v)}
        />
      )}
      {!readOnly && (
        <div className="row">
          <Button type="submit" variant="primary" busy={busy} disabled={!f.name.trim()}>
            {submitLabel}
          </Button>
          {onCancel && (
            <Button onClick={onCancel} disabled={busy}>
              Annulla
            </Button>
          )}
        </div>
      )}
    </form>
  );
}

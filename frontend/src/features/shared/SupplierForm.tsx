import { useId, useMemo, useState } from "react";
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
import { SuggestWrap, toChips } from "../../components/Suggestions";
import { keys, useSupplierCategories, useSuppliers } from "../../hooks/queries";
import { useDirtyFlag, useSave } from "../../hooks/save";
import { decimalToInput, parseDecimal } from "../../lib/decimal";
import { WEEKDAYS_LONG, WEEKDAYS_SHORT } from "../../lib/dates";
import {
  cutoffSuggestions,
  leadDaysSuggestions,
  minOrderSuggestions,
  weekdayComboSuggestions,
} from "../../lib/suggest";
import { displayNumber, whatsappNumber } from "../../lib/whatsapp";

interface FormState {
  name: string;
  categories: number[];
  contact_name: string;
  phone: string;
  whatsapp: string;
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
  whatsapp: s?.whatsapp ?? "",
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
  const others = useSuppliers(sid).data;
  const catId = useId();
  const daysId = useId();
  const sg = useMemo(() => {
    const all = others ?? [];
    return {
      days: weekdayComboSuggestions(all, supplier?.id),
      lead: leadDaysSuggestions(all, supplier?.id),
      cutoff: cutoffSuggestions(all, supplier?.id),
      min: minOrderSuggestions(all, supplier?.id),
    };
  }, [others, supplier?.id]);
  const off = !!readOnly;
  const sameNum = (a: string, b: string) =>
    a !== "" && Number(parseDecimal(a)) === Number(parseDecimal(b));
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
      whatsapp: f.whatsapp.trim(),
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
    "whatsapp",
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
      className="fx"
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      <FormError error={error} known={known} />
      <section className="fx-sec" aria-label="Dati">
        <h3 className="fx-title">Dati</h3>
        <div className="fx-group">
          <TextField
            className="fx-wide"
            label="Nome del fornitore"
            required
            value={f.name}
            disabled={readOnly}
            onChange={(e) => set("name", e.target.value)}
            error={fieldError(error, "name")}
          />
          <div className="fx-row" role="group" aria-labelledby={catId}>
            <span id={catId} className="field-label">
              Categorie (puoi sceglierne più di una)
            </span>
            {cats.isLoading ? <span className="muted">Caricamento…</span> : null}
            <div className="chips">
              {(cats.data ?? []).map((c) => (
                <label
                  key={c.id}
                  className={`chip ${f.categories.includes(c.id) ? "chip-on" : ""}`}
                >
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
          </div>
        </div>
      </section>

      <section className="fx-sec" aria-label="Consegne">
        <h3 className="fx-title">Consegne</h3>
        <div className="fx-group">
          <SuggestWrap
            className="fx-row"
            role="group"
            labelledBy={daysId}
            suggest={{
              off,
              chips: toChips(
                sg.days,
                (v) => set("delivery_weekdays", v),
                (v) => v.join(",") === f.delivery_weekdays.join(","),
              ),
            }}
          >
            <span id={daysId} className="field-label">
              Giorni di consegna
            </span>
            <div className="fx-days">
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
              Senza giorni, il fabbisogno va in un'unica consegna e con un avviso.
            </p>
            {fieldError(error, "delivery_weekdays") && (
              <p className="field-error">{fieldError(error, "delivery_weekdays")}</p>
            )}
          </SuggestWrap>
          <DecimalField
            integer
            label="Anticipo d'ordine"
            unit="giorni"
            value={f.order_lead_days}
            disabled={readOnly}
            onChange={(v) => set("order_lead_days", v)}
            error={fieldError(error, "order_lead_days")}
            hint="Giorni prima della consegna in cui si ordina."
            suggest={{
              off,
              chips: toChips(
                sg.lead,
                (v) => set("order_lead_days", v),
                (v) => f.order_lead_days === v,
              ),
            }}
          />
          <TextField
            label="Orario limite ordine"
            type="time"
            value={f.order_cutoff_time}
            disabled={readOnly}
            onChange={(e) => set("order_cutoff_time", e.target.value)}
            error={fieldError(error, "order_cutoff_time")}
            suggest={{
              off,
              chips: toChips(
                sg.cutoff,
                (v) => set("order_cutoff_time", v),
                (v) => f.order_cutoff_time === v,
              ),
            }}
          />
          <DecimalField
            label="Minimo d'ordine"
            unit="€"
            value={f.min_order_amount}
            disabled={readOnly}
            onChange={(v) => set("min_order_amount", v)}
            error={fieldError(error, "min_order_amount")}
            suggest={{
              off,
              chips: toChips(
                sg.min,
                (v) => set("min_order_amount", v),
                (v) => sameNum(f.min_order_amount, v),
              ),
            }}
          />
          <TextField
            className="fx-wide"
            label="Note sul minimo d'ordine"
            value={f.min_order_notes}
            disabled={readOnly}
            onChange={(e) => set("min_order_notes", e.target.value)}
            error={fieldError(error, "min_order_notes")}
          />
        </div>
      </section>

      <section className="fx-sec" aria-label="Contatti">
        <h3 className="fx-title">Contatti</h3>
        <div className="fx-group">
          <TextField
            className="fx-wide"
            label="Referente (facoltativo)"
            value={f.contact_name}
            disabled={readOnly}
            onChange={(e) => set("contact_name", e.target.value)}
            error={fieldError(error, "contact_name")}
          />
          <TextField
            className="fx-wide"
            label="Telefono (facoltativo)"
            type="tel"
            inputMode="tel"
            value={f.phone}
            disabled={readOnly}
            onChange={(e) => set("phone", e.target.value)}
            error={fieldError(error, "phone")}
          />
          <TextField
            className="fx-wide"
            label="WhatsApp per gli ordini (facoltativo)"
            type="tel"
            inputMode="tel"
            value={f.whatsapp}
            disabled={readOnly}
            onChange={(e) => set("whatsapp", e.target.value)}
            error={fieldError(error, "whatsapp")}
            hint={
              f.whatsapp.trim()
                ? whatsappNumber(f.whatsapp)
                  ? `Si aprirà la chat di ${displayNumber(whatsappNumber(f.whatsapp)!)}`
                  : "Non sembra un numero: scrivilo intero, per esempio 333 1234567."
                : "Serve solo se gli ordini vanno a un numero diverso dal telefono."
            }
          />
          <TextField
            className="fx-wide"
            label="Email (facoltativa)"
            type="email"
            inputMode="email"
            value={f.email}
            disabled={readOnly}
            onChange={(e) => set("email", e.target.value)}
            error={fieldError(error, "email")}
          />
        </div>
      </section>

      <section className="fx-sec" aria-label="Altro">
        <h3 className="fx-title">Altro</h3>
        <div className="fx-group">
          <TextAreaField
            className="fx-wide"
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
        </div>
      </section>
      {!readOnly && (
        <div className="fx-bar">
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

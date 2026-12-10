import { useMemo, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { products } from "../../api/resources";
import type { PriceBasis, Product, Unit } from "../../api/types";
import {
  Banner,
  Button,
  DecimalField,
  SelectField,
  TextField,
  TextAreaField,
  fieldError,
  FormError,
} from "../../components/ui";
import { useDirtyFlag, useSave } from "../../hooks/save";
import { decimalToInput, parseDecimal } from "../../lib/decimal";
import { PRICE_BASIS_LABEL, UNITS } from "../../lib/labels";
import { IngredientPicker, type PickedIngredient } from "./IngredientPicker";

interface FormState {
  ingredient: PickedIngredient | null;
  name: string;
  code: string;
  purchase_unit_label: string;
  pack_size: string;
  pack_unit: Unit;
  usable_pack_size: string;
  order_multiple: string;
  price: string;
  price_basis: PriceBasis;
  yield_percent: string;
  notes: string;
}

const fromProduct = (p?: Product, ing?: PickedIngredient | null): FormState => ({
  ingredient: p?.ingredient ? { id: p.ingredient, name: p.ingredient_name ?? "" } : (ing ?? null),
  name: p?.name ?? "",
  code: p?.code ?? "",
  purchase_unit_label: p?.purchase_unit_label ?? "confezione",
  pack_size: decimalToInput(p?.pack_size),
  pack_unit: p?.pack_unit ?? "kg",
  usable_pack_size: decimalToInput(p?.usable_pack_size),
  order_multiple: p ? decimalToInput(p.order_multiple) : "1",
  price: decimalToInput(p?.price),
  price_basis: p?.price_basis ?? "unita",
  yield_percent: decimalToInput(p?.yield_percent),
  notes: p?.notes ?? "",
});

/**
 * Prodotto acquistabile: l'articolo reale del fornitore (confezione, unità, prezzo).
 * Si collega a un ingrediente generico (la materia prima nelle ricette).
 */
export function ProductForm({
  sid,
  supplierId,
  product,
  defaultIngredient,
  onSaved,
  onCancel,
  readOnly,
}: {
  sid: number;
  supplierId: number;
  product?: Product;
  defaultIngredient?: PickedIngredient | null;
  onSaved: (p: Product) => void;
  onCancel?: () => void;
  readOnly?: boolean;
}) {
  const qc = useQueryClient();
  const { save } = useSave();
  const initial = useMemo(
    () => fromProduct(product, defaultIngredient),
    [product, defaultIngredient],
  );
  const [f, setF] = useState<FormState>(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const dirty = JSON.stringify(f) !== JSON.stringify(initial);
  useDirtyFlag(`product-${product?.id ?? "new"}`, dirty);
  const set = <K extends keyof FormState>(k: K, v: FormState[K]) => setF((p) => ({ ...p, [k]: v }));
  const packOk = parseDecimal(f.pack_size) !== null && Number(parseDecimal(f.pack_size)) > 0;

  const submit = async () => {
    if (busy || readOnly) return;
    setBusy(true);
    setError(null);
    const body: Partial<Product> = {
      ingredient: f.ingredient?.id ?? null,
      supplier: supplierId,
      name: f.name.trim(),
      code: f.code.trim(),
      purchase_unit_label: f.purchase_unit_label.trim() || "confezione",
      pack_size: parseDecimal(f.pack_size) ?? "",
      pack_unit: f.pack_unit,
      usable_pack_size: parseDecimal(f.usable_pack_size),
      order_multiple: parseDecimal(f.order_multiple) ?? "1",
      price: parseDecimal(f.price),
      price_basis: f.price_basis,
      yield_percent: parseDecimal(f.yield_percent),
      notes: f.notes,
    };
    const r = await save(() =>
      product
        ? products.update(sid, product.id, { ...body, row_version: product.row_version })
        : products.create(sid, body),
    );
    setBusy(false);
    if (r.ok) {
      void qc.invalidateQueries({ queryKey: ["s", sid, "products"] });
      void qc.invalidateQueries({ queryKey: ["s", sid, "ingredients"] });
      void qc.invalidateQueries({ queryKey: ["s", sid, "plan"] });
      onSaved(r.data);
    } else setError(r.error);
  };
  const known = [
    "ingredient",
    "name",
    "code",
    "purchase_unit_label",
    "pack_size",
    "pack_unit",
    "usable_pack_size",
    "order_multiple",
    "price",
    "price_basis",
    "yield_percent",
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
      <Banner tone="info">
        <strong>Ingrediente</strong> = la materia prima nelle ricette (es. «Panna»).{" "}
        <strong>Prodotto</strong> = l'articolo che compri da questo fornitore (es. «Panna UHT brick
        1 l», confezione da 1 l).
      </Banner>
      <IngredientPicker
        sid={sid}
        value={f.ingredient}
        onChange={(v) => set("ingredient", v)}
        label="Ingrediente collegato"
        error={fieldError(error, "ingredient")}
        canCreate={!readOnly}
      />
      <TextField
        label="Nome commerciale del prodotto"
        required
        value={f.name}
        disabled={readOnly}
        onChange={(e) => set("name", e.target.value)}
        error={fieldError(error, "name")}
        placeholder="Es. Panna UHT 1 l"
      />
      <div className="grid-3">
        <TextField
          label="Unità d'acquisto"
          value={f.purchase_unit_label}
          disabled={readOnly}
          onChange={(e) => set("purchase_unit_label", e.target.value)}
          error={fieldError(error, "purchase_unit_label")}
          hint="Es. cartone, sacco, vaschetta."
        />
        <DecimalField
          label="Contenuto confezione"
          required
          value={f.pack_size}
          disabled={readOnly}
          onChange={(v) => set("pack_size", v)}
          error={fieldError(error, "pack_size")}
        />
        <SelectField
          label="Unità del contenuto"
          value={f.pack_unit}
          disabled={readOnly}
          onChange={(e) => set("pack_unit", e.target.value as Unit)}
          error={fieldError(error, "pack_unit")}
        >
          {UNITS.map((u) => (
            <option key={u} value={u}>
              {u}
            </option>
          ))}
        </SelectField>
      </div>
      <div className="grid-3">
        <DecimalField
          label="Multiplo d'ordine"
          value={f.order_multiple}
          disabled={readOnly}
          onChange={(v) => set("order_multiple", v)}
          error={fieldError(error, "order_multiple")}
          hint="Minimo ordinabile in confezioni (es. 1 o 0,5)."
        />
        <DecimalField
          label="Contenuto utilizzabile (facoltativo)"
          value={f.usable_pack_size}
          disabled={readOnly}
          onChange={(v) => set("usable_pack_size", v)}
          unit={f.pack_unit}
          error={fieldError(error, "usable_pack_size")}
          hint="Per salamoia/sott'olio: peso sgocciolato."
        />
        <DecimalField
          label="Resa del prodotto (facoltativa)"
          unit="%"
          value={f.yield_percent}
          disabled={readOnly}
          onChange={(v) => set("yield_percent", v)}
          error={fieldError(error, "yield_percent")}
          hint="Se vuota si usa quella dell'ingrediente."
        />
      </div>
      <div className="grid-3">
        <DecimalField
          label="Prezzo (facoltativo)"
          unit="€"
          value={f.price}
          disabled={readOnly}
          onChange={(v) => set("price", v)}
          error={fieldError(error, "price")}
          hint="Senza prezzo il costo risulta «non disponibile», mai 0."
        />
        <SelectField
          label="Il prezzo è"
          value={f.price_basis}
          disabled={readOnly}
          onChange={(e) => set("price_basis", e.target.value as PriceBasis)}
          error={fieldError(error, "price_basis")}
        >
          {Object.entries(PRICE_BASIS_LABEL).map(([k, v]) => (
            <option key={k} value={k}>
              {v}
            </option>
          ))}
        </SelectField>
        <TextField
          label="Codice fornitore (facoltativo)"
          value={f.code}
          disabled={readOnly}
          onChange={(e) => set("code", e.target.value)}
          error={fieldError(error, "code")}
        />
      </div>
      <TextAreaField
        label="Note"
        value={f.notes}
        disabled={readOnly}
        onChange={(e) => set("notes", e.target.value)}
        error={fieldError(error, "notes")}
      />
      {!readOnly && (
        <div className="row">
          <Button type="submit" variant="primary" busy={busy} disabled={!f.name.trim() || !packOk}>
            Salva prodotto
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

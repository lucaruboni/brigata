import { useMemo, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { products } from "../../api/resources";
import type { PriceBasis, Product, Unit } from "../../api/types";
import {
  Button,
  DecimalField,
  SelectField,
  TextField,
  TextAreaField,
  fieldError,
  FormError,
} from "../../components/ui";
import { toChips } from "../../components/Suggestions";
import { useIngredients, useProducts } from "../../hooks/queries";
import { useDirtyFlag, useSave } from "../../hooks/save";
import { decimalToInput, parseDecimal } from "../../lib/decimal";
import { PRICE_BASIS_LABEL, UNITS } from "../../lib/labels";
import {
  codeHint,
  commonPackUnit,
  nameSuggestions,
  normKey,
  orderMultipleSuggestions,
  packSuggestions,
  priceSuggestions,
  purchaseUnitSuggestions,
  yieldSuggestions,
} from "../../lib/suggest";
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

const sameNum = (a: string, b: string) => {
  const x = parseDecimal(a);
  const y = parseDecimal(b);
  return x !== null && y !== null && Number(x) === Number(y);
};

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

  // Indizi: solo dati già in cache (stesse query dell'elenco prodotti e degli ingredienti).
  const allProducts = useProducts(sid).data;
  const allIngredients = useIngredients(sid).data;
  const unitTouched = useRef(false);
  const ingId = f.ingredient?.id ?? null;
  const sg = useMemo(() => {
    const prods = allProducts ?? [];
    const ex = product?.id;
    const ing = allIngredients?.find((i) => i.id === ingId) ?? null;
    return {
      name: nameSuggestions(prods, {
        ingredientId: ingId,
        ingredientName: f.ingredient?.name ?? "",
        packSize: parseDecimal(f.pack_size) ?? "",
        packUnit: f.pack_unit,
        excludeProductId: ex,
      }),
      unit: purchaseUnitSuggestions(prods, supplierId, ex),
      pack: packSuggestions(prods, { ingredientId: ingId, supplierId, excludeProductId: ex }),
      multiple: orderMultipleSuggestions(prods, supplierId, ex),
      yield: yieldSuggestions(ing, prods, ex),
      price: priceSuggestions(prods, { ingredientId: ingId, excludeProductId: ex }),
      code: codeHint(prods, supplierId, ex),
    };
  }, [
    allProducts,
    allIngredients,
    product?.id,
    supplierId,
    ingId,
    f.ingredient?.name,
    f.pack_size,
    f.pack_unit,
  ]);
  const off = !!readOnly;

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
      className="fx"
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      <FormError error={error} known={known} />
      <section className="fx-sec" aria-label="Prodotto">
        <h3 className="fx-title">Prodotto</h3>
        <div className="fx-group">
          <IngredientPicker
            sid={sid}
            value={f.ingredient}
            onChange={(v) => {
              set("ingredient", v);
              if (v && !product && !unitTouched.current) {
                const u = commonPackUnit(allProducts ?? [], v.id);
                if (u) set("pack_unit", u);
              }
            }}
            label="Ingrediente collegato"
            error={fieldError(error, "ingredient")}
            canCreate={!readOnly}
          />
          <TextField
            className="fx-wide"
            label="Nome commerciale del prodotto"
            required
            value={f.name}
            disabled={readOnly}
            onChange={(e) => set("name", e.target.value)}
            error={fieldError(error, "name")}
            placeholder="Es. Panna UHT 1 l"
            suggest={{
              off,
              chips: toChips(
                sg.name,
                (v) => set("name", v),
                (v) => normKey(v) === normKey(f.name),
              ),
            }}
          />
          <TextField
            className="fx-wide"
            label="Codice fornitore (facoltativo)"
            value={f.code}
            disabled={readOnly}
            onChange={(e) => set("code", e.target.value)}
            error={fieldError(error, "code")}
            suggest={{ off: off || !sg.code, chips: [], note: sg.code ?? undefined }}
          />
        </div>
        <p className="fx-note">
          <strong>Ingrediente</strong> = la materia prima nelle ricette (es. «Panna»).{" "}
          <strong>Prodotto</strong> = l'articolo che compri da questo fornitore (es. «Panna UHT 1
          l»).
        </p>
      </section>

      <section className="fx-sec" aria-label="Confezione">
        <h3 className="fx-title">Confezione</h3>
        <div className="fx-group">
          <TextField
            label="Unità d'acquisto"
            value={f.purchase_unit_label}
            disabled={readOnly}
            onChange={(e) => set("purchase_unit_label", e.target.value)}
            error={fieldError(error, "purchase_unit_label")}
            suggest={{
              off,
              chips: toChips(
                sg.unit,
                (v) => set("purchase_unit_label", v),
                (v) => normKey(v) === normKey(f.purchase_unit_label),
              ),
            }}
          />
          <DecimalField
            label="Contenuto confezione"
            required
            value={f.pack_size}
            disabled={readOnly}
            onChange={(v) => set("pack_size", v)}
            error={fieldError(error, "pack_size")}
            suggest={{
              off,
              chips: toChips(
                sg.pack,
                (v) => setF((p) => ({ ...p, pack_size: v.size, pack_unit: v.unit })),
                (v) => sameNum(f.pack_size, v.size) && f.pack_unit === v.unit,
              ),
            }}
          />
          <SelectField
            label="Unità del contenuto"
            value={f.pack_unit}
            disabled={readOnly}
            onChange={(e) => {
              unitTouched.current = true;
              set("pack_unit", e.target.value as Unit);
            }}
            error={fieldError(error, "pack_unit")}
          >
            {UNITS.map((u) => (
              <option key={u} value={u}>
                {u}
              </option>
            ))}
          </SelectField>
          <DecimalField
            label="Multiplo d'ordine"
            value={f.order_multiple}
            disabled={readOnly}
            onChange={(v) => set("order_multiple", v)}
            error={fieldError(error, "order_multiple")}
            hint="In confezioni, es. 1 o 0,5."
            suggest={{
              off,
              chips: toChips(
                sg.multiple,
                (v) => set("order_multiple", v),
                (v) => sameNum(f.order_multiple, v),
              ),
            }}
          />
          <DecimalField
            label="Contenuto utilizzabile (facoltativo)"
            value={f.usable_pack_size}
            disabled={readOnly}
            onChange={(v) => set("usable_pack_size", v)}
            unit={f.pack_unit}
            error={fieldError(error, "usable_pack_size")}
            hint="Per salamoia o sott'olio: peso sgocciolato."
          />
          <DecimalField
            label="Resa del prodotto (facoltativa)"
            unit="%"
            value={f.yield_percent}
            disabled={readOnly}
            onChange={(v) => set("yield_percent", v)}
            error={fieldError(error, "yield_percent")}
            hint="Se vuota, quella dell'ingrediente."
            suggest={{
              off,
              chips: toChips(
                sg.yield,
                (v) => set("yield_percent", v),
                (v) => sameNum(f.yield_percent, v),
              ),
            }}
          />
        </div>
      </section>

      <section className="fx-sec" aria-label="Prezzo">
        <h3 className="fx-title">Prezzo</h3>
        <div className="fx-group">
          <DecimalField
            label="Prezzo (facoltativo)"
            unit="€"
            value={f.price}
            disabled={readOnly}
            onChange={(v) => set("price", v)}
            error={fieldError(error, "price")}
            hint="Se vuoto il costo risulta «non disponibile», mai 0."
            suggest={{
              off,
              chips: toChips(
                sg.price,
                (v) => setF((p) => ({ ...p, price: v.price, price_basis: v.basis })),
                (v) => sameNum(f.price, v.price) && f.price_basis === v.basis,
              ),
            }}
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
        </div>
      </section>
      {!readOnly && (
        <div className="fx-bar">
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

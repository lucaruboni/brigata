import { useMemo, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { recipes } from "../../api/resources";
import type { Course, Recipe, RecipeVersion, Unit } from "../../api/types";
import {
  Banner,
  Button,
  CheckField,
  DecimalField,
  SelectField,
  TextAreaField,
  TextField,
  fieldError,
  FormError,
} from "../../components/ui";
import { toChips } from "../../components/Suggestions";
import { useRecipes } from "../../hooks/queries";
import { useDirtyFlag, useSave } from "../../hooks/save";
import { decimalToInput, parseDecimal } from "../../lib/decimal";
import { COURSES, COURSE_SINGULAR, UNITS } from "../../lib/labels";
import { recipeLineSuggestions } from "../../lib/suggest";
import { IngredientPicker, type PickedIngredient } from "./IngredientPicker";

interface LineState {
  key: number;
  ingredient: PickedIngredient | null;
  quantity: string;
  unit: Unit;
  basis: "netto" | "lordo";
  note: string;
}
interface FormState {
  name: string;
  category: Course;
  reference_portions: string;
  approx: boolean;
  prep_notes: string;
  lines: LineState[];
}

let keySeq = 1;
const emptyLine = (): LineState => ({
  key: keySeq++,
  ingredient: null,
  quantity: "",
  unit: "g",
  basis: "netto",
  note: "",
});

function fromRecipe(
  r?: Recipe,
  v?: RecipeVersion,
  init?: { name?: string; category?: Course },
): FormState {
  const ver = v ?? r?.current_version;
  return {
    name: r?.name ?? init?.name ?? "",
    category: r?.category ?? init?.category ?? "primo",
    reference_portions: ver ? decimalToInput(ver.reference_portions) : "10",
    approx: ver?.quantities_approximate ?? false,
    prep_notes: ver?.prep_notes ?? "",
    lines: ver?.lines.length
      ? ver.lines.map((l) => ({
          key: keySeq++,
          ingredient: { id: l.ingredient, name: l.ingredient_name ?? "" },
          quantity: decimalToInput(l.quantity),
          unit: l.unit,
          basis: l.basis,
          note: l.note,
        }))
      : [emptyLine()],
  };
}

/** Modulo ricetta: salvare una ricetta esistente crea una NUOVA VERSIONE (le precedenti restano). */
export function RecipeForm({
  sid,
  recipe,
  baseVersion,
  onSaved,
  onCancel,
  submitLabel,
  readOnly,
  initialName,
  initialCategory,
}: {
  initialName?: string;
  initialCategory?: Course;
  sid: number;
  recipe?: Recipe;
  baseVersion?: RecipeVersion;
  onSaved: (r: Recipe, info?: { updated_service_dishes: number }) => void;
  onCancel?: () => void;
  submitLabel?: string;
  readOnly?: boolean;
}) {
  const qc = useQueryClient();
  const { save } = useSave();
  const initial = useMemo(
    () => fromRecipe(recipe, baseVersion, { name: initialName, category: initialCategory }),
    [recipe, baseVersion, initialName, initialCategory],
  );
  const [f, setF] = useState<FormState>(initial);
  const allRecipes = useRecipes(sid).data;
  const [applyFuture, setApplyFuture] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const strip = (s: FormState) =>
    JSON.stringify({ ...s, lines: s.lines.map(({ key: _k, ...l }) => l) });
  const dirty = strip(f) !== strip(initial);
  useDirtyFlag(`recipe-${recipe?.id ?? "new"}`, dirty);
  const set = <K extends keyof FormState>(k: K, v: FormState[K]) => setF((p) => ({ ...p, [k]: v }));
  const setLine = (key: number, patch: Partial<LineState>) =>
    set(
      "lines",
      f.lines.map((l) => (l.key === key ? { ...l, ...patch } : l)),
    );

  const portionsOk =
    parseDecimal(f.reference_portions) !== null && Number(parseDecimal(f.reference_portions)) > 0;
  const linesOk = f.lines.every(
    (l) =>
      l.ingredient && parseDecimal(l.quantity) !== null && Number(parseDecimal(l.quantity)) > 0,
  );
  const valid = f.name.trim() && portionsOk && f.lines.length > 0 && linesOk;

  const submit = async () => {
    if (busy || readOnly || !valid) return;
    setBusy(true);
    setError(null);
    const versionInput = {
      reference_portions: parseDecimal(f.reference_portions)!,
      quantities_approximate: f.approx,
      prep_notes: f.prep_notes,
      lines: f.lines.map((l, i) => ({
        ingredient: l.ingredient!.id,
        quantity: parseDecimal(l.quantity)!,
        unit: l.unit,
        basis: l.basis,
        note: l.note,
        sort: i,
      })),
    };
    const r = await save(async () => {
      if (!recipe)
        return {
          recipe: await recipes.create(sid, {
            name: f.name.trim(),
            category: f.category,
            ...versionInput,
          }),
          updated_service_dishes: 0,
        };
      let current = recipe;
      if (f.name.trim() !== recipe.name || f.category !== recipe.category) {
        current = await recipes.update(sid, recipe.id, {
          name: f.name.trim(),
          category: f.category,
        });
      }
      const linesChanged =
        JSON.stringify({
          ...f,
          name: 0,
          category: 0,
          lines: f.lines.map(({ key: _k, ...l }) => l),
        }) !==
        JSON.stringify({
          ...initial,
          name: 0,
          category: 0,
          lines: initial.lines.map(({ key: _k, ...l }) => l),
        });
      if (!linesChanged) return { recipe: current, updated_service_dishes: 0 };
      return recipes.newVersion(sid, recipe.id, { ...versionInput, apply_to_future: applyFuture });
    });
    setBusy(false);
    if (r.ok) {
      void qc.invalidateQueries({ queryKey: ["s", sid, "recipes"] });
      void qc.invalidateQueries({ queryKey: ["s", sid, "services"] });
      void qc.invalidateQueries({ queryKey: ["s", sid, "plan"] });
      onSaved(r.data.recipe, { updated_service_dishes: r.data.updated_service_dishes });
    } else setError(r.error);
  };

  return (
    <form
      className="stack"
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      <FormError
        error={error}
        known={[
          "name",
          "category",
          "reference_portions",
          "quantities_approximate",
          "prep_notes",
          "lines",
        ]}
      />
      {fieldError(error, "lines") && <Banner tone="err">{fieldError(error, "lines")}</Banner>}
      <div className="grid-3">
        <TextField
          label="Nome del piatto"
          required
          value={f.name}
          disabled={readOnly}
          onChange={(e) => set("name", e.target.value)}
          error={fieldError(error, "name")}
        />
        <SelectField
          label="Categoria"
          value={f.category}
          disabled={readOnly}
          onChange={(e) => set("category", e.target.value as Course)}
          error={fieldError(error, "category")}
        >
          {COURSES.map((c) => (
            <option key={c} value={c}>
              {COURSE_SINGULAR[c]}
            </option>
          ))}
        </SelectField>
        <DecimalField
          label="Porzioni di riferimento"
          required
          value={f.reference_portions}
          disabled={readOnly}
          onChange={(v) => set("reference_portions", v)}
          error={fieldError(error, "reference_portions")}
          hint="Per quante porzioni sono scritte le quantità."
        />
      </div>

      <fieldset className="fieldset">
        <legend>Ingredienti (quantità per le porzioni di riferimento)</legend>
        <div className="recipe-lines">
          {f.lines.map((l, i) => (
            <div key={l.key} className="recipe-line card-lite">
              <IngredientPicker
                sid={sid}
                value={l.ingredient}
                onChange={(v) => setLine(l.key, { ingredient: v })}
                label={`Ingrediente riga ${i + 1}`}
                canCreate={!readOnly}
                error={fieldError(error, `lines.${i}.ingredient`)}
              />
              <DecimalField
                label="Quantità"
                required
                value={l.quantity}
                disabled={readOnly}
                onChange={(v) => setLine(l.key, { quantity: v })}
                error={fieldError(error, `lines.${i}.quantity`)}
                suggest={{
                  off: !!readOnly,
                  chips: toChips(
                    recipeLineSuggestions(allRecipes ?? [], l.ingredient?.id ?? null, recipe?.id),
                    (v) => setLine(l.key, { quantity: v.quantity, unit: v.unit }),
                    (v) =>
                      l.unit === v.unit &&
                      Number(parseDecimal(l.quantity)) === Number(parseDecimal(v.quantity)),
                  ),
                }}
              />
              <SelectField
                label="Unità"
                value={l.unit}
                disabled={readOnly}
                onChange={(e) => setLine(l.key, { unit: e.target.value as Unit })}
                error={fieldError(error, `lines.${i}.unit`)}
              >
                {UNITS.map((u) => (
                  <option key={u} value={u}>
                    {u}
                  </option>
                ))}
              </SelectField>
              <SelectField
                label="Netto / lordo"
                value={l.basis}
                disabled={readOnly}
                onChange={(e) => setLine(l.key, { basis: e.target.value as "netto" | "lordo" })}
                error={fieldError(error, `lines.${i}.basis`)}
              >
                <option value="netto">Netto (pulito, pronto)</option>
                <option value="lordo">Lordo (come acquistato)</option>
              </SelectField>
              <TextField
                label="Nota"
                value={l.note}
                disabled={readOnly}
                onChange={(e) => setLine(l.key, { note: e.target.value })}
              />
              {!readOnly && (
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() =>
                    set(
                      "lines",
                      f.lines.filter((x) => x.key !== l.key),
                    )
                  }
                  disabled={f.lines.length === 1}
                  aria-label={`Rimuovi la riga ${i + 1}`}
                >
                  Rimuovi
                </Button>
              )}
            </div>
          ))}
        </div>
        {!readOnly && (
          <Button onClick={() => set("lines", [...f.lines, emptyLine()])}>
            + Aggiungi ingrediente
          </Button>
        )}
        <p className="field-hint">
          Netto = quantità già pulita; il fabbisogno viene maggiorato con la resa. Lordo = già
          riferita al prodotto acquistato (la resa non si applica).
        </p>
      </fieldset>

      <CheckField
        label="Quantità indicative"
        hint="Spunta se le quantità sono approssimate: i fabbisogni mostreranno un avviso."
        checked={f.approx}
        disabled={readOnly}
        onChange={(v) => set("approx", v)}
      />
      <TextAreaField
        label="Note di preparazione (facoltative)"
        value={f.prep_notes}
        disabled={readOnly}
        onChange={(e) => set("prep_notes", e.target.value)}
        error={fieldError(error, "prep_notes")}
      />

      {recipe && !readOnly && (
        <>
          <Banner tone="info">
            Salvando si crea una <strong>nuova versione</strong> (la n.{" "}
            {recipe.current_version.number + 1}). I servizi passati e gli ordini confermati non
            cambiano.
          </Banner>
          <CheckField
            label="Applica ai servizi futuri"
            hint="I piatti già inseriti nei menu da oggi in avanti passano alla nuova versione."
            checked={applyFuture}
            onChange={setApplyFuture}
          />
        </>
      )}
      {!readOnly && (
        <div className="row">
          <Button type="submit" variant="primary" busy={busy} disabled={!valid}>
            {submitLabel ?? (recipe ? "Salva nuova versione" : "Crea ricetta")}
          </Button>
          {onCancel && (
            <Button onClick={onCancel} disabled={busy}>
              Annulla
            </Button>
          )}
        </div>
      )}
      {!valid && !readOnly && (
        <p className="field-hint">
          Per salvare servono: nome, porzioni e, per ogni riga, ingrediente e quantità maggiore di
          zero.
        </p>
      )}
    </form>
  );
}

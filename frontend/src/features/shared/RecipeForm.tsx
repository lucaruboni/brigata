import { lazy, Suspense, useMemo, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Trash2 } from "lucide-react";
import { recipes } from "../../api/resources";
import type { Course, LineUnit, Recipe, RecipeVersion, Unit } from "../../api/types";
import {
  Banner,
  Button,
  CheckField,
  DecimalField,
  IconButton,
  SelectField,
  TextField,
  fieldError,
  FormError,
} from "../../components/ui";
import { SuggestRow, toChips } from "../../components/Suggestions";
import { useRecipes, useSettings } from "../../hooks/queries";
import { useDirtyFlag, useSave } from "../../hooks/save";
import { decimalToInput, formatNumber, parseDecimal } from "../../lib/decimal";
import { COURSES, COURSE_SINGULAR, UNITS } from "../../lib/labels";
import { computedYield } from "../../lib/recipeYield";
import { sanitizeHtml } from "../../lib/sanitizeHtml";
import { recipeLineSuggestions, subRecipeLineSuggestions } from "../../lib/suggest";
import { forbiddenSubRecipes, LineItemPicker, type PickedItem } from "./LineItemPicker";
import { ProcedureView } from "./ProcedureView";

// L'editor del procedimento si scarica solo quando serve (non pesa sul resto dell'app).
const ProcedureEditor = lazy(() =>
  import("./ProcedureEditor").then((m) => ({ default: m.ProcedureEditor })),
);

interface LineState {
  key: number;
  item: PickedItem | null;
  quantity: string;
  unit: LineUnit;
  basis: "netto" | "lordo";
  note: string;
  /** «q.b.», «una presa», «un bicchierino»: indicazione al posto (o a fianco) della quantità. */
  quantity_note: string;
}
interface FormState {
  name: string;
  category: Course;
  is_base: boolean;
  /** Buffet: porzioni per teglia e nome della teglia (opzione «Banchi e teglie»). */
  tray_per: string;
  tray_label: string;
  /** Segni accanto al nome nel menu stampato (scelti dallo chef). */
  menu_marks: string;
  reference_portions: string;
  approx: boolean;
  procedure: string;
  yield_quantity: string;
  yield_unit: Unit;
  lines: LineState[];
}

let keySeq = 1;
const emptyLine = (): LineState => ({
  key: keySeq++,
  item: null,
  quantity: "",
  unit: "g",
  basis: "netto",
  note: "",
  quantity_note: "",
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
    is_base: r?.is_base ?? false,
    tray_per: r?.portions_per_tray ? String(r.portions_per_tray) : "",
    tray_label: r?.tray_label ?? "",
    menu_marks: r?.menu_marks ?? "",
    reference_portions: ver ? decimalToInput(ver.reference_portions) : "10",
    approx: ver?.quantities_approximate ?? false,
    procedure: sanitizeHtml(ver?.procedure),
    yield_quantity: decimalToInput(ver?.yield_quantity),
    yield_unit: ver?.yield_unit ?? "g",
    lines: ver?.lines.length
      ? ver.lines.map((l) => ({
          key: keySeq++,
          item: l.sub_recipe
            ? { kind: "recipe", id: l.sub_recipe, name: l.sub_recipe_name ?? "", isBase: true }
            : l.ingredient
              ? { kind: "ingredient", id: l.ingredient, name: l.ingredient_name ?? "" }
              : null,
          quantity: decimalToInput(l.quantity),
          unit: l.unit,
          basis: l.basis,
          note: l.note,
          quantity_note: l.quantity_note ?? "",
        }))
      : [emptyLine()],
  };
}

/** Parte della ricetta che vive nella versione: se cambia, si salva una nuova versione. */
const versionKey = (s: FormState) =>
  JSON.stringify({
    p: s.reference_portions,
    a: s.approx,
    pr: s.procedure,
    y: s.is_base ? [s.yield_quantity, s.yield_unit] : null,
    l: s.lines.map(({ key: _k, ...l }) => l),
  });

const isQb = (l: LineState) => l.quantity_note.trim() !== "";
const hasQty = (l: LineState) => {
  const q = parseDecimal(l.quantity);
  return q !== null && Number(q) > 0;
};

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
  const showTrays = useSettings(sid).data?.buffet_trays === true;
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
  const forbidden = useMemo(
    () => forbiddenSubRecipes(allRecipes ?? [], recipe?.id),
    [allRecipes, recipe?.id],
  );

  const portionsOk =
    parseDecimal(f.reference_portions) !== null && Number(parseDecimal(f.reference_portions)) > 0;
  const lineOk = (l: LineState) => !!l.item && (hasQty(l) || (l.quantity.trim() === "" && isQb(l)));
  const linesOk = f.lines.every(lineOk);
  const yieldOk =
    !f.is_base || f.yield_quantity.trim() === "" || Number(parseDecimal(f.yield_quantity)) > 0;
  const valid = f.name.trim() && portionsOk && f.lines.length > 0 && linesOk && yieldOk;

  // Resa calcolata dalle righe (g/kg oppure ml/l): indizio per la «resa della dose» delle basi.
  const yieldHint = useMemo(
    () =>
      f.is_base
        ? computedYield(
            f.lines.map((l) => ({
              quantity: l.quantity,
              unit: l.unit,
              subRecipe: l.item?.kind === "recipe" ? l.item.id : null,
            })),
            allRecipes ?? [],
          )
        : null,
    [f.is_base, f.lines, allRecipes],
  );

  const submit = async () => {
    if (busy || readOnly || !valid) return;
    setBusy(true);
    setError(null);
    const yq = f.is_base ? parseDecimal(f.yield_quantity) : null;
    const perTray = /^\d+$/.test(f.tray_per.trim()) ? Number(f.tray_per.trim()) : null;
    const trayInput =
      showTrays || f.tray_per || f.tray_label
        ? { portions_per_tray: perTray || null, tray_label: f.tray_label.trim() }
        : {};
    const versionInput = {
      reference_portions: parseDecimal(f.reference_portions)!,
      quantities_approximate: f.approx,
      procedure: sanitizeHtml(f.procedure),
      yield_quantity: yq,
      yield_unit: yq ? f.yield_unit : null,
      lines: f.lines.map((l, i) => ({
        ingredient: l.item!.kind === "ingredient" ? l.item!.id : null,
        sub_recipe: l.item!.kind === "recipe" ? l.item!.id : null,
        quantity: parseDecimal(l.quantity),
        quantity_note: l.quantity_note.trim(),
        unit: l.unit,
        basis: l.item!.kind === "recipe" ? ("netto" as const) : l.basis,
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
            is_base: f.is_base,
            ...(f.menu_marks.trim() ? { menu_marks: f.menu_marks.trim() } : {}),
            ...trayInput,
            ...versionInput,
          }),
          updated_service_dishes: 0,
        };
      let current = recipe;
      if (
        f.name.trim() !== recipe.name ||
        f.category !== recipe.category ||
        f.is_base !== (recipe.is_base ?? false) ||
        f.tray_per !== initial.tray_per ||
        f.tray_label !== initial.tray_label ||
        f.menu_marks !== initial.menu_marks
      ) {
        current = await recipes.update(sid, recipe.id, {
          name: f.name.trim(),
          category: f.category,
          is_base: f.is_base,
          menu_marks: f.menu_marks.trim(),
          ...trayInput,
        });
      }
      if (versionKey(f) === versionKey(initial))
        return { recipe: current, updated_service_dishes: 0 };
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

  const lineSuggest = (l: LineState) =>
    !l.item
      ? []
      : l.item.kind === "ingredient"
        ? recipeLineSuggestions(allRecipes ?? [], l.item.id, recipe?.id)
        : subRecipeLineSuggestions(allRecipes ?? [], l.item.id, recipe?.id);

  return (
    <form
      className="fx rf"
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
          "is_base",
          "portions_per_tray",
          "tray_label",
          "menu_marks",
          "reference_portions",
          "quantities_approximate",
          "procedure",
          "yield_quantity",
          "yield_unit",
          "lines",
        ]}
      />
      {fieldError(error, "lines") && <Banner tone="err">{fieldError(error, "lines")}</Banner>}

      <section className="fx-sec" aria-label="Dati della ricetta">
        <h3 className="fx-title">Ricetta</h3>
        <div className="fx-group">
          <TextField
            className="fx-wide"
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
          <CheckField
            label="Preparazione di base"
            hint="Si può usare come ingrediente in altre ricette (pasta frolla, crema pasticcera…)."
            checked={f.is_base}
            disabled={readOnly}
            onChange={(v) => set("is_base", v)}
          />
          <TextField
            label="Segni nel menu (es. * V)"
            value={f.menu_marks}
            maxLength={12}
            disabled={readOnly}
            onChange={(e) => set("menu_marks", e.target.value)}
            error={fieldError(error, "menu_marks")}
            hint="Compaiono accanto al nome nel menu stampato. Li scegli tu: l'app non li ricava dagli ingredienti."
          />
          {showTrays && (
            <>
              <DecimalField
                integer
                label="Porzioni per teglia"
                value={f.tray_per}
                disabled={readOnly}
                onChange={(v) => set("tray_per", v)}
                error={fieldError(error, "portions_per_tray")}
                hint="Buffet: quante porzioni stanno in una teglia o vaschetta."
              />
              <TextField
                label="Teglia"
                value={f.tray_label}
                disabled={readOnly}
                onChange={(e) => set("tray_label", e.target.value)}
                error={fieldError(error, "tray_label")}
                hint="Es. GN 1/1, GN 1/2."
              />
            </>
          )}
        </div>
      </section>

      {f.is_base && (
        <section className="fx-sec" aria-label="Resa della preparazione">
          <h3 className="fx-title">Resa della dose</h3>
          <div className="fx-group">
            <DecimalField
              label="Resa della dose"
              value={f.yield_quantity}
              disabled={readOnly}
              onChange={(v) => set("yield_quantity", v)}
              error={fieldError(error, "yield_quantity")}
              unit={f.yield_unit}
            />
            <SelectField
              label="Unità della resa"
              value={f.yield_unit}
              disabled={readOnly}
              onChange={(e) => set("yield_unit", e.target.value as Unit)}
              error={fieldError(error, "yield_unit")}
            >
              {UNITS.map((u) => (
                <option key={u} value={u}>
                  {u}
                </option>
              ))}
            </SelectField>
          </div>
          {!readOnly && yieldHint ? (
            <SuggestRow
              chips={[
                {
                  id: "yield-computed",
                  label: `Calcolata dalle righe: ${formatNumber(yieldHint.quantity.replace(",", "."))} ${yieldHint.unit}`,
                  active:
                    parseDecimal(f.yield_quantity) === parseDecimal(yieldHint.quantity) &&
                    f.yield_unit === yieldHint.unit,
                  onPick: () =>
                    setF((p) => ({
                      ...p,
                      yield_quantity: yieldHint.quantity,
                      yield_unit: yieldHint.unit,
                    })),
                },
              ]}
            />
          ) : null}
          <p className="fx-note">
            Quanto pesa o misura una <strong>dose</strong> pronta (le righe qui sotto così come sono
            scritte). Serve quando la base si usa a peso o volume («400 g di Pasta frolla»); senza
            resa si usa quella calcolata dalle righe, se possibile.
          </p>
        </section>
      )}

      <section className="fx-sec" aria-label="Ingredienti">
        <h3 className="fx-title">Ingredienti · quantità per le porzioni di riferimento</h3>
        <ol className="rl-list">
          {f.lines.map((l, i) => {
            const isRecipe = l.item?.kind === "recipe";
            const qb = isQb(l);
            const units: LineUnit[] = isRecipe ? [...UNITS, "dose"] : UNITS;
            return (
              <li key={l.key} className="rl">
                <div className="rl-top">
                  <span className="rl-n" aria-hidden="true">
                    {i + 1}
                  </span>
                  <div className="rl-pick">
                    <LineItemPicker
                      sid={sid}
                      value={l.item}
                      recipes={allRecipes ?? []}
                      forbidden={forbidden}
                      onChange={(item) =>
                        setLine(l.key, {
                          item,
                          ...(item?.kind === "recipe" && l.unit !== "dose" && !l.quantity.trim()
                            ? { unit: "dose" as const, quantity: "1" }
                            : item?.kind === "ingredient" && l.unit === "dose"
                              ? { unit: "g" as const }
                              : {}),
                        })
                      }
                      label={`Ingrediente riga ${i + 1}`}
                      canCreate={!readOnly}
                      error={
                        fieldError(error, `lines.${i}.ingredient`) ??
                        fieldError(error, `lines.${i}.sub_recipe`)
                      }
                    />
                    {l.item?.kind === "recipe" && (
                      <span className="rl-kind">{l.item.isBase ? "Base" : "Ricetta"}</span>
                    )}
                  </div>
                  {!readOnly && (
                    <IconButton
                      icon={Trash2}
                      label={`Rimuovi la riga ${i + 1}`}
                      disabled={f.lines.length === 1}
                      onClick={() =>
                        set(
                          "lines",
                          f.lines.filter((x) => x.key !== l.key),
                        )
                      }
                    />
                  )}
                </div>
                <div className="rl-qty">
                  <DecimalField
                    label="Quantità"
                    required={!qb}
                    value={l.quantity}
                    disabled={readOnly}
                    onChange={(v) => setLine(l.key, { quantity: v })}
                    error={fieldError(error, `lines.${i}.quantity`)}
                    suggest={{
                      off: !!readOnly,
                      chips: toChips(
                        lineSuggest(l),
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
                    onChange={(e) => setLine(l.key, { unit: e.target.value as LineUnit })}
                    error={fieldError(error, `lines.${i}.unit`)}
                  >
                    {units.map((u) => (
                      <option key={u} value={u}>
                        {u}
                      </option>
                    ))}
                  </SelectField>
                  <button
                    type="button"
                    className="rl-qb"
                    aria-pressed={qb}
                    disabled={readOnly}
                    title="Senza quantità: q.b., una presa, un bicchierino…"
                    onClick={() =>
                      setLine(
                        l.key,
                        qb ? { quantity_note: "" } : { quantity_note: "q.b.", quantity: "" },
                      )
                    }
                  >
                    q.b.
                  </button>
                </div>
                <div className="rl-more">
                  {qb && (
                    <TextField
                      label="Indicazione"
                      value={l.quantity_note}
                      disabled={readOnly}
                      maxLength={60}
                      placeholder="q.b., una presa…"
                      onChange={(e) => setLine(l.key, { quantity_note: e.target.value })}
                      error={fieldError(error, `lines.${i}.quantity_note`)}
                    />
                  )}
                  {!isRecipe && (
                    <SelectField
                      label="Netto / lordo"
                      value={l.basis}
                      disabled={readOnly}
                      onChange={(e) =>
                        setLine(l.key, { basis: e.target.value as "netto" | "lordo" })
                      }
                      error={fieldError(error, `lines.${i}.basis`)}
                    >
                      <option value="netto">Netto (pulito, pronto)</option>
                      <option value="lordo">Lordo (come acquistato)</option>
                    </SelectField>
                  )}
                  <TextField
                    label="Nota"
                    value={l.note}
                    disabled={readOnly}
                    onChange={(e) => setLine(l.key, { note: e.target.value })}
                  />
                </div>
              </li>
            );
          })}
        </ol>
        {!readOnly && (
          <div className="rl-add">
            <Button onClick={() => set("lines", [...f.lines, emptyLine()])}>
              + Aggiungi ingrediente
            </Button>
          </div>
        )}
        <p className="fx-note">
          Cerca un ingrediente o un’altra ricetta: una preparazione di base si indica a dose («1
          dose di Pasta frolla») o a peso. Netto = quantità già pulita; il fabbisogno viene
          maggiorato con la resa. Lordo = già riferita al prodotto acquistato (la resa non si
          applica).
        </p>
      </section>

      <section className="fx-sec" aria-label="Procedimento">
        <h3 className="fx-title">Procedimento</h3>
        {readOnly ? (
          <ProcedureReadOnly html={f.procedure} />
        ) : (
          <Suspense fallback={<div className="pe-loading muted">Caricamento dell’editor…</div>}>
            <ProcedureEditor
              value={f.procedure}
              onChange={(html) => set("procedure", html)}
              error={fieldError(error, "procedure")}
            />
          </Suspense>
        )}
      </section>

      <section className="fx-sec" aria-label="Opzioni">
        <div className="fx-group">
          <CheckField
            label="Quantità indicative"
            hint="Spunta se le quantità sono approssimate: i fabbisogni mostreranno un avviso."
            checked={f.approx}
            disabled={readOnly}
            onChange={(v) => set("approx", v)}
          />
          {recipe && !readOnly && (
            <CheckField
              label="Applica ai servizi futuri"
              hint="I piatti già inseriti nei menu da oggi in avanti passano alla nuova versione."
              checked={applyFuture}
              onChange={setApplyFuture}
            />
          )}
        </div>
        {recipe && !readOnly && (
          <Banner tone="info">
            Salvando si crea una <strong>nuova versione</strong> (la n.{" "}
            {recipe.current_version.number + 1}). I servizi passati e gli ordini confermati non
            cambiano.
          </Banner>
        )}
      </section>

      {!readOnly && (
        <div className="fx-bar">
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
        <p className="fx-note">
          Per salvare servono: nome, porzioni e, per ogni riga, ingrediente (o ricetta) e quantità
          maggiore di zero oppure un’indicazione come «q.b.».
        </p>
      )}
    </form>
  );
}

function ProcedureReadOnly({ html }: { html: string }) {
  return html ? (
    <ProcedureView html={html} />
  ) : (
    <p className="fx-note">Nessun procedimento scritto.</p>
  );
}

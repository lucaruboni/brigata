import { Carrot, ChevronLeft } from "lucide-react";
import { useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ingredients as api } from "../../api/resources";
import type { Ingredient } from "../../api/types";
import {
  SearchField,
  Badge,
  Banner,
  Button,
  CheckField,
  DecimalField,
  EmptyState,
  FormError,
  PageHeader,
  QueryState,
  TextAreaField,
  TextField,
  fieldError,
} from "../../components/ui";
import { ReadOnlyNotice } from "../../components/Layout";
import { toChips } from "../../components/Suggestions";
import { useStructure } from "../../hooks/auth";
import { isPersonal } from "../../components/Layout";
import { keys, useIngredients, useProducts } from "../../hooks/queries";
import { useDirtyFlag, useSave } from "../../hooks/save";
import { useDebounced } from "../../hooks/useDebounced";
import { formatDateShort } from "../../lib/dates";
import { decimalToInput, formatMoney, formatNumber, parseDecimal } from "../../lib/decimal";
import { PRICE_BASIS_LABEL } from "../../lib/labels";
import { ingredientYieldSuggestions } from "../../lib/suggest";

export function IngredientsPage() {
  const { sid, canWrite, structure } = useStructure();
  const personal = isPersonal(structure);
  const [q, setQ] = useState("");
  const dq = useDebounced(q.trim(), 250);
  const list = useIngredients(sid, dq);
  // `?id=`: apre quell'ingrediente (dagli avvisi di «Cosa comprare»)
  const [params] = useSearchParams();
  const [sel, setSel] = useState<number | "new" | null>(() => Number(params.get("id")) || null);
  const current = list.data?.find((i) => i.id === sel);

  return (
    <div className="page">
      <PageHeader
        title="Ingredienti"
        actions={
          <Button variant="primary" disabled={!canWrite} onClick={() => setSel("new")}>
            Nuovo ingrediente
          </Button>
        }
      />
      <ReadOnlyNotice />
      {personal ? (
        <Banner tone="info">
          Nel tuo ricettario gli ingredienti hanno solo nome, resa ed equivalenze. Prodotti e
          fornitori sono dell'albergo: li colleghi lì.
        </Banner>
      ) : (
        <Banner tone="info">
          Il calcolo usa il <strong>prodotto preferito</strong>: le alternative non si sostituiscono
          da sole.
        </Banner>
      )}
      <div className="split" data-detail={sel !== null}>
        <section className="card stack split-master">
          <SearchField
            label="Cerca ingrediente"
            value={q}
            onChange={setQ}
            placeholder="Nome o sinonimo"
          />
          <QueryState query={list}>
            {list.data?.length === 0 && <EmptyState title="Nessun ingrediente trovato" />}
            <ul className="plain-list select-list">
              {list.data?.map((i) => (
                <li key={i.id}>
                  <button
                    type="button"
                    className={`select-item ${sel === i.id ? "active" : ""}`}
                    aria-pressed={sel === i.id}
                    onClick={() => setSel(i.id)}
                  >
                    <strong>{i.name}</strong> {!i.active && <Badge tone="err">non attivo</Badge>}{" "}
                    {!personal && i.has_supplier === false && (
                      <Badge tone="warn">senza fornitore</Badge>
                    )}
                  </button>
                </li>
              ))}
            </ul>
          </QueryState>
        </section>
        <section className="stack split-detail">
          {sel !== null && (
            <button type="button" className="back-link split-back" onClick={() => setSel(null)}>
              <ChevronLeft size={22} strokeWidth={2.4} aria-hidden="true" />
              Ingredienti
            </button>
          )}
          {sel === "new" && (
            <div className="card">
              <h2>Nuovo ingrediente</h2>
              <IngredientForm
                sid={sid}
                onSaved={(i) => setSel(i.id)}
                onCancel={() => setSel(null)}
                readOnly={!canWrite}
              />
            </div>
          )}
          {current && (
            <IngredientDetail
              key={current.id}
              sid={sid}
              ingredient={current}
              canWrite={canWrite}
              personal={personal}
            />
          )}
          {sel === null && (
            <EmptyState title="Nessun ingrediente selezionato" icon={Carrot}>
              <p>
                {personal
                  ? "Scegli un ingrediente per vedere la resa e le equivalenze."
                  : "Scegli un ingrediente per vedere i prodotti collegati, la resa e le equivalenze."}
              </p>
            </EmptyState>
          )}
        </section>
      </div>
    </div>
  );
}

function IngredientDetail({
  sid,
  ingredient,
  canWrite,
  personal,
}: {
  sid: number;
  ingredient: Ingredient;
  canWrite: boolean;
  personal: boolean;
}) {
  const prods = useProducts(sid, { ingredient: ingredient.id }, !personal);
  const qc = useQueryClient();
  const { save } = useSave();
  const [err, setErr] = useState<unknown>(null);
  const setPreferred = async (id: number | null) => {
    setErr(null);
    const r = await save(() =>
      api.update(sid, ingredient.id, {
        preferred_product: id,
        row_version: ingredient.row_version,
      }),
    );
    if (r.ok) void qc.invalidateQueries({ queryKey: ["s", sid, "ingredients"] });
    else setErr(r.error);
  };
  return (
    <>
      <div className="card">
        <h2>{ingredient.name}</h2>
        <IngredientForm
          key={ingredient.row_version}
          sid={sid}
          ingredient={ingredient}
          onSaved={() => undefined}
          readOnly={!canWrite}
        />
      </div>
      {!personal && (
        <div className="card stack">
          <h2>Prodotti acquistabili</h2>
          <p className="muted">
            Il <strong>prodotto preferito</strong> è quello usato nel calcolo. Gli altri sono
            alternative esplicite: scegli tu quando cambiare.
          </p>
          <FormError error={err} />
          <QueryState query={prods}>
            {prods.data?.length === 0 ? (
              <Banner tone="warn">
                Nessun prodotto collegato: l'ingrediente risulterà «senza fornitore o confezione»
                nei fabbisogni. Aggiungilo da Fornitori.
              </Banner>
            ) : (
              <ul className="plain-list">
                {prods.data?.map((p) => (
                  <li key={p.id} className="row between">
                    <span>
                      {p.display_name ?? p.name} <span className="muted">· {p.supplier_name}</span>{" "}
                      {ingredient.preferred_product === p.id && <Badge tone="ok">preferito</Badge>}
                      <br />
                      <span className="muted">
                        {p.price === null || p.price === ""
                          ? "prezzo non indicato"
                          : `${formatMoney(p.price)} ${PRICE_BASIS_LABEL[p.price_basis] ?? ""}`}
                        {p.price_date ? ` · del ${formatDateShort(p.price_date)}` : ""}
                      </span>
                    </span>
                    {canWrite && ingredient.preferred_product !== p.id && (
                      <Button size="sm" onClick={() => void setPreferred(p.id)}>
                        Imposta come preferito
                      </Button>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </QueryState>
        </div>
      )}
    </>
  );
}

function IngredientForm({
  sid,
  ingredient,
  onSaved,
  onCancel,
  readOnly,
}: {
  sid: number;
  ingredient?: Ingredient;
  onSaved: (i: Ingredient) => void;
  onCancel?: () => void;
  readOnly?: boolean;
}) {
  const qc = useQueryClient();
  const { save } = useSave();
  const init = useMemo(
    () => ({
      name: ingredient?.name ?? "",
      synonyms: ingredient?.synonyms.join(", ") ?? "",
      yieldPct: ingredient ? decimalToInput(ingredient.default_yield_percent) : "100",
      gpp: decimalToInput(ingredient?.grams_per_piece),
      mpp: decimalToInput(ingredient?.ml_per_piece),
      density: decimalToInput(ingredient?.density_g_per_ml),
      notes: ingredient?.notes ?? "",
      active: ingredient?.active ?? true,
    }),
    [ingredient],
  );
  const [f, setF] = useState(init);
  const allIngredients = useIngredients(sid).data;
  const yieldChips = useMemo(
    () => ingredientYieldSuggestions(allIngredients ?? [], ingredient?.id),
    [allIngredients, ingredient?.id],
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const dirty = JSON.stringify(f) !== JSON.stringify(init);
  useDirtyFlag(`ingredient-${ingredient?.id ?? "new"}`, dirty);
  const set = <K extends keyof typeof f>(k: K, v: (typeof f)[K]) => setF((x) => ({ ...x, [k]: v }));
  const dname = useDebounced(f.name.trim(), 350);
  const dups = useQuery({
    queryKey: ["s", sid, "ingredients", "dups", dname],
    queryFn: () => api.duplicates(sid, dname),
    enabled: dname.length >= 2 && dname !== ingredient?.name,
  });
  const dupList = (dups.data ?? []).filter((d) => d.id !== ingredient?.id);

  const submit = async () => {
    setBusy(true);
    setError(null);
    const body: Partial<Ingredient> = {
      name: f.name.trim(),
      synonyms: f.synonyms
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean),
      default_yield_percent: parseDecimal(f.yieldPct) ?? "100",
      grams_per_piece: parseDecimal(f.gpp),
      ml_per_piece: parseDecimal(f.mpp),
      density_g_per_ml: parseDecimal(f.density),
      notes: f.notes,
      active: f.active,
    };
    const r = await save(() =>
      ingredient
        ? api.update(sid, ingredient.id, { ...body, row_version: ingredient.row_version })
        : api.create(sid, body),
    );
    setBusy(false);
    if (r.ok) {
      void qc.invalidateQueries({ queryKey: ["s", sid, "ingredients"] });
      void qc.invalidateQueries({ queryKey: keys.planAll(sid) });
      onSaved(r.data);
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
          "synonyms",
          "default_yield_percent",
          "grams_per_piece",
          "ml_per_piece",
          "density_g_per_ml",
          "notes",
        ]}
      />
      <TextField
        label="Nome"
        required
        value={f.name}
        disabled={readOnly}
        onChange={(e) => set("name", e.target.value)}
        error={fieldError(error, "name")}
      />
      {dupList.length > 0 && (
        <Banner tone="warn">
          Possibili duplicati:{" "}
          {dupList.map((d) => `${d.name}${d.reason ? ` (${d.reason})` : ""}`).join(", ")}. Non
          vengono uniti in automatico: valuta tu.
        </Banner>
      )}
      <TextField
        label="Sinonimi (separati da virgola)"
        value={f.synonyms}
        disabled={readOnly}
        onChange={(e) => set("synonyms", e.target.value)}
        error={fieldError(error, "synonyms")}
      />
      <DecimalField
        label="Resa predefinita"
        unit="%"
        value={f.yieldPct}
        disabled={readOnly}
        onChange={(v) => set("yieldPct", v)}
        error={fieldError(error, "default_yield_percent")}
        hint="Parte utilizzabile del prodotto acquistato (100 = nessuno scarto)."
        suggest={{
          off: !!readOnly,
          chips: toChips(
            yieldChips,
            (v) => set("yieldPct", v),
            (v) => Number(parseDecimal(f.yieldPct)) === Number(parseDecimal(v)),
          ),
        }}
      />
      <fieldset className="fieldset">
        <legend>Equivalenze (facoltative)</legend>
        <p className="field-hint">
          Servono per convertire pezzi in peso/volume o peso in volume. Senza, un'unità non
          convertibile rende l'ingrediente non ordinabile.
        </p>
        <div className="grid-3">
          <DecimalField
            label="Grammi per pezzo"
            unit="g"
            value={f.gpp}
            disabled={readOnly}
            onChange={(v) => set("gpp", v)}
            error={fieldError(error, "grams_per_piece")}
          />
          <DecimalField
            label="Millilitri per pezzo"
            unit="ml"
            value={f.mpp}
            disabled={readOnly}
            onChange={(v) => set("mpp", v)}
            error={fieldError(error, "ml_per_piece")}
          />
          <DecimalField
            label="Densità"
            unit="g/ml"
            value={f.density}
            disabled={readOnly}
            onChange={(v) => set("density", v)}
            error={fieldError(error, "density_g_per_ml")}
            hint={
              ingredient?.density_g_per_ml
                ? `Ora ${formatNumber(ingredient.density_g_per_ml)}`
                : undefined
            }
          />
        </div>
      </fieldset>
      <TextAreaField
        label="Note"
        value={f.notes}
        disabled={readOnly}
        onChange={(e) => set("notes", e.target.value)}
        error={fieldError(error, "notes")}
      />
      {ingredient && (
        <CheckField
          label="Ingrediente attivo"
          checked={f.active}
          disabled={readOnly}
          onChange={(v) => set("active", v)}
        />
      )}
      {!readOnly && (
        <div className="row">
          <Button type="submit" variant="primary" busy={busy} disabled={!f.name.trim()}>
            Salva ingrediente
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

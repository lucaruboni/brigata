import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ingredients } from "../../api/resources";
import type { Ingredient } from "../../api/types";
import { Autocomplete } from "../../components/Autocomplete";
import { Dialog } from "../../components/Dialog";
import {
  Banner,
  Button,
  DecimalField,
  TextField,
  fieldError,
  FormError,
} from "../../components/ui";
import { useSave } from "../../hooks/save";
import { useDebounced } from "../../hooks/useDebounced";
import { keys } from "../../hooks/queries";
import { parseDecimal } from "../../lib/decimal";

export interface PickedIngredient {
  id: number;
  name: string;
}

/** Ricerca ingrediente con creazione al volo dell'ingrediente mancante. */
export function IngredientPicker({
  sid,
  value,
  onChange,
  label = "Ingrediente",
  canCreate = true,
  error,
  hideLabel,
}: {
  sid: number;
  value: PickedIngredient | null;
  onChange: (v: PickedIngredient | null) => void;
  label?: string;
  canCreate?: boolean;
  error?: string;
  hideLabel?: boolean;
}) {
  const [text, setText] = useState(value?.name ?? "");
  const [creating, setCreating] = useState<string | null>(null);
  const q = useDebounced(text.trim(), 200);
  const results = useQuery({
    queryKey: keys.ingredients(sid, q),
    queryFn: () => ingredients.list(sid, q || undefined),
    enabled: !value || text !== value.name,
  });
  const items = (results.data ?? []).slice(0, 8).map((i) => ({ id: i.id, label: i.name }));
  return (
    <>
      <Autocomplete
        label={label}
        hideLabel={hideLabel}
        query={text}
        error={error}
        onQueryChange={(t) => {
          setText(t);
          if (value) onChange(null);
        }}
        items={items}
        loading={results.isFetching}
        onSelect={(it) => {
          setText(it.label);
          onChange({ id: Number(it.id), name: it.label });
        }}
        onCreate={canCreate ? (name) => setCreating(name) : undefined}
        createLabel={(n) => `+ Crea ingrediente «${n}»`}
        placeholder="Cerca per nome…"
      />
      {creating !== null && (
        <QuickIngredientDialog
          sid={sid}
          initialName={creating}
          onClose={() => setCreating(null)}
          onCreated={(ing) => {
            setCreating(null);
            setText(ing.name);
            onChange({ id: ing.id, name: ing.name });
          }}
        />
      )}
    </>
  );
}

export function QuickIngredientDialog({
  sid,
  initialName,
  onClose,
  onCreated,
}: {
  sid: number;
  initialName: string;
  onClose: () => void;
  onCreated: (i: Ingredient) => void;
}) {
  const qc = useQueryClient();
  const { save } = useSave();
  const [name, setName] = useState(initialName);
  const [yieldPct, setYieldPct] = useState("100");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const debounced = useDebounced(name.trim(), 300);
  const dups = useQuery({
    queryKey: ["s", sid, "ingredients", "dups", debounced],
    queryFn: () => ingredients.duplicates(sid, debounced),
    enabled: debounced.length >= 2,
  });

  const submit = async () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    const body: Partial<Ingredient> = { name: name.trim() };
    const y = parseDecimal(yieldPct);
    if (y) body.default_yield_percent = y;
    const r = await save(() => ingredients.create(sid, body));
    setBusy(false);
    if (r.ok) {
      void qc.invalidateQueries({ queryKey: ["s", sid, "ingredients"] });
      onCreated(r.data);
    } else setError(r.error);
  };

  return (
    <Dialog
      wide
      title="Nuovo ingrediente"
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose} disabled={busy}>
            Annulla
          </Button>
          <Button
            variant="primary"
            busy={busy}
            disabled={!name.trim()}
            onClick={() => void submit()}
          >
            Crea ingrediente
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
        <p className="muted">
          Un <strong>ingrediente</strong> è la materia prima in generale (es. «Panna»). I prodotti
          da ordinare (es. «Panna UHT 1 l») si collegano dopo, dai fornitori.
        </p>
        <FormError error={error} known={["name", "default_yield_percent"]} />
        <TextField
          label="Nome"
          required
          value={name}
          onChange={(e) => setName(e.target.value)}
          error={fieldError(error, "name")}
        />
        {dups.data && dups.data.length > 0 && (
          <Banner tone="warn">
            Esistono ingredienti simili: {dups.data.map((d) => d.name).join(", ")}. Controlla di non
            crearne uno doppio (non vengono mai uniti in automatico).
          </Banner>
        )}
        <DecimalField
          label="Resa"
          unit="%"
          value={yieldPct}
          onChange={setYieldPct}
          error={fieldError(error, "default_yield_percent")}
          hint="Quanta parte del prodotto acquistato è utilizzabile. 100 = nessuno scarto."
        />
      </form>
    </Dialog>
  );
}

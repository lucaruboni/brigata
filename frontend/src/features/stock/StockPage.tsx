import { useMemo, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { stock as api } from "../../api/resources";
import type { Ingredient, StockCount, Unit } from "../../api/types";
import { errorMessage } from "../../api/client";
import {
  Badge,
  Banner,
  Button,
  DecimalField,
  PageHeader,
  QueryState,
  SelectField,
  TextField,
} from "../../components/ui";
import { useStructure } from "../../hooks/auth";
import { keys, useIngredients, useStockLatest } from "../../hooks/queries";
import { useDirtyFlag, useSave } from "../../hooks/save";
import { formatDateTime } from "../../lib/dates";
import { formatNumber, parseDecimal } from "../../lib/decimal";
import { UNITS } from "../../lib/labels";

const norm = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

export function StockPage() {
  const { sid } = useStructure();
  const ings = useIngredients(sid);
  const latest = useStockLatest(sid);
  const [q, setQ] = useState("");
  const [onlyUnknown, setOnlyUnknown] = useState(false);
  const byIng = useMemo(
    () => new Map((latest.data ?? []).map((c) => [c.ingredient, c])),
    [latest.data],
  );
  const list = (ings.data ?? []).filter(
    (i) =>
      i.active &&
      (!q.trim() || norm(i.name).includes(norm(q.trim()))) &&
      (!onlyUnknown || !byIng.has(i.id)),
  );
  return (
    <div className="page">
      <PageHeader title="Scorte" />
      <Banner tone="info">
        Conta quanto ne hai ora: il calcolo lo sottrae dal fabbisogno.{" "}
        <strong>«Sconosciuta»</strong> significa mai contata (si parte da 0 con un avviso);{" "}
        <strong>«0»</strong> significa contata e finita. Le due cose sono diverse.
      </Banner>
      <div className="grid-2">
        <TextField
          label="Cerca ingrediente"
          type="search"
          value={q}
          onChange={(e) => setQ(e.target.value)}
        />
        <label className="check filter-check">
          <input
            type="checkbox"
            checked={onlyUnknown}
            onChange={(e) => setOnlyUnknown(e.target.checked)}
          />
          <span>Mostra solo le scorte sconosciute</span>
        </label>
      </div>
      <QueryState query={ings}>
        <QueryState query={latest}>
          <ul className="plain-list">
            {list.map((i) => (
              <StockRow
                key={`${i.id}-${byIng.get(i.id)?.id ?? 0}`}
                sid={sid}
                ing={i}
                count={byIng.get(i.id)}
              />
            ))}
          </ul>
          {list.length === 0 && <p className="muted">Nessun ingrediente.</p>}
        </QueryState>
      </QueryState>
    </div>
  );
}

function StockRow({
  sid,
  ing,
  count,
}: {
  sid: number;
  ing: Ingredient;
  count: StockCount | undefined;
}) {
  const qc = useQueryClient();
  const { save } = useSave();
  const [qty, setQty] = useState("");
  const [unit, setUnit] = useState<Unit>(count?.unit ?? "kg");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const parsed = parseDecimal(qty);
  useDirtyFlag(`stock-${ing.id}`, qty.trim() !== "");
  const submit = async (value: string) => {
    setBusy(true);
    setError(null);
    const r = await save(() => api.create(sid, { ingredient: ing.id, quantity: value, unit }));
    setBusy(false);
    if (r.ok) {
      setQty("");
      void qc.invalidateQueries({ queryKey: keys.stock(sid) });
      void qc.invalidateQueries({ queryKey: keys.planAll(sid) });
    } else setError(errorMessage(r.error));
  };
  return (
    <li className="card-lite stock-row">
      <div className="stock-info">
        <strong>{ing.name}</strong>
        {count ? (
          <span>
            {count.quantity !== null && Number(count.quantity) === 0 ? (
              <Badge tone="warn">0 — finito</Badge>
            ) : (
              <Badge tone="ok">
                {formatNumber(count.quantity)} {count.unit}
              </Badge>
            )}{" "}
            <small className="muted">contato {formatDateTime(count.counted_at)}</small>
          </span>
        ) : (
          <Badge tone="neutral" dashed>
            Sconosciuta
          </Badge>
        )}
      </div>
      <form
        className="row stock-form"
        onSubmit={(e) => {
          e.preventDefault();
          if (parsed !== null) void submit(parsed);
        }}
      >
        <DecimalField
          label={`Quantità contata di ${ing.name}`}
          value={qty}
          onChange={setQty}
          className="cell-field"
        />
        <SelectField
          label={`Unità per ${ing.name}`}
          value={unit}
          onChange={(e) => setUnit(e.target.value as Unit)}
          className="cell-field"
        >
          {UNITS.map((u) => (
            <option key={u} value={u}>
              {u}
            </option>
          ))}
        </SelectField>
        <Button
          type="submit"
          variant="primary"
          busy={busy}
          disabled={parsed === null || Number(parsed) < 0}
        >
          Salva
        </Button>
        <Button busy={busy} onClick={() => void submit("0")}>
          Segna 0
        </Button>
      </form>
      {error && (
        <p className="field-error" role="alert">
          {error}
        </p>
      )}
    </li>
  );
}

import { useMemo, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { ArrowDown, ArrowUp, ChevronsUpDown } from "lucide-react";
import { stock as api } from "../../api/resources";
import type { StockOverviewItem, Unit } from "../../api/types";
import { errorMessage } from "../../api/client";
import {
  Badge,
  Banner,
  Button,
  DecimalField,
  PageHeader,
  QueryState,
  SearchField,
  SelectField,
} from "../../components/ui";
import { useStructure } from "../../hooks/auth";
import { keys, useStockOverview } from "../../hooks/queries";
import { useDirtyFlag, useSave } from "../../hooks/save";
import { formatDateTime } from "../../lib/dates";
import { formatNumber, parseDecimal } from "../../lib/decimal";
import { UNITS } from "../../lib/labels";
import { QtyStepper, useQtySaver } from "../orders/QtyStepper";

const norm = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

export type StockView = "lista" | "tabella";
export const STOCK_VIEW_KEY = "brigata.magazzino.vista";

function readView(): StockView {
  try {
    return localStorage.getItem(STOCK_VIEW_KEY) === "tabella" ? "tabella" : "lista";
  } catch {
    return "lista";
  }
}

export type SortKey = "nome" | "categoria" | "scorta" | "unita" | "contata" | "in_arrivo";
const COLUMNS: { key: SortKey; label: string; num?: boolean; wide?: boolean }[] = [
  { key: "nome", label: "Ingrediente" },
  { key: "categoria", label: "Categoria", wide: true },
  { key: "scorta", label: "Scorta", num: true },
  { key: "unita", label: "Unità" },
  { key: "contata", label: "Contata il", wide: true },
  { key: "in_arrivo", label: "In arrivo", num: true },
];

const incomingTotal = (i: StockOverviewItem) =>
  i.incoming.reduce((sum, r) => sum + Number(r.quantity), 0);

/** Valore su cui ordinare; `null` = manca (scorta mai contata, nessuna categoria…): va sempre in fondo. */
function sortValue(i: StockOverviewItem, key: SortKey): string | number | null {
  switch (key) {
    case "nome":
      return norm(i.ingredient_name);
    case "categoria":
      return i.category_name ? norm(i.category_name) : null;
    case "scorta":
      return i.count ? Number(i.count.quantity) : null;
    case "unita":
      return i.count?.unit ?? null;
    case "contata":
      return i.count ? new Date(i.count.counted_at).getTime() : null;
    case "in_arrivo":
      return incomingTotal(i) > 0 ? incomingTotal(i) : null;
  }
}

export function sortItems(
  items: StockOverviewItem[],
  key: SortKey,
  dir: "asc" | "desc",
): StockOverviewItem[] {
  const sign = dir === "asc" ? 1 : -1;
  return [...items].sort((a, b) => {
    const va = sortValue(a, key);
    const vb = sortValue(b, key);
    if (va === null && vb === null) return a.ingredient_name.localeCompare(b.ingredient_name, "it");
    if (va === null) return 1;
    if (vb === null) return -1;
    const c =
      typeof va === "number" && typeof vb === "number"
        ? va - vb
        : String(va).localeCompare(String(vb), "it");
    return c !== 0 ? sign * c : a.ingredient_name.localeCompare(b.ingredient_name, "it");
  });
}

/** Passo di − / + per un conteggio: 100 per g e ml, 1 per il resto. */
const stepForUnit = (u: string) => (u === "g" || u === "ml" ? 100 : 1);

function useInvalidateStock(sid: number) {
  const qc = useQueryClient();
  return () => {
    void qc.invalidateQueries({ queryKey: keys.stock(sid) });
    void qc.invalidateQueries({ queryKey: keys.planAll(sid) });
  };
}

export function StockPage() {
  const { sid } = useStructure();
  const overview = useStockOverview(sid);
  const [view, setViewState] = useState<StockView>(readView);
  const [q, setQ] = useState("");
  const [onlyUnknown, setOnlyUnknown] = useState(false);
  const [sort, setSort] = useState<{ key: SortKey; dir: "asc" | "desc" }>({
    key: "nome",
    dir: "asc",
  });
  const setView = (v: StockView) => {
    setViewState(v);
    try {
      localStorage.setItem(STOCK_VIEW_KEY, v);
    } catch {
      /* preferenza non salvabile: vale per questa sessione */
    }
  };
  const items = overview.data;
  // L'ordine si ricalcola quando cambiano ordinamento, ricerca o filtro, non a ogni conteggio salvato:
  // la riga che si sta aggiornando non deve saltare altrove sotto le dita.
  const idsKey = (items ?? []).map((i) => i.ingredient).join(",");
  const order = useMemo(
    () =>
      sortItems(
        (items ?? []).filter(
          (i) =>
            (!q.trim() || norm(i.ingredient_name).includes(norm(q.trim()))) &&
            (!onlyUnknown || i.count === null),
        ),
        sort.key,
        sort.dir,
      ).map((i) => i.ingredient),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- vedi sopra: solo gli id contano
    [idsKey, q, onlyUnknown, sort.key, sort.dir],
  );
  const byId = new Map((items ?? []).map((i) => [i.ingredient, i]));
  const rows = order.map((id) => byId.get(id)).filter((i): i is StockOverviewItem => !!i);
  const toggleSort = (key: SortKey) =>
    setSort((s) =>
      s.key === key ? { key, dir: s.dir === "asc" ? "desc" : "asc" } : { key, dir: "asc" },
    );

  return (
    <div className="page cx mg">
      <PageHeader
        title="Magazzino"
        actions={
          <div className="cx-seg" role="radiogroup" aria-label="Vista">
            {(
              [
                ["lista", "Lista"],
                ["tabella", "Tabella"],
              ] as const
            ).map(([v, label]) => (
              <button
                key={v}
                type="button"
                role="radio"
                aria-checked={view === v}
                className={`cx-seg-btn ${view === v ? "active" : ""}`}
                onClick={() => setView(v)}
              >
                {label}
              </button>
            ))}
          </div>
        }
      />
      <Banner tone="info">
        <strong>«Sconosciuta»</strong> = mai contata. <strong>«0»</strong> = finita. Sono diverse.
      </Banner>
      <div className="toolbar">
        <SearchField label="Cerca ingrediente" value={q} onChange={setQ} />
        <label className="check filter-check">
          <input
            type="checkbox"
            checked={onlyUnknown}
            onChange={(e) => setOnlyUnknown(e.target.checked)}
          />
          <span>Mostra solo le scorte sconosciute</span>
        </label>
      </div>
      <QueryState query={overview}>
        {view === "tabella" ? (
          <StockTable sid={sid} rows={rows} sort={sort} onSort={toggleSort} />
        ) : (
          <div className="cx-group">
            <ul className="cx-list">
              {rows.map((i) => (
                <StockRow key={`${i.ingredient}-${i.count?.id ?? 0}`} sid={sid} item={i} />
              ))}
            </ul>
          </div>
        )}
        {rows.length === 0 && <p className="cx-empty">Nessun ingrediente.</p>}
      </QueryState>
    </div>
  );
}

/** «In arrivo»: quantità dei soli ordini confermati/inviati non ancora ricevuti, per unità. */
function Incoming({ item }: { item: StockOverviewItem }) {
  if (item.incoming.length === 0) return <span className="na">—</span>;
  const byUnit = new Map<string, number>();
  for (const r of item.incoming) byUnit.set(r.unit, (byUnit.get(r.unit) ?? 0) + Number(r.quantity));
  const orders = new Set(item.incoming.map((r) => r.order_id)).size;
  const first = item.incoming[0];
  return (
    <span
      className="mg-incoming"
      title={item.incoming
        .map(
          (r) =>
            `Ordine n. ${r.order_id} (${r.supplier_name}), consegna ${r.delivery_date}: ${formatNumber(r.quantity)} ${r.unit}`,
        )
        .join("\n")}
    >
      {[...byUnit].map(([u, n]) => `${formatNumber(String(n))} ${u}`).join(" + ")}
      <small>{orders === 1 ? `ordine n. ${first.order_id}` : `${orders} ordini`}</small>
    </span>
  );
}

function StockTable({
  sid,
  rows,
  sort,
  onSort,
}: {
  sid: number;
  rows: StockOverviewItem[];
  sort: { key: SortKey; dir: "asc" | "desc" };
  onSort: (k: SortKey) => void;
}) {
  return (
    <div className="cx-group mg-table-wrap">
      <table className="mg-table">
        <caption className="sr-only">
          Magazzino: scorta, unità, data dell'ultimo conteggio e quantità in arrivo per ingrediente
        </caption>
        <thead>
          <tr>
            {COLUMNS.map((c) => {
              const active = sort.key === c.key;
              const Icon = !active ? ChevronsUpDown : sort.dir === "asc" ? ArrowUp : ArrowDown;
              return (
                <th
                  key={c.key}
                  scope="col"
                  className={
                    [c.num ? "num" : "", c.wide ? "mg-wide" : ""].filter(Boolean).join(" ") ||
                    undefined
                  }
                  aria-sort={active ? (sort.dir === "asc" ? "ascending" : "descending") : "none"}
                >
                  <button type="button" className="mg-sort" onClick={() => onSort(c.key)}>
                    {c.label}
                    <Icon size={14} aria-hidden="true" />
                  </button>
                </th>
              );
            })}
          </tr>
        </thead>
        <tbody>
          {rows.map((i) => (
            <StockTableRow key={i.ingredient} sid={sid} item={i} />
          ))}
        </tbody>
      </table>
    </div>
  );
}

function StockTableRow({ sid, item }: { sid: number; item: StockOverviewItem }) {
  const { save } = useSave();
  const invalidate = useInvalidateStock(sid);
  const [unit, setUnit] = useState<Unit>(item.count?.unit ?? "kg");
  const countUnit = item.count?.unit ?? unit;
  const qty = useQtySaver({
    serverValue: item.count ? item.count.quantity : null,
    step: stepForUnit(countUnit),
    save: async (value) => {
      const r = await save(() =>
        api.create(sid, { ingredient: item.ingredient, quantity: value, unit: countUnit }),
      );
      return r.ok ? { ok: true } : { ok: false, error: r.error };
    },
    onSettled: invalidate,
  });
  useDirtyFlag(`stock-${item.ingredient}`, qty.dirty);
  const zero = item.count !== null && Number(parseDecimal(qty.text) ?? item.count.quantity) === 0;
  return (
    <tr className={zero ? "is-zero" : undefined}>
      <th scope="row" className="mg-name">
        {item.ingredient_name}
        {qty.error != null && (
          <small className="field-error" role="alert">
            {errorMessage(qty.error)}
          </small>
        )}
      </th>
      <td className="mg-cat mg-wide">{item.category_name || <span className="na">—</span>}</td>
      <td className="num mg-qty">
        <QtyStepper
          name={item.ingredient_name}
          fieldLabel={`Scorta di ${item.ingredient_name}`}
          groupLabel={`Conteggio: ${item.ingredient_name}`}
          placeholder="sconosciuta"
          text={qty.text}
          setText={qty.setText}
          bump={qty.bump}
          commit={qty.commit}
          atZero={qty.text.trim() === "" || zero}
        />
        {zero && <small className="mg-zero">finito</small>}
      </td>
      <td className="mg-unit">
        {item.count ? (
          item.count.unit
        ) : (
          <SelectField
            label={`Unità per ${item.ingredient_name}`}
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
        )}
      </td>
      <td className="mg-date mg-wide">
        {item.count ? formatDateTime(item.count.counted_at) : <span className="na">mai</span>}
      </td>
      <td className="num mg-in">
        <Incoming item={item} />
      </td>
    </tr>
  );
}

function StockRow({ sid, item }: { sid: number; item: StockOverviewItem }) {
  const { save } = useSave();
  const invalidate = useInvalidateStock(sid);
  const count = item.count;
  const [qty, setQty] = useState("");
  const [unit, setUnit] = useState<Unit>(count?.unit ?? "kg");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const parsed = parseDecimal(qty);
  useDirtyFlag(`stock-${item.ingredient}`, qty.trim() !== "");
  const submit = async (value: string) => {
    setBusy(true);
    setError(null);
    const r = await save(() =>
      api.create(sid, { ingredient: item.ingredient, quantity: value, unit }),
    );
    setBusy(false);
    if (r.ok) {
      setQty("");
      invalidate();
    } else setError(errorMessage(r.error));
  };
  return (
    <li className="cx-row mg-row">
      <div className="mg-info">
        <strong>{item.ingredient_name}</strong>
        {count ? (
          <span>
            {Number(count.quantity) === 0 ? (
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
        {item.incoming.length > 0 && (
          <small className="muted">
            in arrivo <Incoming item={item} />
          </small>
        )}
      </div>
      <form
        className="mg-form"
        onSubmit={(e) => {
          e.preventDefault();
          if (parsed !== null) void submit(parsed);
        }}
      >
        <DecimalField
          label={`Quantità contata di ${item.ingredient_name}`}
          value={qty}
          onChange={setQty}
          placeholder="Quantità contata"
          className="cell-field"
        />
        <SelectField
          label={`Unità per ${item.ingredient_name}`}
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

import { useState } from "react";
import { ChevronDown } from "lucide-react";
import type { ShoppingCandidate, ShoppingItem, ShoppingList } from "../../../api/types";
import { Banner, CheckField } from "../../../components/ui";
import { formatDateShort } from "../../../lib/dates";
import { formatMoney, formatNumber } from "../../../lib/decimal";
import { plural } from "../../../lib/plural";
import {
  activeItems,
  categorySuppliers,
  chooseCategory,
  groupByCategory,
  humanQuantity,
  selectedCandidate,
  type Draft,
} from "./logic";

const OUTSIDE = "fuori";

function candidateLine(c: ShoppingCandidate): string {
  const parts: string[] = [];
  if (c.unit_compatible && c.packs !== null) {
    parts.push(
      `${formatNumber(c.packs)} × ${c.purchase_unit_label} da ${formatNumber(c.pack_size)} ${c.pack_unit}`,
    );
    if (c.excess && Number(c.excess) > 0)
      parts.push(`resta ${humanQuantity(c.excess, c.quantity_unit)}`);
  } else parts.push("unità non convertibile");
  return parts.join(" · ");
}

function priceLine(c: ShoppingCandidate): string {
  if (c.price === null) return "prezzo mancante";
  const basis = c.price_basis === "unita" ? `/ ${c.purchase_unit_label}` : `/ ${c.price_basis}`;
  return `${formatMoney(c.price)} ${basis}${c.price_date ? ` del ${formatDateShort(c.price_date)}` : ""}`;
}

/** Passo 3: da chi comprare ogni voce. Un tocco apre i candidati; nessuna scelta automatica del più conveniente. */
export function SuppliersStep({
  list,
  draft,
  readOnly,
  onChoose,
  onChooseMany,
  onOutside,
  onRemember,
}: {
  list: ShoppingList;
  draft: Draft;
  readOnly: boolean;
  onChoose: (ingredientId: number, productId: number) => void;
  onChooseMany: (choices: Record<string, number>) => void;
  onOutside: (ingredientId: number, outside: boolean) => void;
  onRemember: (v: boolean) => void;
}) {
  const [open, setOpen] = useState<number | null>(null);
  const items = list.items.filter((i) => !draft.excluded.includes(i.ingredient_id));
  const groups = groupByCategory(items);
  const missing = activeItems(items, draft).filter(
    (i) => selectedCandidate(i, draft.choices) === null,
  );

  return (
    <section aria-labelledby="pw-h-fornitori" className="pw-pane">
      <h2 id="pw-h-fornitori" className="pw-h">
        Da chi compro
      </h2>
      <p className="pw-lead">
        Il fornitore indicato è il preferito (o l&apos;unico). Tocca una voce per vedere le
        alternative: decidi tu, l&apos;app non sceglie il più conveniente.
      </p>
      {missing.length > 0 && (
        <Banner tone="warn" role="status">
          {plural(missing.length, "voce non ha un fornitore", "voci non hanno un fornitore")}:
          scegline uno oppure segnala «Compro fuori».
        </Banner>
      )}
      {items.length === 0 && (
        <p className="pw-lead">Nessuna voce da ordinare: puoi tornare indietro.</p>
      )}
      {groups.map(([category, rows]) => {
        const common = categorySuppliers(rows, draft);
        return (
          <section key={category} className="pw-group" aria-label={category}>
            <div className="pw-cat-row">
              <h3 className="pw-cat">{category}</h3>
              {!readOnly && common.length > 0 && rows.length > 1 && (
                <select
                  className="pw-select"
                  aria-label={`Tutta la categoria ${category} da`}
                  value=""
                  onChange={(e) => {
                    if (e.target.value)
                      onChooseMany(chooseCategory(rows, draft, Number(e.target.value)));
                  }}
                >
                  <option value="">Tutta da…</option>
                  {common.map((s) => (
                    <option key={s.supplier_id} value={s.supplier_id}>
                      {s.supplier_name}
                    </option>
                  ))}
                </select>
              )}
            </div>
            <ul className="pw-list">
              {rows.map((item) => (
                <SupplierRow
                  key={item.ingredient_id}
                  item={item}
                  draft={draft}
                  isOpen={open === item.ingredient_id}
                  readOnly={readOnly}
                  onToggle={() => setOpen(open === item.ingredient_id ? null : item.ingredient_id)}
                  onChoose={(pid) => {
                    onChoose(item.ingredient_id, pid);
                    setOpen(null);
                  }}
                  onOutside={(v) => {
                    onOutside(item.ingredient_id, v);
                    setOpen(null);
                  }}
                />
              ))}
            </ul>
          </section>
        );
      })}
      {!readOnly && (
        <div className="pw-remember">
          <CheckField
            label="Ricorda queste scelte come preferite"
            hint="Il prossimo giro partirà già da questi fornitori. Spento, valgono solo per questo giro."
            checked={draft.remember}
            onChange={onRemember}
          />
        </div>
      )}
    </section>
  );
}

function SupplierRow({
  item,
  draft,
  isOpen,
  readOnly,
  onToggle,
  onChoose,
  onOutside,
}: {
  item: ShoppingItem;
  draft: Draft;
  isOpen: boolean;
  readOnly: boolean;
  onToggle: () => void;
  onChoose: (productId: number) => void;
  onOutside: (outside: boolean) => void;
}) {
  const outside = draft.outside.includes(item.ingredient_id);
  const sel = outside ? null : selectedCandidate(item, draft.choices);
  const panel = `pw-opts-${item.ingredient_id}`;
  const state = outside ? "Compro fuori" : sel ? sel.supplier_name : "Scegli il fornitore";
  return (
    <li className={`pw-row${!outside && !sel ? " is-missing" : ""}${outside ? " is-off" : ""}`}>
      <button
        type="button"
        className="pw-pick"
        aria-expanded={isOpen}
        aria-controls={panel}
        disabled={readOnly}
        onClick={onToggle}
      >
        <span className="pw-row-main">
          <span className="pw-name">{item.ingredient_name}</span>
          <span className="pw-qty">{humanQuantity(item.to_buy, item.unit)}</span>
        </span>
        <span className="pw-sub pw-pick-line">
          <span className="pw-who">{state}</span>
          {sel && sel.packs !== null && (
            <span>
              {" "}
              · {formatNumber(sel.packs)} × {sel.purchase_unit_label} ·{" "}
              {sel.estimated_cost !== null
                ? formatMoney(sel.estimated_cost)
                : "costo non calcolabile"}
            </span>
          )}
          <ChevronDown size={18} aria-hidden="true" className="pw-chev" />
        </span>
      </button>
      {isOpen && (
        <div
          id={panel}
          className="pw-opts"
          role="radiogroup"
          aria-label={`Fornitore per ${item.ingredient_name}`}
        >
          {item.candidates.map((c) => {
            const checked = !outside && sel?.product_id === c.product_id;
            return (
              <label
                key={c.product_id}
                className={`pw-opt${c.unit_compatible ? "" : " is-disabled"}`}
              >
                <input
                  type="radio"
                  name={panel}
                  checked={checked}
                  disabled={!c.unit_compatible}
                  onChange={() => onChoose(c.product_id)}
                />
                <span className="pw-opt-body">
                  <span className="pw-opt-head">
                    <strong>{c.supplier_name}</strong>
                    {c.preferred && <span className="pw-tag">preferito</span>}
                  </span>
                  <span className="pw-sub">{c.display_name}</span>
                  <span className="pw-sub">{candidateLine(c)}</span>
                  <span className="pw-sub">
                    {priceLine(c)}
                    {c.estimated_cost !== null && ` · stima ${formatMoney(c.estimated_cost)}`}
                  </span>
                  {c.next_delivery && (
                    <span className="pw-sub">
                      prima consegna {formatDateShort(c.next_delivery.date)}
                    </span>
                  )}
                  {c.warnings
                    .filter((w) => w.code === "price_old")
                    .map((w) => (
                      <span key={w.code} className="pw-warn">
                        {w.message}
                      </span>
                    ))}
                </span>
              </label>
            );
          })}
          <label className="pw-opt">
            <input
              type="radio"
              name={panel}
              value={OUTSIDE}
              checked={outside}
              onChange={() => onOutside(true)}
            />
            <span className="pw-opt-body">
              <strong>Compro fuori (non ordinare)</strong>
              <span className="pw-sub">
                Resta nella lista della spesa, ma non entra in nessuna bozza.
              </span>
            </span>
          </label>
          {outside && (
            <button type="button" className="pw-link" onClick={() => onOutside(false)}>
              Torna a ordinarlo
            </button>
          )}
        </div>
      )}
    </li>
  );
}

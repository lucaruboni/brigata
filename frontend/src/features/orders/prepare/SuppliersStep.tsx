import { useId, useState } from "react";
import { ChevronRight } from "lucide-react";
import type { ShoppingCandidate, ShoppingItem, ShoppingList } from "../../../api/types";
import { SwipeRow } from "../../../components/Swipe";
import { CheckField } from "../../../components/ui";
import { formatDateShort } from "../../../lib/dates";
import { formatMoney, formatNumber } from "../../../lib/decimal";
import { plural } from "../../../lib/plural";
import {
  activeItems,
  changedDefaults,
  chooseSupplier,
  commonSuppliers,
  groupByCategory,
  humanQuantity,
  lowestPrice,
  preselected,
  selectedCandidate,
  supplierBlocks,
  whyUnresolved,
  type Draft,
} from "./logic";

interface StepProps {
  list: ShoppingList;
  draft: Draft;
  onChoose: (ingredientId: number, productId: number) => void;
  onChooseMany: (choices: Record<string, number>) => void;
  onOutside: (ingredientId: number, outside: boolean) => void;
  onRemember: (v: boolean) => void;
}

/** Riga a cui portare lo chef quando manca una scelta. */
export const itemAnchor = (ingredientId: number) => `pw-voce-${ingredientId}`;

/**
 * Passo 3: da chi comprare. Le voci con più fornitori sono sempre aperte, con i prezzi confrontabili accanto:
 * un tocco sceglie e nulla si sposta. Nessuna scelta automatica del più conveniente, solo un'etichetta.
 */
export function SuppliersStep(props: StepProps) {
  const { list, draft, onRemember } = props;
  const { choose, several, single } = supplierBlocks(list.items, draft);
  return (
    <>
      {choose.length > 0 && (
        <section className="pw-group" aria-label="Scegli tu">
          <h2 className="pw-cat">
            Scegli tu <span className="pw-cat-n">{choose.length}</span>
          </h2>
          <ul className="pw-list">
            {choose.map((item) => (
              <PickRow key={item.ingredient_id} item={item} {...props} />
            ))}
          </ul>
        </section>
      )}
      {several.length > 0 && (
        <section className="pw-group" aria-label="Più fornitori">
          <h2 className="pw-cat">
            Più fornitori <span className="pw-cat-n">{several.length}</span>
          </h2>
          {groupByCategory(several).map(([category, items]) => (
            <Category key={category} category={category} items={items} {...props} />
          ))}
        </section>
      )}
      {single.length > 0 && <SingleGroup items={single} {...props} />}
      {(changedDefaults(list.items, draft) || draft.remember) && (
        <div className="pw-remember">
          <CheckField
            label="Ricorda queste scelte per la prossima volta"
            hint="Spento, valgono solo per questo giro."
            checked={draft.remember}
            onChange={onRemember}
          />
        </div>
      )}
    </>
  );
}

function Category({
  category,
  items,
  ...props
}: StepProps & { category: string; items: ShoppingItem[] }) {
  const common = commonSuppliers(items, props.draft);
  return (
    <section aria-label={category}>
      <div className="pw-subcat">
        <h3>{category}</h3>
        {common.length > 0 && (
          <select
            className="pw-select"
            aria-label={`${category}: tutti da`}
            value=""
            onChange={(e) => {
              if (e.target.value)
                props.onChooseMany(chooseSupplier(items, props.draft, Number(e.target.value)));
            }}
          >
            <option value="">Tutti da…</option>
            {common.map((s) => (
              <option key={s.supplier_id} value={s.supplier_id}>
                {s.supplier_name}
              </option>
            ))}
          </select>
        )}
      </div>
      <ul className="pw-list">
        {items.map((item) => (
          <PickRow key={item.ingredient_id} item={item} {...props} />
        ))}
      </ul>
    </section>
  );
}

function priceText(c: ShoppingCandidate): string {
  if (c.comparable_price !== null && c.comparable_unit)
    return `${formatMoney(c.comparable_price)}/${c.comparable_unit}`;
  if (c.price === null) return "prezzo mancante";
  const per = c.price_basis === "unita" ? c.purchase_unit_label || "confezione" : c.price_basis;
  return `${formatMoney(c.price)}/${per}`;
}

function candidateDetail(item: ShoppingItem, c: ShoppingCandidate): string {
  const parts = [c.display_name];
  if (!c.unit_compatible) return `${c.display_name} · unità non convertibile`;
  if (c.packs !== null)
    parts.push(`${formatNumber(c.packs)} × ${c.purchase_unit_label || "confezione"}`);
  if (c.estimated_cost !== null) parts.push(formatMoney(c.estimated_cost));
  // quando la confezione è molto più grande del bisogno, dirlo conta quanto il prezzo
  if (c.excess !== null && Number(c.excess) * 2 >= Number(item.to_buy))
    parts.push(`avanza ${humanQuantity(c.excess, c.quantity_unit)}`);
  if (c.next_delivery) parts.push(`consegna ${formatDateShort(c.next_delivery.date)}`);
  if (c.price_date && c.warnings.some((w) => w.code === "price_old"))
    parts.push(`prezzo del ${formatDateShort(c.price_date)}`);
  return parts.join(" · ");
}

function PickRow({ item, draft, onChoose, onOutside }: StepProps & { item: ShoppingItem }) {
  const id = item.ingredient_id;
  const outside = draft.outside.includes(id);
  const selected = outside ? null : selectedCandidate(item, draft.choices);
  const missing = !outside && selected === null;
  const untouched = !outside && draft.choices[String(id)] === undefined;
  const lowest = lowestPrice(item);
  const label = outside ? "Rimetti" : "Non lo ordino";
  const options = [
    ...item.candidates.filter((c) => c.unit_compatible),
    ...item.candidates.filter((c) => !c.unit_compatible),
  ];
  return (
    <li
      id={itemAnchor(id)}
      tabIndex={-1}
      className={`pw-row pw-pick${missing ? " is-missing" : ""}${outside ? " is-off" : ""}`}
    >
      <SwipeRow left={{ label, onTrigger: () => onOutside(id, !outside) }}>
        <div className="pw-pick-head">
          <span className="pw-name">{item.ingredient_name}</span>
          <span className="pw-qty">{humanQuantity(item.to_buy, item.unit)}</span>
          <button
            type="button"
            className="pw-link"
            aria-label={`${label}: ${item.ingredient_name}`}
            onClick={() => onOutside(id, !outside)}
          >
            {label}
          </button>
        </div>
        {missing && <p className="pw-missing">{whyUnresolved(item, draft.choices)}</p>}
        {!outside && (
          <div role="radiogroup" aria-label={`Da chi compro ${item.ingredient_name}`}>
            {options.map((c) => {
              const checked = selected?.product_id === c.product_id;
              return (
                <label
                  key={c.product_id}
                  className={`pw-opt${checked ? " is-on" : ""}${c.unit_compatible ? "" : " is-disabled"}`}
                >
                  <input
                    type="radio"
                    name={`pw-${id}`}
                    checked={checked}
                    disabled={!c.unit_compatible}
                    // anche toccare quello già proposto è una scelta: onChange da solo non scatterebbe
                    onChange={() => onChoose(id, c.product_id)}
                    onClick={() => onChoose(id, c.product_id)}
                  />
                  <span className="pw-opt-body">
                    <span className="pw-opt-head">
                      <strong>{c.supplier_name}</strong>
                      <span className="pw-price">{priceText(c)}</span>
                    </span>
                    <span className="pw-sub">{candidateDetail(item, c)}</span>
                    {(lowest?.product_id === c.product_id ||
                      (untouched && preselected(item)?.product_id === c.product_id)) && (
                      <span className="pw-tags">
                        {untouched && preselected(item)?.product_id === c.product_id && (
                          <span className="pw-tag">Preselezionato</span>
                        )}
                        {lowest?.product_id === c.product_id && (
                          <span className="pw-tag is-strong">{lowest.label}</span>
                        )}
                      </span>
                    )}
                  </span>
                </label>
              );
            })}
          </div>
        )}
      </SwipeRow>
    </li>
  );
}

/** Voci con un solo prodotto possibile: niente da decidere, quindi chiuse in una riga. */
function SingleGroup({ items, ...props }: StepProps & { items: ShoppingItem[] }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const active = activeItems(items, props.draft);
  const stuck = active.some((i) => selectedCandidate(i, props.draft.choices) === null);
  const shown = open || stuck;
  return (
    <section className="pw-group" aria-label="Un solo fornitore">
      <h2 className="pw-cat pw-cat-btn">
        <button
          type="button"
          aria-expanded={shown}
          aria-controls={id}
          onClick={() => setOpen(!shown)}
        >
          Un solo fornitore <span className="pw-cat-n">{items.length}</span>
          <ChevronRight size={18} aria-hidden="true" />
        </button>
      </h2>
      {!shown && (
        <p className="pw-hint">
          {plural(active.length, "voce", "voci")} senza alternative: non c&apos;è nulla da
          scegliere.
        </p>
      )}
      {shown && (
        <ul id={id} className="pw-list">
          {items.map((item) => {
            const outside = props.draft.outside.includes(item.ingredient_id);
            const sel = selectedCandidate(item, props.draft.choices);
            if (!outside && sel === null)
              return <PickRow key={item.ingredient_id} item={item} {...props} />;
            const label = outside ? "Rimetti" : "Non lo ordino";
            const toggle = () => props.onOutside(item.ingredient_id, !outside);
            const only = preselected(item);
            return (
              <li key={item.ingredient_id} className={`pw-row${outside ? " is-off" : ""}`}>
                <SwipeRow left={{ label, onTrigger: toggle }}>
                  <div className="pw-item">
                    <span className="pw-item-t">
                      <span className="pw-name">{item.ingredient_name}</span>
                      {only && (
                        <span className="pw-sub">
                          <strong>{only.supplier_name}</strong> · {candidateDetail(item, only)}
                          {only.estimated_cost === null && " · prezzo mancante"}
                        </span>
                      )}
                    </span>
                    <span className="pw-item-r">
                      <span className="pw-qty">{humanQuantity(item.to_buy, item.unit)}</span>
                      <button
                        type="button"
                        className="pw-link"
                        aria-label={`${label}: ${item.ingredient_name}`}
                        onClick={toggle}
                      >
                        {label}
                      </button>
                    </span>
                  </div>
                </SwipeRow>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

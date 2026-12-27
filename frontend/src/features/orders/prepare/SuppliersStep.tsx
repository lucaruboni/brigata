import { useId, useState } from "react";
import { Link } from "react-router-dom";
import { ChevronRight } from "lucide-react";
import type { ShoppingCandidate, ShoppingItem, ShoppingList } from "../../../api/types";
import { SwipeRow } from "../../../components/Swipe";
import { CheckField } from "../../../components/ui";
import { useStructure } from "../../../hooks/auth";
import { formatDateShort } from "../../../lib/dates";
import { formatMoney } from "../../../lib/decimal";
import { packsText } from "../../../lib/packs";
import { plural } from "../../../lib/plural";
import {
  activeItems,
  changedDefaults,
  cheaper,
  chooseSupplier,
  commonSuppliers,
  groupByCategory,
  humanQuantity,
  lowestPrice,
  offers,
  preselected,
  selectedCandidate,
  supplierBlocks,
  unusableReason,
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
 * Passo 3: da chi comprare. Aperte solo le voci da decidere; le altre dicono in una riga il fornitore in uso e,
 * se c'è, il prezzo più basso da prendere con un tocco. Il più conveniente non è mai scelto da solo.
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
  if (!c.unit_compatible) return `${c.display_name} · ${unusableReason(c)}`;
  if (c.packs !== null) parts.push(packsText(c.packs, c));
  if (c.estimated_cost !== null) parts.push(formatMoney(c.estimated_cost));
  // quando la confezione è molto più grande del bisogno, dirlo conta quanto il prezzo
  if (c.excess !== null && Number(c.excess) * 2 >= Number(item.to_buy))
    parts.push(`avanza ${humanQuantity(c.excess, c.quantity_unit)}`);
  if (c.next_delivery) parts.push(`consegna ${formatDateShort(c.next_delivery.date)}`);
  if (c.price_date && c.warnings.some((w) => w.code === "price_old"))
    parts.push(`prezzo del ${formatDateShort(c.price_date)}`);
  return parts.join(" · ");
}

/**
 * Una voce con più prodotti possibili. Chiusa dice da chi si compra e, se c'è, il prezzo più basso con «Prendi»;
 * aperta mostra i prodotti. Resta aperta da sola finché manca una scelta.
 */
function PickRow({ item, draft, onChoose, onOutside }: StepProps & { item: ShoppingItem }) {
  const { sid } = useStructure();
  const id = item.ingredient_id;
  const panel = useId();
  const outside = draft.outside.includes(id);
  const selected = outside ? null : selectedCandidate(item, draft.choices);
  const missing = !outside && selected === null;
  const [expanded, setExpanded] = useState(missing);
  const [all, setAll] = useState(false);
  const open = !outside && (expanded || missing);
  const lowest = lowestPrice(item);
  const better = open ? null : cheaper(item, selected);
  const label = outside ? "Rimetti" : "Non lo ordino";
  const { main, more } = offers(item, draft.choices);
  const skip = (
    <button
      type="button"
      className="pw-link"
      aria-label={`${label}: ${item.ingredient_name}`}
      onClick={() => onOutside(id, !outside)}
    >
      {label}
    </button>
  );
  const choose = (productId: number) => {
    setExpanded(true); // scegliendo, la riga non si richiude sotto il dito
    onChoose(id, productId);
  };
  const option = (c: ShoppingCandidate) => {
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
          onChange={() => choose(c.product_id)}
          onClick={() => choose(c.product_id)}
        />
        <span className="pw-opt-body">
          <span className="pw-opt-head">
            <strong>{c.supplier_name}</strong>
            <span className="pw-price">{priceText(c)}</span>
          </span>
          <span className="pw-sub">{candidateDetail(item, c)}</span>
          {(c.preferred || lowest?.product_id === c.product_id) && (
            <span className="pw-tags">
              {c.preferred && <span className="pw-tag">Preferito</span>}
              {lowest?.product_id === c.product_id && (
                <span className="pw-tag is-strong">{lowest.label}</span>
              )}
            </span>
          )}
        </span>
      </label>
    );
  };
  return (
    <li
      id={itemAnchor(id)}
      tabIndex={-1}
      className={`pw-row pw-pick${missing ? " is-missing" : ""}${outside ? " is-off" : ""}`}
    >
      <SwipeRow left={{ label, onTrigger: () => onOutside(id, !outside) }}>
        {outside || missing ? (
          <div className="pw-pick-head">
            <span className="pw-name">{item.ingredient_name}</span>
            <span className="pw-qty">{humanQuantity(item.to_buy, item.unit)}</span>
            {outside && skip}
          </div>
        ) : (
          <button
            type="button"
            className="pw-pick-head"
            aria-expanded={open}
            aria-controls={panel}
            onClick={() => setExpanded(!expanded)}
          >
            <span className="pw-item-t">
              <span className="pw-name">{item.ingredient_name}</span>
              {selected && (
                <span className="pw-sub">
                  <strong>{selected.supplier_name}</strong> · {priceText(selected)}
                </span>
              )}
            </span>
            <span className="pw-qty">{humanQuantity(item.to_buy, item.unit)}</span>
            <ChevronRight size={18} aria-hidden="true" />
          </button>
        )}
        {better && (
          <div className="pw-better">
            <span className="pw-item-t">
              <strong>{better.supplier_name}</strong> · {priceText(better)}
              <span className="pw-sub pw-cut">
                {selected?.comparable_price === null ? "Più basso tra i prezzi noti" : "Meno caro"}:{" "}
                {better.display_name}
              </span>
            </span>
            <button
              type="button"
              className="pw-link"
              aria-label={`Prendi ${item.ingredient_name} da ${better.supplier_name}`}
              onClick={() => onChoose(id, better.product_id)}
            >
              Prendi
            </button>
          </div>
        )}
        {missing && (
          <p className="pw-missing">
            {whyUnresolved(item, draft.choices)}{" "}
            {draft.choices[String(id)] === undefined &&
              item.candidates.some((c) => c.preferred) && (
                <Link to={`/s/${sid}/ingredienti?id=${id}`}>Scrivi il peso</Link>
              )}
          </p>
        )}
        {open && (
          <div id={panel}>
            <div role="radiogroup" aria-label={`Da chi compro ${item.ingredient_name}`}>
              {main.map(option)}
              {all && more.map(option)}
            </div>
            <div className="pw-opt-foot">
              {more.length > 0 && (
                <button
                  type="button"
                  className="pw-link"
                  aria-expanded={all}
                  onClick={() => setAll(!all)}
                >
                  {all ? "Mostra meno" : plural(more.length, "altro prodotto", "altri prodotti")}
                </button>
              )}
              {skip}
            </div>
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

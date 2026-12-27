import { useId, useState } from "react";
import { Link } from "react-router-dom";
import { Copy, FileText } from "lucide-react";
import { plan as planApi } from "../../../api/resources";
import { errorMessage } from "../../../api/client";
import type { ShoppingItem, ShoppingList } from "../../../api/types";
import { SwipeRow } from "../../../components/Swipe";
import { WizardNotice } from "../../../components/Wizard";
import { Banner, Button, EmptyState } from "../../../components/ui";
import { useToast } from "../../../components/Toast";
import { plural } from "../../../lib/plural";
import { useShare } from "../sendHooks";
import { groupByCategory, humanQuantity, itemDetail, type Draft } from "./logic";

/** Passo 2: cosa comprare, senza fornitori. «Non serve» (o swipe a sinistra) toglie la voce, «Rimetti» la rimette lì. */
export function ListStep({
  sid,
  list,
  draft,
  readOnly,
  onToggle,
  onChangePeriod,
}: {
  sid: number;
  list: ShoppingList;
  draft: Draft;
  readOnly: boolean;
  onToggle: (ingredientId: number) => void;
  onChangePeriod: () => void;
}) {
  const noCovers =
    list.items.length === 0 && list.covered_count === 0 && list.coverage.without_covers > 0;
  return (
    <>
      {!noCovers && <Notices sid={sid} list={list} />}
      {list.items.length === 0 ? (
        list.coverage.services === 0 ? (
          <EmptyState title="Nessun servizio con piatti in questi giorni">
            <p>Prima si scrive il menu, poi Brigata calcola la spesa.</p>
            <div className="pw-actions">
              <Link className="btn btn-primary" to={`/s/${sid}/pianifica?data=${draft.from}`}>
                Vai a Pianifica
              </Link>
              <Button onClick={onChangePeriod}>Cambia giorni</Button>
            </div>
          </EmptyState>
        ) : noCovers ? (
          <EmptyState title="Mancano i coperti">
            <p>Quando sai quante persone mangiano, Brigata calcola la spesa.</p>
            <div className="pw-actions">
              <Link className="btn btn-primary" to={`/s/${sid}/pianifica?data=${draft.from}`}>
                Scrivi i coperti
              </Link>
              <Button onClick={onChangePeriod}>Cambia giorni</Button>
            </div>
          </EmptyState>
        ) : (
          <EmptyState title="Niente da comprare in questi giorni">
            <p>
              {list.covered_count > 0
                ? "Scorte e consegne in arrivo bastano."
                : "I piatti di questi giorni non chiedono nessun ingrediente ordinabile."}
            </p>
            <Button onClick={onChangePeriod}>Cambia giorni</Button>
          </EmptyState>
        )
      ) : (
        <>
          {!readOnly && (
            <p className="pw-hint">
              Hai già qualcosa in casa? Tocca «Non serve» o scorri la riga a sinistra.
            </p>
          )}
          {groupByCategory(list.items).map(([category, items]) => (
            <section key={category} className="pw-group" aria-label={category}>
              <h2 className="pw-cat">{category}</h2>
              <ul className="pw-list">
                {items.map((item) => (
                  <ItemRow
                    key={item.ingredient_id}
                    item={item}
                    off={draft.excluded.includes(item.ingredient_id)}
                    readOnly={readOnly}
                    onToggle={() => onToggle(item.ingredient_id)}
                  />
                ))}
              </ul>
            </section>
          ))}
          <ListTools sid={sid} draft={draft} />
        </>
      )}
    </>
  );
}

function ItemRow({
  item,
  off,
  readOnly,
  onToggle,
}: {
  item: ShoppingItem;
  off: boolean;
  readOnly: boolean;
  onToggle: () => void;
}) {
  const label = off ? "Rimetti" : "Non serve";
  const detail = itemDetail(item);
  const row = (
    <div className="pw-item">
      <span className="pw-item-t">
        <span className="pw-name">{item.ingredient_name}</span>
        {detail && <span className="pw-sub pw-cut">{detail}</span>}
      </span>
      <span className="pw-item-r">
        <span className="pw-qty">{humanQuantity(item.to_buy, item.unit)}</span>
        {!readOnly && (
          <button
            type="button"
            className="pw-link"
            aria-label={`${label}: ${item.ingredient_name}`}
            onClick={onToggle}
          >
            {label}
          </button>
        )}
      </span>
    </div>
  );
  return (
    <li className={`pw-row${off ? " is-off" : ""}`}>
      {readOnly ? row : <SwipeRow left={{ label, onTrigger: onToggle }}>{row}</SwipeRow>}
    </li>
  );
}

/** Cosa può falsare la spesa, una riga per avviso e solo se è vero. */
function Notices({ sid, list }: { sid: number; list: ShoppingList }) {
  const c = list.coverage;
  const empty = c.recipes_without_ingredients;
  const fix = list.not_orderable;
  const uncounted = list.items.length > 0 && list.items.every((i) => !i.stock.known);
  return (
    <div className="pw-notices">
      {c.without_covers > 0 && (
        <WizardNotice
          action={<Link to={`/s/${sid}/pianifica?data=${list.date_from}`}>Pianifica</Link>}
        >
          <strong>
            {plural(c.without_covers, "servizio è senza coperti", "servizi sono senza coperti")}
          </strong>
          : le quantità sono incomplete.
        </WizardNotice>
      )}
      {c.services > 0 && c.without_dishes > 0 && (
        <WizardNotice>
          {plural(c.without_dishes, "servizio non ha piatti", "servizi non hanno piatti")}.
        </WizardNotice>
      )}
      {empty.length > 0 && (
        <NoticeList
          text={
            <>
              <strong>
                {plural(empty.length, "piatto non ha ingredienti", "piatti non hanno ingredienti")}
              </strong>
              : per {empty.length === 1 ? "quello" : "quelli"} la spesa manca.
            </>
          }
          rows={empty.map((r) => ({
            key: r.recipe_id,
            name: r.recipe_name,
            to: `/s/${sid}/ricette/${r.recipe_id}`,
            action: "Apri la ricetta",
          }))}
        />
      )}
      {fix.length > 0 && (
        <NoticeList
          text={
            <strong>
              {plural(
                fix.length,
                "ingrediente non si può ordinare",
                "ingredienti non si possono ordinare",
              )}
            </strong>
          }
          rows={fix.map((n) => ({
            key: n.ingredient_id,
            name: n.ingredient_name,
            sub: `${humanQuantity(n.to_buy, n.unit)} · ${
              n.code === "no_product" ? "nessun fornitore" : "manca il peso di un pezzo"
            }`,
            to: `/s/${sid}/ingredienti?id=${n.ingredient_id}`,
            action: n.code === "no_product" ? "Aggiungi un prodotto" : "Scrivi il peso",
          }))}
        />
      )}
      {uncounted && (
        <WizardNotice>Scorte non contate: le quantità sono quelle intere dei menu.</WizardNotice>
      )}
    </div>
  );
}

function NoticeList({
  text,
  rows,
}: {
  text: React.ReactNode;
  rows: { key: number; name: string; sub?: string; to: string; action: string }[];
}) {
  const [open, setOpen] = useState(false);
  const id = useId();
  return (
    <>
      <WizardNotice
        action={
          <button
            type="button"
            className="link-btn"
            aria-expanded={open}
            aria-controls={id}
            onClick={() => setOpen(!open)}
          >
            {open ? "Chiudi" : "Vedi"}
          </button>
        }
      >
        {text}
      </WizardNotice>
      {open && (
        <ul id={id} className="pw-list pw-fix">
          {rows.map((r) => (
            <li key={r.key} className="pw-row pw-item">
              <span className="pw-item-t">
                <span className="pw-name">{r.name}</span>
                {r.sub && <span className="pw-sub">{r.sub}</span>}
              </span>
              <Link className="pw-link" to={r.to} aria-label={`${r.action}: ${r.name}`}>
                {r.action}
              </Link>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

/** La lista da mandare o stampare per chiedere offerte: senza fornitori né prezzi, senza le voci tolte. */
function ListTools({ sid, draft }: { sid: number; draft: Draft }) {
  const toast = useToast();
  const share = useShare();
  const [fallbackText, setFallbackText] = useState<string | null>(null);
  const [copyError, setCopyError] = useState<string | null>(null);
  const copy = async () => {
    setCopyError(null);
    setFallbackText(null);
    try {
      const { text } = await planApi.shoppingText(sid, draft.from, draft.to, draft.excluded);
      try {
        await navigator.clipboard.writeText(text);
        toast.show("Lista copiata: incollala in un messaggio");
      } catch {
        setFallbackText(text); // appunti non disponibili: il testo si seleziona a mano
      }
    } catch (e) {
      setCopyError(errorMessage(e));
    }
  };
  return (
    <div className="pw-tools">
      <div className="pw-actions">
        <Button size="md" icon={Copy} onClick={() => void copy()}>
          Copia la lista
        </Button>
        <Button
          size="md"
          icon={FileText}
          busy={share.busy}
          onClick={() =>
            void share.run(
              planApi.shoppingPdfUrl(sid, draft.from, draft.to, draft.excluded),
              "cosa-comprare.pdf",
              { title: "Cosa comprare", text: "Lista della spesa senza fornitori." },
            )
          }
        >
          PDF della lista
        </Button>
      </div>
      {copyError && <Banner tone="err">{copyError}</Banner>}
      {share.error && <Banner tone="err">{share.error}</Banner>}
      {fallbackText !== null && (
        <label className="pw-fallback">
          <span>Copia il testo qui sotto</span>
          <textarea
            readOnly
            rows={8}
            value={fallbackText}
            onFocus={(e) => e.currentTarget.select()}
          />
        </label>
      )}
    </div>
  );
}

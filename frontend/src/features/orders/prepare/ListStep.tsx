import { useState } from "react";
import { Link } from "react-router-dom";
import { Copy, FileText, Undo2 } from "lucide-react";
import { plan as planApi } from "../../../api/resources";
import { errorMessage } from "../../../api/client";
import type { ShoppingList } from "../../../api/types";
import { Banner, Button, EmptyState } from "../../../components/ui";
import { useToast } from "../../../components/Toast";
import { plural } from "../../../lib/plural";
import { useShare } from "../OrderSend";
import { groupByCategory, humanQuantity, itemDetail, type Draft } from "./logic";

/** Passo 2: la lista di cosa comprare, senza fornitori. «Ce l'ho già» toglie la voce, il ripristino la rimette. */
export function ListStep({
  sid,
  list,
  draft,
  readOnly,
  onToggleExcluded,
}: {
  sid: number;
  list: ShoppingList;
  draft: Draft;
  readOnly: boolean;
  onToggleExcluded: (ingredientId: number) => void;
}) {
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

  const groups = groupByCategory(list.items);
  const kept = list.items.filter((i) => !draft.excluded.includes(i.ingredient_id)).length;

  return (
    <section aria-labelledby="pw-h-lista" className="pw-pane">
      <h2 id="pw-h-lista" className="pw-h">
        Cosa comprare
      </h2>
      <p className="pw-lead">
        Solo ciò che serve davvero nel periodo, senza fornitori: al netto di scorte e arrivi.
        {list.covered_count > 0 &&
          ` ${plural(list.covered_count, "voce è già coperta", "voci sono già coperte")} da scorte o consegne.`}
      </p>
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
          Scarica PDF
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

      {list.items.length === 0 && (
        <EmptyState title="Niente da comprare nel periodo">
          <p>
            Scorte e consegne in arrivo coprono già i menu, oppure non ci sono servizi con piatti.
          </p>
        </EmptyState>
      )}
      {list.items.length > 0 && (
        <p className="pw-count" role="status">
          {plural(kept, "voce da comprare", "voci da comprare")}
          {draft.excluded.length > 0 && ` · ${draft.excluded.length} escluse`}
        </p>
      )}
      {groups.map(([category, items]) => (
        <section key={category} className="pw-group" aria-label={category}>
          <h3 className="pw-cat">{category}</h3>
          <ul className="pw-list">
            {items.map((item) => {
              const out = draft.excluded.includes(item.ingredient_id);
              return (
                <li key={item.ingredient_id} className={`pw-row${out ? " is-off" : ""}`}>
                  <div className="pw-row-main">
                    <span className="pw-name">{item.ingredient_name}</span>
                    <span className="pw-qty">{humanQuantity(item.to_buy, item.unit)}</span>
                  </div>
                  <div className="pw-sub">{itemDetail(item)}</div>
                  {!readOnly && (
                    <button
                      type="button"
                      className="pw-link"
                      aria-label={`${out ? "Ripristina" : "Ce l'ho già / non serve"}: ${item.ingredient_name}`}
                      onClick={() => onToggleExcluded(item.ingredient_id)}
                    >
                      {out ? (
                        <>
                          <Undo2 size={16} aria-hidden="true" /> Ripristina
                        </>
                      ) : (
                        "Ce l'ho già / non serve"
                      )}
                    </button>
                  )}
                </li>
              );
            })}
          </ul>
        </section>
      ))}

      {list.not_orderable.length > 0 && (
        <section className="pw-fix" aria-label="Da sistemare prima di ordinare">
          <h3 className="pw-cat">Da sistemare prima di ordinare</h3>
          <ul className="pw-list">
            {list.not_orderable.map((n) => (
              <li key={n.ingredient_id} className="pw-row">
                <div className="pw-row-main">
                  <span className="pw-name">{n.ingredient_name}</span>
                  <span className="pw-qty">{humanQuantity(n.to_buy, n.unit)}</span>
                </div>
                <div className="pw-sub">{n.reason}</div>
                <Link className="pw-link" to={`/s/${sid}/ingredienti`}>
                  {n.code === "no_product"
                    ? "Aggiungi un prodotto"
                    : "Controlla ingrediente e prodotti"}
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}
    </section>
  );
}

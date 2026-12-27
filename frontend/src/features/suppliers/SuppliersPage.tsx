import { ChevronLeft, ChevronRight, Pencil, Store, Trash2 } from "lucide-react";
import { useId, useMemo, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import type { Product, Supplier } from "../../api/types";
import { products as productsApi, suppliers as suppliersApi } from "../../api/resources";
import { ConfirmDialog } from "../../components/Dialog";
import {
  Badge,
  Banner,
  Button,
  EmptyState,
  PageHeader,
  QueryState,
  Stat,
} from "../../components/ui";
import { ReadOnlyNotice } from "../../components/Layout";
import { useStructure } from "../../hooks/auth";
import { keys, useProducts, useSuppliers } from "../../hooks/queries";
import { useSave } from "../../hooks/save";
import { errorMessage } from "../../api/client";
import { WEEKDAYS_SHORT } from "../../lib/dates";
import { formatMoney, formatNumber } from "../../lib/decimal";
import { PRICE_BASIS_LABEL } from "../../lib/labels";
import { packText } from "../../lib/packs";
import { plural } from "../../lib/plural";
import { CsvImport } from "../shared/CsvImport";
import { ProductForm } from "../shared/ProductForm";
import { SupplierForm } from "../shared/SupplierForm";

const deliveryDays = (s: Supplier) =>
  s.delivery_weekdays.length
    ? s.delivery_weekdays.map((d) => WEEKDAYS_SHORT[d]).join(", ")
    : "non indicata";

export function SuppliersPage() {
  const { sid, canWrite } = useStructure();
  const suppliers = useSuppliers(sid);
  const allProducts = useProducts(sid);
  const [sel, setSel] = useState<number | "new" | null>(null);
  const current = suppliers.data?.find((s) => s.id === sel);
  const counts = useMemo(() => {
    const m = new Map<number, number>();
    for (const p of allProducts.data ?? []) m.set(p.supplier, (m.get(p.supplier) ?? 0) + 1);
    return m;
  }, [allProducts.data]);
  return (
    <div className="page cx sup">
      <PageHeader
        title="Fornitori e prodotti"
        actions={
          <Button variant="primary" disabled={!canWrite} onClick={() => setSel("new")}>
            Nuovo fornitore
          </Button>
        }
      />
      <ReadOnlyNotice />
      <QueryState query={suppliers}>
        <div className="split" data-detail={sel !== null}>
          <section className="split-master sup-master" aria-label="Elenco dei fornitori">
            <h2 className="cx-sechead">
              Fornitori
              {suppliers.data ? (
                <span className="cx-sechead-n">{suppliers.data.length}</span>
              ) : null}
            </h2>
            {suppliers.data?.length === 0 && <EmptyState title="Nessun fornitore" />}
            {(suppliers.data?.length ?? 0) > 0 && (
              <ul className="cx-group cx-list sup-list">
                {suppliers.data?.map((s) => {
                  const n = counts.get(s.id);
                  return (
                    <li key={s.id} className="cx-row">
                      <button
                        type="button"
                        className={`sup-item ${sel === s.id ? "active" : ""} ${s.active ? "" : "is-off"}`}
                        aria-pressed={sel === s.id}
                        onClick={() => setSel(s.id)}
                      >
                        <span className="sup-id">
                          <span className="sup-name">
                            {s.name}
                            {!s.active && <Badge tone="err">non attivo</Badge>}
                          </span>
                          <span className="sup-sub">
                            Consegna: {deliveryDays(s)} ·{" "}
                            {`anticipo\u00a0${s.order_lead_days}\u00a0gg`}
                          </span>
                        </span>
                        <span className="sup-n">
                          {n === undefined ? "" : plural(n, "prodotto", "prodotti")}
                        </span>
                        <ChevronRight className="sup-chev" size={18} aria-hidden="true" />
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
          <section className="stack split-detail sup-detail">
            {sel !== null && (
              <button type="button" className="back-link split-back" onClick={() => setSel(null)}>
                <ChevronLeft size={22} strokeWidth={2.4} aria-hidden="true" />
                Fornitori
              </button>
            )}
            {sel === "new" && (
              <section className="sup-block">
                <h2 className="cx-sechead">Nuovo fornitore</h2>
                <div className="sup-form sup-form-flat">
                  <SupplierForm
                    sid={sid}
                    onSaved={(s) => setSel(s.id)}
                    onCancel={() => setSel(null)}
                  />
                </div>
              </section>
            )}
            {current && (
              <SupplierDetail
                key={current.id}
                sid={sid}
                supplier={current}
                canWrite={canWrite}
                onDeleted={() => setSel(null)}
              />
            )}
            {sel === null && (
              <EmptyState title="Nessun fornitore selezionato" icon={Store}>
                <p>
                  {
                    "Scegli un fornitore a sinistra per vedere e modificare i suoi dati e i prodotti."
                  }
                </p>
              </EmptyState>
            )}
          </section>
        </div>
      </QueryState>
    </div>
  );
}

function SupplierDetail({
  sid,
  supplier,
  canWrite,
  onDeleted,
}: {
  sid: number;
  supplier: Supplier;
  canWrite: boolean;
  onDeleted: () => void;
}) {
  const qc = useQueryClient();
  const { save } = useSave();
  const prods = useProducts(sid, { supplier: supplier.id });
  const [editing, setEditing] = useState<Product | "new" | null>(null);
  const [csv, setCsv] = useState(false);
  const [delSupplier, setDelSupplier] = useState(false);
  const [dataOpen, setDataOpen] = useState(false);
  const dataId = useId();
  const [err, setErr] = useState<string | null>(null);

  const removeSupplier = async () => {
    const r = await save(() => suppliersApi.remove(sid, supplier.id));
    setDelSupplier(false);
    if (r.ok) {
      void qc.invalidateQueries({ queryKey: keys.suppliers(sid) });
      onDeleted();
    } else setErr(errorMessage(r.error));
  };
  const removeProduct = async (p: Product) => {
    const r = await save(() => productsApi.remove(sid, p.id));
    if (r.ok) void qc.invalidateQueries({ queryKey: ["s", sid, "products"] });
    else setErr(errorMessage(r.error));
  };

  return (
    <>
      <section className="sup-block" aria-label={`Fornitore ${supplier.name}`}>
        <h2 className="sup-title">
          {supplier.name}
          {!supplier.active && <Badge tone="err">non attivo</Badge>}
        </h2>
        <div className="cx-facts sup-facts">
          <Stat label="Consegna" value={deliveryDays(supplier)} small />
          <Stat
            label="Anticipo d'ordine"
            value={`${supplier.order_lead_days} gg`}
            hint={
              supplier.order_cutoff_time
                ? `entro le ${supplier.order_cutoff_time.slice(0, 5)}`
                : undefined
            }
            small
          />
          <Stat
            label="Ordine minimo"
            value={supplier.min_order_amount ? formatMoney(supplier.min_order_amount) : "nessuno"}
            small
          />
          {(supplier.contact_name || supplier.phone || supplier.whatsapp || supplier.email) && (
            <Stat
              label="Contatto"
              value={supplier.contact_name || "—"}
              hint={
                <>
                  {supplier.phone && <a href={`tel:${supplier.phone}`}>{supplier.phone}</a>}
                  {supplier.whatsapp && (
                    <>
                      {supplier.phone ? " · " : ""}WhatsApp {supplier.whatsapp}
                    </>
                  )}
                  {(supplier.phone || supplier.whatsapp) && supplier.email ? " · " : ""}
                  {supplier.email && <a href={`mailto:${supplier.email}`}>{supplier.email}</a>}
                </>
              }
              small
            />
          )}
        </div>
        <div className="cx-group sup-data">
          <button
            type="button"
            className="cx-disc"
            aria-expanded={dataOpen}
            aria-controls={dataId}
            onClick={() => setDataOpen(!dataOpen)}
          >
            <span className="cx-disc-main">
              {canWrite ? "Modifica i dati del fornitore" : "Dati del fornitore"}
            </span>
            <ChevronRight className="cx-disc-chev" size={18} aria-hidden="true" />
          </button>
          {dataOpen && (
            <div id={dataId} className="sup-form">
              <SupplierForm
                sid={sid}
                supplier={supplier}
                readOnly={!canWrite}
                onSaved={() => undefined}
              />
              {canWrite && (
                <p>
                  <Button variant="danger" size="sm" onClick={() => setDelSupplier(true)}>
                    Elimina fornitore
                  </Button>
                </p>
              )}
            </div>
          )}
        </div>
        {err && <Banner tone="err">{err}</Banner>}
      </section>
      <section className="sup-block" aria-label={`Prodotti di ${supplier.name}`}>
        <div className="cx-sechead-row">
          <h2 className="cx-sechead">
            Prodotti di {supplier.name}
            {prods.data ? <span className="cx-sechead-n">{prods.data.length}</span> : null}
          </h2>
          <div className="sup-tools">
            <Button size="sm" disabled={!canWrite} onClick={() => setCsv(!csv)}>
              Importa dal foglio
            </Button>
            <Button
              size="sm"
              variant="primary"
              disabled={!canWrite}
              onClick={() => setEditing("new")}
            >
              Nuovo prodotto
            </Button>
          </div>
        </div>
        {csv && (
          <div className="sup-form sup-form-flat">
            <CsvImport sid={sid} supplierId={supplier.id} />
          </div>
        )}
        {editing && (
          <div className="sup-form sup-form-flat">
            <ProductForm
              key={editing === "new" ? "new" : editing.id}
              sid={sid}
              supplierId={supplier.id}
              product={editing === "new" ? undefined : editing}
              onSaved={() => setEditing(null)}
              onCancel={() => setEditing(null)}
            />
          </div>
        )}
        <QueryState query={prods}>
          {prods.data?.length === 0 ? (
            <p className="cx-empty">Nessun prodotto.</p>
          ) : (
            <div className="cx-group sup-products">
              <table className="sup-table" role="table">
                <thead role="rowgroup">
                  <tr role="row">
                    <th role="columnheader">Prodotto</th>
                    <th role="columnheader">Ingrediente</th>
                    <th role="columnheader">Confezione</th>
                    <th role="columnheader" className="num">
                      Prezzo
                    </th>
                    <th role="columnheader">
                      <span className="sr-only">Azioni</span>
                    </th>
                  </tr>
                </thead>
                <tbody role="rowgroup">
                  {prods.data?.map((p) => (
                    <tr key={p.id} role="row" className={p.active ? "" : "is-off"}>
                      <td role="cell" className="sp-name">
                        <span>{p.display_name ?? p.name}</span>
                        {!p.active && <Badge tone="err">non attivo</Badge>}
                      </td>
                      <td role="cell" className="sp-ing">
                        {p.ingredient_name ?? <Badge tone="warn">non collegato</Badge>}
                      </td>
                      <td role="cell" className="sp-pack">
                        {packText(p)}
                        {p.usable_pack_size
                          ? ` (utilizzabile ${formatNumber(p.usable_pack_size)})`
                          : ""}
                      </td>
                      <td role="cell" className="sp-price num">
                        {p.price === null ? (
                          <span className="na">non disponibile</span>
                        ) : (
                          <>
                            {formatMoney(p.price)}
                            <small>{PRICE_BASIS_LABEL[p.price_basis]}</small>
                          </>
                        )}
                      </td>
                      <td role="cell" className="sp-act">
                        {canWrite && (
                          <>
                            <Button
                              size="sm"
                              variant="ghost"
                              icon={Pencil}
                              onClick={() => setEditing(p)}
                              aria-label={`Modifica ${p.name}`}
                              title="Modifica"
                            />
                            <Button
                              size="sm"
                              variant="ghost"
                              icon={Trash2}
                              onClick={() => void removeProduct(p)}
                              aria-label={`Elimina ${p.name}`}
                              title="Elimina"
                            />
                          </>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </QueryState>
      </section>
      {delSupplier && (
        <ConfirmDialog
          title="Eliminare il fornitore?"
          confirmLabel="Elimina"
          danger
          onConfirm={() => void removeSupplier()}
          onClose={() => setDelSupplier(false)}
        >
          Se ha prodotti o ordini non si può eliminare: in quel caso disattivalo dalla scheda
          («Fornitore attivo»).
        </ConfirmDialog>
      )}
    </>
  );
}

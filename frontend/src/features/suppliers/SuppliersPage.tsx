import { ChevronLeft, Store } from "lucide-react";
import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import type { Product, Supplier } from "../../api/types";
import { products as productsApi, suppliers as suppliersApi } from "../../api/resources";
import { ConfirmDialog } from "../../components/Dialog";
import { Badge, Banner, Button, EmptyState, PageHeader, QueryState } from "../../components/ui";
import { ReadOnlyNotice } from "../../components/Layout";
import { useStructure } from "../../hooks/auth";
import { keys, useProducts, useSuppliers } from "../../hooks/queries";
import { useSave } from "../../hooks/save";
import { errorMessage } from "../../api/client";
import { WEEKDAYS_SHORT } from "../../lib/dates";
import { formatMoney, formatNumber } from "../../lib/decimal";
import { PRICE_BASIS_LABEL } from "../../lib/labels";
import { CsvImport } from "../shared/CsvImport";
import { ProductForm } from "../shared/ProductForm";
import { SupplierForm } from "../shared/SupplierForm";

export function SuppliersPage() {
  const { sid, canWrite } = useStructure();
  const suppliers = useSuppliers(sid);
  const [sel, setSel] = useState<number | "new" | null>(null);
  const current = suppliers.data?.find((s) => s.id === sel);
  return (
    <div className="page">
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
          <section className="card split-master">
            <h2>Fornitori</h2>
            {suppliers.data?.length === 0 && <EmptyState title="Nessun fornitore" />}
            <ul className="plain-list select-list">
              {suppliers.data?.map((s) => (
                <li key={s.id}>
                  <button
                    type="button"
                    className={`select-item ${sel === s.id ? "active" : ""}`}
                    aria-pressed={sel === s.id}
                    onClick={() => setSel(s.id)}
                  >
                    <strong>{s.name}</strong> {!s.active && <Badge tone="err">non attivo</Badge>}
                    <span className="muted block">
                      Consegna:{" "}
                      {s.delivery_weekdays.length
                        ? s.delivery_weekdays.map((d) => WEEKDAYS_SHORT[d]).join(", ")
                        : "non indicata"}{" "}
                      · anticipo {s.order_lead_days} gg
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </section>
          <section className="stack split-detail">
            {sel !== null && (
              <button type="button" className="back-link split-back" onClick={() => setSel(null)}>
                <ChevronLeft size={22} strokeWidth={2.4} aria-hidden="true" />
                Fornitori
              </button>
            )}
            {sel === "new" && (
              <div className="card">
                <h2>Nuovo fornitore</h2>
                <SupplierForm
                  sid={sid}
                  onSaved={(s) => setSel(s.id)}
                  onCancel={() => setSel(null)}
                />
              </div>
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
      <div className="card">
        <h2>{supplier.name}</h2>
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
        {err && <Banner tone="err">{err}</Banner>}
      </div>
      <div className="card stack">
        <div className="row between">
          <h2>Prodotti di {supplier.name}</h2>
          <div className="row">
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
        {csv && <CsvImport sid={sid} supplierId={supplier.id} />}
        {editing && (
          <div className="card-lite">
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
            <p className="muted">Nessun prodotto.</p>
          ) : (
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th>Prodotto</th>
                    <th>Ingrediente</th>
                    <th>Confezione</th>
                    <th>Prezzo</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {prods.data?.map((p) => (
                    <tr key={p.id}>
                      <td>
                        {p.display_name ?? p.name}{" "}
                        {!p.active && <Badge tone="err">non attivo</Badge>}
                      </td>
                      <td>{p.ingredient_name ?? <Badge tone="warn">non collegato</Badge>}</td>
                      <td>
                        {p.purchase_unit_label} da {formatNumber(p.pack_size)} {p.pack_unit}
                        {p.usable_pack_size
                          ? ` (utilizzabile ${formatNumber(p.usable_pack_size)})`
                          : ""}
                      </td>
                      <td>
                        {p.price === null
                          ? "non disponibile"
                          : `${formatMoney(p.price)} ${PRICE_BASIS_LABEL[p.price_basis]}`}
                      </td>
                      <td>
                        {canWrite && (
                          <div className="row">
                            <Button size="sm" onClick={() => setEditing(p)}>
                              Modifica
                            </Button>
                            <Button
                              size="sm"
                              variant="danger"
                              onClick={() => void removeProduct(p)}
                              aria-label={`Elimina ${p.name}`}
                            >
                              Elimina
                            </Button>
                          </div>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </QueryState>
      </div>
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

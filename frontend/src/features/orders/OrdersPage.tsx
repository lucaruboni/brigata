import { useId, useMemo, useState } from "react";
import {
  Link,
  Outlet,
  useLocation,
  useMatch,
  useNavigate,
  useSearchParams,
} from "react-router-dom";
import type { HandLine, Order, OrderStatus } from "../../api/types";
import {
  ChevronRight,
  ClipboardList,
  FileText,
  ListChecks,
  ListFilter,
  Plus,
  Send,
} from "lucide-react";
import {
  Badge,
  Banner,
  ChipFilter,
  EmptyState,
  ErrorBox,
  IconButton,
  PageHeader,
  SelectField,
  Spinner,
  TextField,
} from "../../components/ui";
import { useStructure } from "../../hooks/auth";
import { useOrders, useSuppliers } from "../../hooks/queries";
import { addDays, formatDateShort, todayISO } from "../../lib/dates";
import { formatMoney, sumDecimals } from "../../lib/decimal";
import { ORDER_STATUS_LABEL } from "../../lib/labels";
import { SwipeRow } from "../../components/Swipe";
import { plural } from "../../lib/plural";
import { ManualOrderDialog } from "./ManualOrderDialog";
import { BatchPdfButton, SendButton } from "./OrderSend";
import { useSendSheet } from "./useSendSheet";

export const STATUS_TONE: Record<OrderStatus, "neutral" | "ok" | "warn" | "err" | "info"> = {
  bozza: "neutral",
  confermato: "info",
  inviato: "info",
  ricevuto_parziale: "warn",
  ricevuto: "ok",
  annullato: "err",
};

export function StatusBadge({ status }: { status: OrderStatus }) {
  return <Badge tone={STATUS_TONE[status]}>{ORDER_STATUS_LABEL[status]}</Badge>;
}

type GroupBy = "consegna" | "fornitore";

interface OrderGroup {
  key: string;
  name: string;
  tag?: string;
  orders: Order[];
}

const capitalize = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** «oggi» / «domani» accanto alla data di un gruppo di consegne. */
function relativeTag(iso: string): string | undefined {
  const today = todayISO();
  if (iso === today) return "oggi";
  if (iso === addDays(today, 1)) return "domani";
  return undefined;
}

function groupTotal(orders: Order[]): string | null {
  const open = orders.filter((o) => o.status !== "annullato");
  if (open.length === 0) return null;
  const { total, complete } = sumDecimals(
    open.map((o) => (o.total_complete ? o.estimated_total : null)),
  );
  return complete ? formatMoney(total) : null;
}

export function OrdersPage() {
  const { sid, canWrite } = useStructure();
  const [sp, setSp] = useSearchParams();
  const status = sp.get("stato") ?? "";
  const supplier = sp.get("fornitore") ? Number(sp.get("fornitore")) : undefined;
  const from = sp.get("dal") ?? "";
  const to = sp.get("al") ?? "";
  const groupBy: GroupBy = sp.get("raggruppa") === "fornitore" ? "fornitore" : "consegna";
  const [creating, setCreating] = useState(false);
  const sheet = useSendSheet(sid);
  const [filtersOpen, setFiltersOpen] = useState(!!(supplier || from || to));
  const filtersId = useId();
  const orders = useOrders(sid, {
    status: status || undefined,
    supplier,
    date_from: from || undefined,
    date_to: to || undefined,
  });
  const suppliers = useSuppliers(sid);
  const setParam = (k: string, v: string) => {
    const n = new URLSearchParams(sp);
    if (v) n.set(k, v);
    else n.delete(k);
    n.delete("nuovi");
    n.delete("aggiornati");
    setSp(n, { replace: true });
  };
  const activeFilters = [supplier, from, to].filter(Boolean).length;

  const groups = useMemo<OrderGroup[]>(() => {
    const m = new Map<string, OrderGroup>();
    for (const o of orders.data ?? []) {
      const byDate = groupBy === "consegna";
      const key = byDate ? o.delivery_date : String(o.supplier);
      const g = m.get(key) ?? {
        key,
        name: byDate ? capitalize(formatDateShort(o.delivery_date)) : o.supplier_name,
        tag: byDate ? relativeTag(o.delivery_date) : undefined,
        orders: [],
      };
      g.orders.push(o);
      m.set(key, g);
    }
    for (const g of m.values())
      g.orders.sort(
        groupBy === "consegna"
          ? (a, b) => a.supplier_name.localeCompare(b.supplier_name, "it") || a.id - b.id
          : (a, b) => a.delivery_date.localeCompare(b.delivery_date) || a.id - b.id,
      );
    return [...m.values()].sort(
      groupBy === "consegna"
        ? (a, b) => a.key.localeCompare(b.key)
        : (a, b) => a.name.localeCompare(b.name, "it"),
    );
  }, [orders.data, groupBy]);

  // quantità scritte a mano che i menu non chiedono più (da «Genera bozze d'ordine»)
  const leftovers = (useLocation().state as { leftovers?: HandLine[] } | null)?.leftovers ?? [];
  const created = sp.get("nuovi");
  const updated = sp.get("aggiornati");
  // «/ordini/:id»: l'ordine aperto sta accanto all'elenco (schermo largo) o lo sostituisce (telefono)
  const open = useMatch("/s/:sid/ordini/:id");
  const openId = open ? Number(open.params.id) : null;

  return (
    <div className={`page cx ord ord-split${openId !== null ? " has-detail" : ""}`}>
      <div className="ord-list-pane" data-testid="elenco-ordini">
        <PageHeader
          title="Ordini"
          actions={
            <>
              {canWrite && (
                <Link className="btn btn-primary btn-sm" to={`/s/${sid}/ordini/prepara`}>
                  <ListChecks size={18} aria-hidden="true" />
                  Prepara gli ordini
                </Link>
              )}
              {(orders.data?.length ?? 0) > 0 && (
                <BatchPdfButton sid={sid} orders={orders.data!} size="md" />
              )}
              <IconButton
                icon={Plus}
                label="Nuova bozza manuale"
                filled
                disabled={!canWrite}
                onClick={() => setCreating(true)}
              />
            </>
          }
        />
        {created !== null && (
          <Banner tone="ok" role="status">
            Bozze generate: {created} nuove, {updated ?? 0} aggiornate. Controllale, poi confermale
            una per una: nulla viene inviato ai fornitori.
          </Banner>
        )}
        {created !== null && leftovers.length > 0 && (
          <Banner tone="warn">
            Quantità scritte a mano che i menu non chiedono più, controlla se servono:{" "}
            {leftovers
              .map(
                (l) =>
                  `${l.description} (${l.supplier_name}, ${formatDateShort(l.delivery_date)}, ordine n. ${l.order})`,
              )
              .join("; ")}
            .
          </Banner>
        )}
        <div className="ord-bar">
          <div className="cx-seg" role="radiogroup" aria-label="Raggruppa per">
            {(
              [
                ["consegna", "Per consegna"],
                ["fornitore", "Per fornitore"],
              ] as const
            ).map(([v, label]) => (
              <button
                key={v}
                type="button"
                role="radio"
                aria-checked={groupBy === v}
                className={`cx-seg-btn ${groupBy === v ? "active" : ""}`}
                onClick={() => setParam("raggruppa", v === "consegna" ? "" : v)}
              >
                {label}
              </button>
            ))}
          </div>
          <ChipFilter
            label="Stato"
            value={status}
            onChange={(v) => setParam("stato", v)}
            options={[
              { value: "", label: "Tutti" },
              ...(Object.keys(ORDER_STATUS_LABEL) as OrderStatus[]).map((s) => ({
                value: s,
                label: ORDER_STATUS_LABEL[s],
              })),
            ]}
          />
          <button
            type="button"
            className="ord-filter-toggle"
            aria-expanded={filtersOpen}
            aria-controls={filtersId}
            onClick={() => setFiltersOpen(!filtersOpen)}
          >
            <ListFilter size={18} aria-hidden="true" />
            <span>
              Filtri <span className="sr-only">per fornitore e data</span>
            </span>
            {activeFilters > 0 && <span className="ord-filter-count">{activeFilters}</span>}
            <ChevronRight className="ord-filter-chev" size={18} aria-hidden="true" />
          </button>
        </div>
        <div id={filtersId} className="ord-filters" hidden={!filtersOpen}>
          <SelectField
            label="Fornitore"
            value={supplier ?? ""}
            onChange={(e) => setParam("fornitore", e.target.value)}
          >
            <option value="">Tutti</option>
            {(suppliers.data ?? []).map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </SelectField>
          <TextField
            label="Consegna dal"
            type="date"
            value={from}
            onChange={(e) => setParam("dal", e.target.value)}
          />
          <TextField
            label="al"
            type="date"
            value={to}
            onChange={(e) => setParam("al", e.target.value)}
          />
        </div>
        {orders.isLoading && <Spinner />}
        {orders.isError && <ErrorBox error={orders.error} onRetry={() => void orders.refetch()} />}
        {orders.data && orders.data.length === 0 && (
          <EmptyState title="Nessun ordine" icon={ClipboardList}>
            <p>
              Parti dal menu: l&apos;app ti guida passo passo, dalla lista della spesa alle bozze.
            </p>
            {canWrite ? (
              <Link className="btn btn-primary" to={`/s/${sid}/ordini/prepara`}>
                Prepara gli ordini
              </Link>
            ) : (
              <Link className="btn btn-primary" to={`/s/${sid}/pianifica`}>
                Vai a Pianifica
              </Link>
            )}
          </EmptyState>
        )}
        {groups.length > 0 && (
          <div className="ord-table">
            <div className="ord-cols" aria-hidden="true">
              <span className="ord-cols-main">
                <span>{groupBy === "consegna" ? "Fornitore" : "Consegna"}</span>
                <span>Ordine</span>
                <span>Prodotti</span>
                <span>Stato</span>
                <span>Totale</span>
              </span>
            </div>
            {groups.map((g) => {
              const total = groupTotal(g.orders);
              return (
                <section key={g.key} className="cx-group ord-group">
                  <h2 className="cx-gh">
                    <span className="cx-gname">{g.name}</span>
                    {g.tag && <span className="cx-gtag">{g.tag}</span>}
                    <span className="cx-gmeta">
                      {plural(g.orders.length, "ordine", "ordini")}
                      {total ? ` · ${total}` : ""}
                    </span>
                  </h2>
                  <ul className="cx-list">
                    {g.orders.map((o) => (
                      <OrderRow
                        key={o.id}
                        sid={sid}
                        o={o}
                        lead={groupBy}
                        current={o.id === openId}
                        onSend={() => sheet.open([o])}
                      />
                    ))}
                  </ul>
                </section>
              );
            })}
          </div>
        )}
        {sheet.sheet}
        {creating && <ManualOrderDialog sid={sid} onClose={() => setCreating(false)} />}
      </div>
      {openId !== null && (
        <div className="ord-detail-pane">
          <Outlet context={{ embedded: true }} />
        </div>
      )}
    </div>
  );
}

/** Totale della riga: mai «0» per un prezzo mancante. */
function OrderTotal({ o }: { o: Order }) {
  if (o.status === "annullato") return <span className="ord-total ord-na">—</span>;
  if (o.estimated_total === null) return <span className="ord-total ord-na">non disponibile</span>;
  return (
    <span className="ord-total">
      {formatMoney(o.estimated_total)}
      {!o.total_complete && <small>parziale</small>}
    </span>
  );
}

/**
 * Un ordine: riga compatta. Su telefono tocco per il dettaglio, swipe a destra per inviare,
 * a sinistra per aprire; da 840 px le colonne sono allineate sotto l'intestazione della tabella.
 */
function OrderRow({
  sid,
  o,
  lead,
  current,
  onSend,
}: {
  sid: number;
  o: Order;
  lead: GroupBy;
  current: boolean;
  onSend: () => void;
}) {
  const { canWrite } = useStructure();
  const navigate = useNavigate();
  // i filtri dell'elenco restano mentre si apre un ordine (l'elenco sta accanto all'ordine)
  const params = new URLSearchParams(useLocation().search);
  params.delete("nuovi");
  params.delete("aggiornati");
  const href = `/s/${sid}/ordini/${o.id}${params.size > 0 ? `?${params}` : ""}`;
  const sendable = o.status !== "annullato" && (canWrite || o.status !== "bozza");
  return (
    <li className={`cx-row ord-row${current ? " is-current" : ""}`}>
      <SwipeRow
        right={
          sendable
            ? {
                label: o.status === "bozza" ? "Conferma e invia" : "Invia al fornitore",
                icon: <Send size={22} aria-hidden="true" />,
                tone: "positive",
                onTrigger: onSend,
              }
            : undefined
        }
        left={{
          label: "Apri",
          icon: <ChevronRight size={22} aria-hidden="true" />,
          onTrigger: () => navigate(href),
        }}
      >
        <div className="ord-line">
          <Link to={href} className="ord-main" aria-current={current ? "page" : undefined}>
            <span className="ord-name">
              {lead === "consegna" ? o.supplier_name : formatDateShort(o.delivery_date)}
            </span>
            <span className="ord-sub">
              <span className="ord-num">
                <span className="ord-lbl">Ordine</span> n. {o.id}
              </span>{" "}
              <span className="ord-count">{plural(o.lines.length, "prodotto", "prodotti")}</span>
            </span>
            <span className="ord-badges">
              <StatusBadge status={o.status} />
              {o.deadline_passed && o.status === "bozza" && (
                <Badge tone="err">Termine superato</Badge>
              )}
              {o.send_date && o.status === "bozza" && !o.deadline_passed && (
                <Badge>entro {formatDateShort(o.send_date)}</Badge>
              )}
              {o.generated ? null : <Badge>manuale</Badge>}
            </span>
            <OrderTotal o={o} />
            <ChevronRight className="ord-chev" size={18} aria-hidden="true" />
          </Link>
          <div className="ord-actions">
            <SendButton order={o} onSend={onSend} size="md" />
            {o.status !== "annullato" && (
              <Link
                className="btn btn-ghost btn-sm ord-pdf"
                to={`/s/${sid}/ordini/${o.id}/pdf`}
                aria-label={`Anteprima PDF — ${o.supplier_name}`}
              >
                <FileText size={20} strokeWidth={2.25} aria-hidden="true" />
                <span>Anteprima PDF</span>
              </Link>
            )}
          </div>
        </div>
      </SwipeRow>
    </li>
  );
}

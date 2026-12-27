import { Copy, Download, FileText, Printer, Trash2 } from "lucide-react";
import { Stat } from "../../components/ui";
import { useToast } from "../../components/Toast";
import { useEffect, useState } from "react";
import { Link, useLocation, useOutletContext, useParams } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { orders as api } from "../../api/resources";
import type { Order, OrderLine, OrderLineContext, OrderStatus } from "../../api/types";
import { ApiError, errorMessage } from "../../api/client";
import { ConfirmDialog, Dialog } from "../../components/Dialog";
import {
  BackLink,
  Badge,
  Banner,
  Button,
  DecimalField,
  ErrorBox,
  FormError,
  PageHeader,
  SelectField,
  Spinner,
  TextAreaField,
  TextField,
  fieldError,
} from "../../components/ui";
import { useStructure } from "../../hooks/auth";
import { keys, useProducts } from "../../hooks/queries";
import { useDirtyFlag, useSave } from "../../hooks/save";
import { formatDateShort, formatDateTime } from "../../lib/dates";
import { packText } from "../../lib/packs";
import { decimalToInput, formatMoney, formatNumber, parseDecimal } from "../../lib/decimal";
import { useIdempotentAction } from "../../lib/idempotency";
import { PRICE_BASIS_LABEL } from "../../lib/labels";
import { WarningList } from "../plan/WarningList";
import { StatusBadge } from "./OrdersPage";
import { QtyStepper, useQtySaver } from "./QtyStepper";
import { LineContext } from "./LineContext";
import { stepFor } from "./lineStep";
import { SendButton, TransitionDialog } from "./OrderSend";
import { useSendBlocker, useShownLine } from "./shownLines";
import { useSendSheet } from "./useSendSheet";

type Action = "confermato" | "inviato" | "bozza" | "annullato" | "ricezione";

export function OrderDetailPage() {
  const { sid, canWrite } = useStructure();
  const id = Number(useParams().id);
  // dentro l'elenco ordini (schermo largo) la pagina non ha margini propri né «Tutti gli ordini» a parte
  const { search } = useLocation();
  const embedded = useOutletContext<{ embedded?: boolean } | undefined>()?.embedded === true;
  const qc = useQueryClient();
  const q = useQuery({ queryKey: keys.order(sid, id), queryFn: () => api.get(sid, id) });
  const [action, setAction] = useState<Action | null>(null);
  const sheet = useSendSheet(sid);
  const refresh = () => {
    void qc.invalidateQueries({ queryKey: keys.ordersAll(sid) });
    void qc.invalidateQueries({ queryKey: keys.planAll(sid) });
  };
  const reload = () => {
    void q.refetch();
    refresh();
  };

  if (q.isLoading) return <Spinner />;
  if (q.isError)
    return (
      <div className={embedded ? "od" : "page"}>
        <ErrorBox error={q.error} onRetry={() => void q.refetch()} />
      </div>
    );
  const o = q.data!;
  const draft = o.status === "bozza";
  const editable = draft && canWrite;

  return (
    <div className={`${embedded ? "" : "page "}cx od`}>
      <BackLink to={`/s/${sid}/ordini${search}`}>Tutti gli ordini</BackLink>
      <PageHeader
        title={`Ordine n. ${o.id} — ${o.supplier_name}`}
        actions={<StatusBadge status={o.status} />}
      />
      <OrderSummary sid={sid} o={o} editable={editable} onSaved={reload} />
      <LinesTable sid={sid} o={o} editable={editable} onChanged={reload} />
      {editable && <AddLine sid={sid} o={o} onAdded={reload} />}
      {(o.status === "confermato" ||
        o.status === "inviato" ||
        o.status === "ricevuto_parziale") && <DiffPanel sid={sid} o={o} />}
      <section className="od-bottom" aria-label="Azioni sull'ordine">
        <Actions
          o={o}
          canWrite={canWrite}
          onAction={setAction}
          onSend={() => sheet.open([o], { onChanged: reload })}
        />
        <Exports sid={sid} o={o} />
        <p className="cx-note">
          Brigata prepara il messaggio e il PDF, ma non invia nulla da sola: «invia» lo premi tu.
        </p>
      </section>

      {action && action !== "ricezione" && (
        <TransitionDialog
          sid={sid}
          o={o}
          to={action}
          onClose={() => setAction(null)}
          onDone={(updated) => {
            setAction(null);
            qc.setQueryData(keys.order(sid, id), updated);
            reload();
          }}
          onReload={() => {
            setAction(null);
            void q.refetch();
          }}
        />
      )}
      {sheet.sheet}
      {action === "ricezione" && (
        <ReceiptDialog
          sid={sid}
          o={o}
          onClose={() => setAction(null)}
          onDone={() => {
            setAction(null);
            reload();
          }}
        />
      )}
    </div>
  );
}

const coversText = (o: Order) =>
  o.covers_from
    ? o.covers_from === o.covers_to
      ? formatDateShort(o.covers_from)
      : `${formatDateShort(o.covers_from)} – ${formatDateShort(o.covers_to)}`
    : "—";

/**
 * Testata dell'ordine: consegna, termine e periodo in una riga sola. Nelle bozze consegna,
 * termine e note si cambiano qui, sul posto, senza un blocco a sé che spinga giù le righe.
 */
function OrderSummary({
  sid,
  o,
  editable,
  onSaved,
}: {
  sid: number;
  o: Order;
  editable: boolean;
  onSaved: () => void;
}) {
  const { save } = useSave();
  const [delivery, setDelivery] = useState(o.delivery_date);
  const [send, setSend] = useState(o.send_date ?? "");
  const [notes, setNotes] = useState(o.notes);
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const dirty = delivery !== o.delivery_date || send !== (o.send_date ?? "") || notes !== o.notes;
  useDirtyFlag(`order-head-${o.id}`, editable && dirty);
  useSendBlocker(o.id, editable && dirty, "Prima salva o annulla le modifiche a date e note.");
  // dati nuovi dal server (altro utente, ricarica): si accettano se non c'è nulla da salvare
  const serverKey = `${o.delivery_date}|${o.send_date ?? ""}|${o.notes}`;
  useEffect(() => {
    setDelivery(o.delivery_date);
    setSend(o.send_date ?? "");
    setNotes(o.notes);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- solo quando cambia il valore del server
  }, [serverKey]);
  const submit = async () => {
    setBusy(true);
    setError(null);
    const r = await save(() =>
      api.update(sid, o.id, { delivery_date: delivery, send_date: send || null, notes }),
    );
    setBusy(false);
    if (r.ok) onSaved();
    else setError(r.error);
  };
  const reset = () => {
    setDelivery(o.delivery_date);
    setSend(o.send_date ?? "");
    setNotes(o.notes);
    setError(null);
  };
  const late = o.deadline_passed && o.status === "bozza";
  const total = (
    <Stat
      label="Totale stimato"
      value={formatMoney(o.estimated_total)}
      hint={
        !o.total_complete ? (
          <Badge tone="warn" title="Alcune righe non hanno il prezzo">
            parziale
          </Badge>
        ) : undefined
      }
      small
    />
  );
  return (
    <section className="od-top" aria-label="Riepilogo dell'ordine">
      {editable ? (
        <form
          className="od-head"
          aria-label="Date e note della bozza"
          onSubmit={(e) => {
            e.preventDefault();
            void submit();
          }}
        >
          <div className="cx-facts od-facts">
            <div className="stat stat-sm od-edit">
              <TextField
                label="Consegna"
                type="date"
                value={delivery}
                onChange={(e) => setDelivery(e.target.value)}
                error={fieldError(error, "delivery_date")}
              />
            </div>
            <div className="stat stat-sm od-edit">
              <TextField
                label="Da ordinare entro"
                type="date"
                value={send}
                onChange={(e) => setSend(e.target.value)}
                error={fieldError(error, "send_date")}
              />
              {late && <Badge tone="err">Termine superato</Badge>}
            </div>
            <Stat label="Periodo coperto" value={coversText(o)} small />
            {total}
          </div>
          <TextField
            label="Note"
            className="od-notes-field"
            value={notes}
            placeholder="Note per il fornitore (facoltative)"
            onChange={(e) => setNotes(e.target.value)}
            error={fieldError(error, "notes")}
          />
          <FormError error={error} known={["delivery_date", "send_date", "notes"]} />
          {dirty && (
            <div className="od-head-foot">
              <Button type="submit" variant="primary" busy={busy}>
                Salva date e note
              </Button>
              <Button onClick={reset} disabled={busy}>
                Annulla
              </Button>
              <span className="cx-dirty">Modifiche non salvate</span>
            </div>
          )}
        </form>
      ) : (
        <>
          <div className="cx-facts od-facts">
            <Stat label="Consegna" value={formatDateShort(o.delivery_date)} small />
            <Stat
              label="Da ordinare entro"
              value={formatDateShort(o.send_date)}
              hint={late ? <Badge tone="err">Termine superato</Badge> : undefined}
              small
            />
            <Stat label="Periodo coperto" value={coversText(o)} small />
            {total}
            {o.confirmed_at && (
              <Stat label="Confermato" value={formatDateTime(o.confirmed_at)} small />
            )}
            {o.sent_at && (
              <Stat
                label="Inviato"
                value={formatDateTime(o.sent_at)}
                hint={o.sent_note ? o.sent_note : undefined}
                small
              />
            )}
          </div>
          {o.notes && <p className="od-notes">Note: {o.notes}</p>}
        </>
      )}
      <WarningList warnings={o.warnings} />
    </section>
  );
}

function Actions({
  o,
  canWrite,
  onAction,
  onSend,
}: {
  o: Order;
  canWrite: boolean;
  onAction: (a: Action) => void;
  onSend: () => void;
}) {
  const s: OrderStatus = o.status;
  const { sid } = useStructure();
  return (
    <div className="od-actions">
      {(s === "bozza" || s === "confermato") && <SendButton order={o} onSend={onSend} />}
      {s !== "annullato" && (
        <Link className="btn btn-secondary" to={`/s/${sid}/ordini/${o.id}/pdf`}>
          <FileText size={20} strokeWidth={2.25} aria-hidden="true" />
          Anteprima PDF
        </Link>
      )}
      {s === "bozza" && (
        <Button disabled={!canWrite} onClick={() => onAction("confermato")}>
          Conferma internamente
        </Button>
      )}
      {s === "confermato" && (
        <Button disabled={!canWrite} onClick={() => onAction("inviato")}>
          Registra invio
        </Button>
      )}
      {(s === "inviato" || s === "ricevuto_parziale") && (
        <Button variant="primary" size="lg" onClick={() => onAction("ricezione")}>
          Registra ricezione
        </Button>
      )}
      {(s === "inviato" || s === "ricevuto_parziale" || s === "ricevuto") && (
        <SendButton
          order={o}
          onSend={onSend}
          size="md"
          variant="secondary"
          label="Manda di nuovo"
        />
      )}
      {s === "confermato" && (
        <Button disabled={!canWrite} onClick={() => onAction("bozza")}>
          Torna in bozza
        </Button>
      )}
      {(s === "bozza" || s === "confermato" || s === "inviato") && (
        <Button
          variant="danger"
          className="od-cancel"
          disabled={!canWrite}
          onClick={() => onAction("annullato")}
        >
          Annulla ordine
        </Button>
      )}
    </div>
  );
}

function Exports({ sid, o }: { sid: number; o: Order }) {
  const [copied, setCopied] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const toast = useToast();
  const copy = async () => {
    setBusy(true);
    setCopied(null);
    try {
      const { text } = await api.text(sid, o.id);
      await navigator.clipboard.writeText(text);
      toast.show("Testo copiato negli appunti");
    } catch (e) {
      setCopied(
        e instanceof ApiError
          ? errorMessage(e)
          : "Non è stato possibile copiare: copia a mano dal testo mostrato dalla stampa.",
      );
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="od-tools">
      <a className="btn btn-secondary" href={api.csvUrl(sid, o.id)} download>
        <Download size={20} strokeWidth={2.25} aria-hidden="true" />
        Scarica CSV
      </a>
      <a
        className="btn btn-secondary"
        href={api.printUrl(sid, o.id)}
        target="_blank"
        rel="noopener noreferrer"
      >
        <Printer size={20} strokeWidth={2.25} aria-hidden="true" />
        Stampa / PDF
      </a>
      <Button icon={Copy} onClick={() => void copy()} busy={busy}>
        Copia testo
      </Button>
      {copied && (
        <span role="alert" className="od-tools-err">
          {copied}
        </span>
      )}
    </div>
  );
}

function lineName(l: OrderLine) {
  return l.description || "(articolo)";
}

function LinesTable({
  sid,
  o,
  editable,
  onChanged,
}: {
  sid: number;
  o: Order;
  editable: boolean;
  onChanged: () => void;
}) {
  const products = useProducts(sid, { supplier: o.supplier }, editable);
  const byId = new Map((products.data ?? []).map((p) => [p.id, p]));
  // contesto di lettura solo per le bozze: una richiesta per ordine, si rilegge quando cambiano righe o ricezione
  const ctx = useQuery({
    queryKey: keys.orderContext(sid, o.id),
    queryFn: () => api.context(sid, o.id),
    enabled: o.status === "bozza",
    retry: false,
  });
  const ctxById = new Map((ctx.data?.lines ?? []).map((c) => [c.order_line, c]));
  return (
    <section className="od-block od-lines-block" aria-label="Righe da ordinare">
      <h2 className="cx-sechead od-lines-head">
        Da ordinare<span className="cx-sechead-n">{o.lines.length}</span>
      </h2>
      {o.status === "bozza" && ctx.isError && (
        <p className="cx-note od-ctx-warn" role="status">
          Scorta e ordini precedenti non disponibili: puoi comunque modificare le quantità.
        </p>
      )}
      {o.lines.length === 0 ? (
        <p className="cx-empty">Nessuna riga.</p>
      ) : (
        <div className="cx-group od-lines-wrap">
          <table className="od-lines" role="table">
            <thead role="rowgroup">
              <tr role="row">
                <th role="columnheader" scope="col">
                  Articolo
                </th>
                <th role="columnheader" scope="col" className="num">
                  Quantità
                </th>
                <th role="columnheader" scope="col" className="num">
                  Prezzo
                </th>
                <th role="columnheader" scope="col" className="num">
                  Totale riga
                </th>
                {o.status !== "bozza" && (
                  <th role="columnheader" scope="col" className="num">
                    Ricevute
                  </th>
                )}
                {editable && (
                  <th role="columnheader" scope="col">
                    <span className="sr-only">Azioni</span>
                  </th>
                )}
              </tr>
            </thead>
            <tbody role="rowgroup">
              {o.lines.map((l) => (
                <LineRow
                  key={l.id}
                  sid={sid}
                  o={o}
                  l={l}
                  step={stepFor(l.product ? byId.get(l.product) : undefined)}
                  context={ctxById.get(l.id)}
                  editable={editable}
                  onChanged={onChanged}
                />
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

function LineRow({
  sid,
  o,
  l,
  step,
  context,
  editable,
  onChanged,
}: {
  sid: number;
  o: Order;
  l: OrderLine;
  step: number;
  context?: OrderLineContext;
  editable: boolean;
  onChanged: () => void;
}) {
  const { save } = useSave();
  const [removeError, setRemoveError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const [del, setDel] = useState(false);
  const qty = useQtySaver({
    serverValue: l.packs,
    step,
    save: async (value) => {
      const r = await save(() => api.updateLine(sid, o.id, l.id, { packs: value }));
      return r.ok ? { ok: true } : { ok: false, error: r.error };
    },
    onSettled: onChanged,
  });
  useDirtyFlag(`line-${l.id}`, editable && qty.dirty);
  useShownLine({ id: l.id, order: o.id, name: lineName(l) }, editable, qty.settle);
  const zero = Number(parseDecimal(qty.text) ?? l.packs) === 0;
  const remove = async () => {
    setBusy(true);
    const r = await save(() => api.removeLine(sid, o.id, l.id));
    setBusy(false);
    if (r.ok) onChanged();
    else {
      setRemoveError(r.error);
      setDel(false);
    }
  };
  const error = qty.error ?? removeError;
  const unit = packText(l);
  return (
    <tr role="row" className={zero && editable ? "is-zero" : undefined}>
      <td role="cell" data-label="Articolo" className="line-name">
        <strong>{lineName(l)}</strong>
        {context && <LineContext c={context} />}
        {(l.manual_override || l.is_manual_line) && (
          <div className="ol-badges">
            {l.manual_override && (
              <Badge tone="warn" title="Quantità cambiata a mano rispetto al calcolo">
                Modificato a mano: calcolato {formatNumber(l.calculated_packs)} → attuale{" "}
                {formatNumber(l.packs)}
              </Badge>
            )}
            {l.is_manual_line && <Badge>Riga manuale</Badge>}
          </div>
        )}
        {l.notes && <small className="muted">{l.notes}</small>}
        {zero && editable && (
          <small className="od-zero">
            Quantità 0: la riga non verrà ordinata. Usa «Togli» per toglierla.
          </small>
        )}
        {error != null && (
          <p className="field-error" role="alert">
            {errorMessage(error)}
          </p>
        )}
      </td>
      <td role="cell" data-label="Quantità" className="line-packs num">
        {editable ? (
          <QtyStepper
            name={lineName(l)}
            text={qty.text}
            setText={qty.setText}
            bump={qty.bump}
            commit={qty.commit}
            atZero={zero}
          />
        ) : (
          <strong className="line-qty">{formatNumber(l.packs)}</strong>
        )}
        <span className="line-pack">{unit}</span>
      </td>
      <td role="cell" data-label="Prezzo" className="line-price num">
        {l.unit_price === null ? (
          <span className="na">non disponibile</span>
        ) : (
          <>
            {formatMoney(l.unit_price)}
            <small>{PRICE_BASIS_LABEL[l.price_basis] ?? ""}</small>
          </>
        )}
      </td>
      <td role="cell" data-label="Totale riga" className="line-total num">
        {l.line_total === null ? (
          <span className="na">non disponibile</span>
        ) : (
          formatMoney(l.line_total)
        )}
      </td>
      {o.status !== "bozza" && (
        <td role="cell" data-label="Ricevute" className="line-recv num">
          {formatNumber(l.received_packs)}
        </td>
      )}
      {editable && (
        <td role="cell" data-label="Azioni" className="line-actions">
          <Button
            size="sm"
            variant="ghost"
            icon={Trash2}
            onClick={() => setDel(true)}
            aria-label={`Rimuovi la riga ${lineName(l)}`}
            title="Togli dall'ordine"
          >
            <span className="line-remove-txt">Togli</span>
          </Button>
          {del && (
            <ConfirmDialog
              title="Rimuovere la riga?"
              confirmLabel="Rimuovi"
              danger
              busy={busy}
              onConfirm={() => void remove()}
              onClose={() => setDel(false)}
            >
              «{lineName(l)}» verrà tolta dalla bozza.
            </ConfirmDialog>
          )}
        </td>
      )}
    </tr>
  );
}

function AddLine({ sid, o, onAdded }: { sid: number; o: Order; onAdded: () => void }) {
  const { save } = useSave();
  const products = useProducts(sid, { supplier: o.supplier });
  const [product, setProduct] = useState("");
  const [desc, setDesc] = useState("");
  const [packs, setPacks] = useState("1");
  const [notes, setNotes] = useState("");
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const p = parseDecimal(packs);
  const valid = p !== null && Number(p) > 0 && (product || desc.trim());
  const submit = async () => {
    if (!valid) return;
    setBusy(true);
    setError(null);
    const r = await save(() =>
      api.addLine(
        sid,
        o.id,
        product
          ? { product: Number(product), packs: p!, notes }
          : { description: desc.trim(), packs: p!, notes },
      ),
    );
    setBusy(false);
    if (r.ok) {
      setProduct("");
      setDesc("");
      setPacks("1");
      setNotes("");
      onAdded();
    } else setError(r.error);
  };
  return (
    <form
      className="od-block"
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
      aria-label="Aggiungi riga manuale"
    >
      <h2 className="cx-sechead">Aggiungi una riga</h2>
      <FormError error={error} known={["product", "description", "packs", "notes"]} />
      <div className="cx-group cx-fields">
        <SelectField
          label="Prodotto del fornitore"
          value={product}
          onChange={(e) => setProduct(e.target.value)}
          error={fieldError(error, "product")}
        >
          <option value="">— nessuno (articolo libero) —</option>
          {(products.data ?? [])
            .filter((x) => x.active)
            .map((x) => (
              <option key={x.id} value={x.id}>
                {x.display_name ?? x.name}
              </option>
            ))}
        </SelectField>
        {!product && (
          <TextField
            label="Articolo libero"
            value={desc}
            onChange={(e) => setDesc(e.target.value)}
            error={fieldError(error, "description")}
            placeholder="Es. Pellicola, guanti…"
          />
        )}
        <DecimalField
          label="Confezioni"
          value={packs}
          onChange={setPacks}
          error={fieldError(error, "packs")}
        />
        <TextField label="Note" value={notes} onChange={(e) => setNotes(e.target.value)} />
        <div className="cx-foot">
          <Button type="submit" variant="primary" busy={busy} disabled={!valid}>
            Aggiungi riga
          </Button>
        </div>
      </div>
      <p className="cx-note">
        Scegli un prodotto del fornitore oppure scrivi un articolo libero (es. materiali di consumo,
        senza ricetta).
      </p>
    </form>
  );
}

function DiffPanel({ sid, o }: { sid: number; o: Order }) {
  const q = useQuery({
    queryKey: [...keys.order(sid, o.id), "diff"],
    queryFn: () => api.diff(sid, o.id),
  });
  return (
    <section className="od-block" aria-label="Differenze rispetto al fabbisogno attuale">
      <h2 className="cx-sechead">Differenze rispetto al fabbisogno attuale</h2>
      <p className="cx-note">
        L'ordine confermato non cambia da solo. Qui vedi se ricette, menu o coperti modificati dopo
        la conferma oggi richiederebbero quantità diverse.
      </p>
      {q.isLoading && <Spinner />}
      {q.isError && <ErrorBox error={q.error} onRetry={() => void q.refetch()} />}
      {q.data && !q.data.available && (
        <Banner tone="info">
          Confronto non disponibile{q.data.reason ? `: ${q.data.reason}` : "."}
        </Banner>
      )}
      {q.data && q.data.available && (
        <>
          {!q.data.has_differences ? (
            <Banner tone="ok">
              Nessuna differenza: l'ordine corrisponde al fabbisogno attuale.
            </Banner>
          ) : (
            <Banner tone="warn">Il fabbisogno attuale è diverso da quanto ordinato.</Banner>
          )}
          {q.data.lines.length > 0 && (
            <div className="cx-group od-lines-wrap">
              <table className="od-diff">
                <thead>
                  <tr>
                    <th>Articolo</th>
                    <th className="num">Ordinato</th>
                    <th className="num">Fabbisogno attuale</th>
                    <th className="num">Differenza</th>
                    <th>Esito</th>
                  </tr>
                </thead>
                <tbody>
                  {q.data.lines.map((l, i) => (
                    <tr key={i}>
                      <td className="dn">{l.description}</td>
                      <td className="num" data-label="Ordinato">
                        {formatNumber(l.ordered_packs)} {l.purchase_unit_label}
                      </td>
                      <td className="num" data-label="Fabbisogno attuale">
                        {formatNumber(l.current_need_packs)} {l.purchase_unit_label}
                      </td>
                      <td className="num" data-label="Differenza">
                        {formatNumber(l.difference)}
                      </td>
                      <td className="dx">
                        <Badge
                          tone={
                            l.status === "uguale"
                              ? "ok"
                              : l.status === "in_aumento"
                                ? "warn"
                                : "info"
                          }
                        >
                          {l.status === "uguale"
                            ? "Uguale"
                            : l.status === "in_aumento"
                              ? "In aumento"
                              : "In diminuzione"}
                        </Badge>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {q.data.computed_at && (
            <p className="cx-note">Calcolato il {formatDateTime(q.data.computed_at)}.</p>
          )}
        </>
      )}
    </section>
  );
}

function ReceiptDialog({
  sid,
  o,
  onClose,
  onDone,
}: {
  sid: number;
  o: Order;
  onClose: () => void;
  onDone: () => void;
}) {
  const remaining = (l: OrderLine) => Math.max(Number(l.packs) - Number(l.received_packs), 0);
  const [vals, setVals] = useState<Record<number, string>>(
    Object.fromEntries(o.lines.map((l) => [l.id, decimalToInput(String(remaining(l)))])),
  );
  const [when, setWhen] = useState(() => {
    const d = new Date();
    d.setMinutes(d.getMinutes() - d.getTimezoneOffset());
    return d.toISOString().slice(0, 16);
  });
  const [note, setNote] = useState("");
  const act = useIdempotentAction((key) =>
    api.receive(
      sid,
      o.id,
      {
        received_at: new Date(when).toISOString(),
        note,
        lines: o.lines
          .map((l) => ({ order_line: l.id, packs_received: parseDecimal(vals[l.id]) ?? "0" }))
          .filter((l) => Number(l.packs_received) > 0),
      },
      key,
    ),
  );
  const anyInvalid = o.lines.some(
    (l) => vals[l.id]?.trim() !== "" && parseDecimal(vals[l.id]) === null,
  );
  const anyQty = o.lines.some((l) => Number(parseDecimal(vals[l.id]) ?? 0) > 0);
  const submit = async () => {
    const r = await act.run();
    if (r.ok) onDone();
  };
  return (
    <Dialog
      title="Registra ricezione"
      wide
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose} disabled={act.busy}>
            Annulla
          </Button>
          <Button
            variant="primary"
            busy={act.busy}
            disabled={anyInvalid || !anyQty}
            onClick={() => void submit()}
          >
            Registra ricezione
          </Button>
        </>
      }
    >
      <div className="stack">
        <p className="muted">
          Inserisci le confezioni arrivate per ogni riga. Puoi registrare una ricezione parziale: il
          resto resta da ricevere.
        </p>
        {act.error != null && (
          <Banner tone="err" role="alert">
            {errorMessage(act.error)}{" "}
            {act.currentKey() ? "Puoi riprovare senza creare duplicati." : ""}
          </Banner>
        )}
        <TextField
          label="Data e ora di ricezione"
          type="datetime-local"
          value={when}
          onChange={(e) => setWhen(e.target.value)}
          error={fieldError(act.error, "received_at")}
        />
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>Articolo</th>
                <th>Ordinate</th>
                <th>Già ricevute</th>
                <th>Arrivate ora</th>
              </tr>
            </thead>
            <tbody>
              {o.lines.map((l) => (
                <tr key={l.id}>
                  <td>{lineName(l)}</td>
                  <td>{formatNumber(l.packs)}</td>
                  <td>{formatNumber(l.received_packs)}</td>
                  <td>
                    <DecimalField
                      label={`Ricevute ora: ${lineName(l)}`}
                      value={vals[l.id] ?? ""}
                      onChange={(v) => setVals({ ...vals, [l.id]: v })}
                      className="cell-field"
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <TextAreaField
          label="Note (facoltative)"
          value={note}
          onChange={(e) => setNote(e.target.value)}
        />
      </div>
    </Dialog>
  );
}

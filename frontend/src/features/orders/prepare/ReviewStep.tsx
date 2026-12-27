import { useEffect, useState, type RefObject } from "react";
import { ChevronDown } from "lucide-react";
import { Link } from "react-router-dom";
import { orders as api } from "../../../api/resources";
import { errorMessage } from "../../../api/client";
import type { HandLine, Order, OrderLine, Supplier } from "../../../api/types";
import { SwipeRow } from "../../../components/Swipe";
import { WizardNotice } from "../../../components/Wizard";
import { Badge, Banner, Button } from "../../../components/ui";
import { useProducts, useSuppliers } from "../../../hooks/queries";
import { useDirtyFlag, useSave } from "../../../hooks/save";
import { formatDateShort } from "../../../lib/dates";
import { formatMoney, formatNumber, parseDecimal } from "../../../lib/decimal";
import { normalizeWarning } from "../../../lib/labels";
import { packText, packsText } from "../../../lib/packs";
import { plural } from "../../../lib/plural";
import { supplierNumber } from "../../../lib/whatsapp";
import { WarningList } from "../../plan/WarningList";
import { stepFor } from "../lineStep";
import { QtyStepper, useQtySaver } from "../QtyStepper";
import { useRefreshOrders } from "../sendHooks";
import { isEmptyDraft, type Draft, type SupplierRound } from "./logic";

/** Righe sullo schermo: per ognuna, come salvarla subito e sapere la quantità che il server ha. */
export type ShownLines = RefObject<Map<number, () => Promise<string>>>;

/** Punto a cui scorrere quando si passa al fornitore successivo. */
export const supplierAnchor = (supplier: number) => `pw-fornitore-${supplier}`;

const STATE_LABEL = {
  controllare: "Da controllare",
  inviare: "Confermato, da inviare",
  inviato: "Inviato",
  vuoto: "Niente da ordinare",
} as const;

interface StepProps {
  sid: number;
  draft: Draft;
  shown: ShownLines;
  /** Ricorda la quantità prima di «Togli», per «Rimetti». */
  onUndo: (lineId: number, packs: string) => void;
  /** Una quantità sta per essere salvata. */
  onEdit: () => void;
  /** Apre di nuovo l'invio per ordini già mandati. */
  onResend: (orders: Order[]) => void;
}

/** Passo 4: un fornitore alla volta, tutte le sue consegne insieme. − e + correggono la bozza vera, subito. */
export function ReviewStep({
  groups,
  openId,
  onOpen,
  ...props
}: StepProps & {
  groups: SupplierRound[];
  openId: number | null;
  onOpen: (supplier: number | null) => void;
}) {
  const suppliers = useSuppliers(props.sid);
  const { draft } = props;
  return (
    <>
      <HandLines
        lines={draft.removed}
        text="Quantità che avevi scritto a mano, tolte perché hai cambiato fornitore o detto che non servono:"
      />
      <HandLines
        lines={draft.leftovers}
        text="Quantità scritte a mano rimaste nelle bozze: i menu non le chiedono più. Controlla se servono:"
      />
      {groups.map((g) => (
        <SupplierSection
          key={g.supplier}
          {...props}
          group={g}
          supplier={suppliers.data?.find((s) => s.id === g.supplier)}
          open={g.supplier === openId}
          onToggle={() => onOpen(g.supplier === openId ? null : g.supplier)}
        />
      ))}
      {draft.notOrdered.length > 0 && (
        <section className="pw-group" aria-label="Non ordinati">
          <h2 className="pw-cat">Non ordinati</h2>
          <ul className="pw-list">
            {draft.notOrdered.map((n) => (
              <li key={`${n.name}-${n.reason}`} className="pw-row pw-item">
                <span className="pw-name">{n.name}</span>
                <span className="pw-sub">{n.reason}</span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </>
  );
}

function HandLines({ lines, text }: { lines: HandLine[]; text: string }) {
  if (lines.length === 0) return null;
  return (
    <WizardNotice>
      {text}{" "}
      <strong>
        {lines
          .map(
            (l) =>
              `${l.description} (${formatNumber(l.packs)} × ${l.purchase_unit_label || "confezione"}, ${l.supplier_name}, ${formatDateShort(l.delivery_date)})`,
          )
          .join("; ")}
      </strong>
      .
    </WizardNotice>
  );
}

function SupplierSection({
  group: g,
  supplier,
  open,
  onToggle,
  ...props
}: StepProps & {
  group: SupplierRound;
  supplier: Supplier | undefined;
  open: boolean;
  onToggle: () => void;
}) {
  const { sid } = props;
  const panel = `${supplierAnchor(g.supplier)}-corpo`;
  const products = useProducts(sid, { supplier: g.supplier }, open);
  const noNumber = supplier !== undefined && supplierNumber(supplier) === null;
  const meta = [
    plural(g.orders.length, "consegna", "consegne"),
    plural(g.lines, "riga", "righe"),
    ...(g.total === null ? [] : [`${formatMoney(g.total)}${g.complete ? "" : " (parziale)"}`]),
  ];
  return (
    <section
      id={supplierAnchor(g.supplier)}
      className={`pw-sup is-${g.state}${open ? " is-open" : ""}`}
      aria-label={g.name}
    >
      <h2 className="pw-sup-h">
        <button type="button" aria-expanded={open} aria-controls={panel} onClick={onToggle}>
          <span className="pw-sup-t">
            <span className="pw-sup-name">{g.name}</span>
            <span className="pw-sub">{meta.join(" · ")}</span>
            {noNumber && g.pending.length > 0 && (
              <span className="pw-sub">Manca il numero WhatsApp</span>
            )}
          </span>
          <span className="pw-sup-state">{STATE_LABEL[g.state]}</span>
          <ChevronDown size={20} aria-hidden="true" />
        </button>
      </h2>
      {open && (
        <div id={panel}>
          {g.orders.map((o) => (
            <Delivery
              key={o.id}
              {...props}
              order={o}
              steps={new Map((products.data ?? []).map((p) => [p.id, stepFor(p)]))}
            />
          ))}
          <SectionActions sid={sid} group={g} onResend={props.onResend} />
        </div>
      )}
    </section>
  );
}

function Delivery({
  sid,
  order: o,
  steps,
  draft,
  shown,
  onUndo,
  onEdit,
}: Omit<StepProps, "onResend"> & { order: Order; steps: Map<number, number> }) {
  const canEdit = o.status === "bozza";
  return (
    <section className="pw-delivery" aria-label={`Consegna ${formatDateShort(o.delivery_date)}`}>
      <h3 className="pw-delivery-h">
        <span>Consegna {formatDateShort(o.delivery_date)}</span>
        {o.deadline_passed && o.status === "bozza" && <Badge tone="err">termine passato</Badge>}
        <Link className="pw-link" to={`/s/${sid}/ordini/${o.id}`}>
          {canEdit ? "Aggiungi o annota" : "Apri"}
        </Link>
      </h3>
      {o.notes && <p className="pw-hint">Nota per il fornitore: {o.notes}</p>}
      {canEdit && (
        <WarningList
          inline
          // il termine passato è già scritto accanto alla data
          warnings={o.warnings.filter((w) => normalizeWarning(w).code !== "deadline_passed")}
        />
      )}
      <ul className="pw-list">
        {o.lines
          .filter((l) => canEdit || Number(l.packs) > 0)
          .map((l) =>
            canEdit ? (
              <EditableLine
                key={l.id}
                sid={sid}
                order={o}
                line={l}
                step={(l.product !== null && steps.get(l.product)) || 1}
                before={draft.undo[String(l.id)]}
                shown={shown}
                onUndo={onUndo}
                onEdit={onEdit}
              />
            ) : (
              <li key={l.id} className="pw-row pw-item">
                <LineText line={l} />
                <span className="pw-qty">{packsText(l.packs, l)}</span>
              </li>
            ),
          )}
      </ul>
    </section>
  );
}

function LineText({ line: l, children }: { line: OrderLine; children?: React.ReactNode }) {
  const unit = packText(l);
  return (
    <span className="pw-item-t">
      <span className="pw-name">{l.description || "(articolo)"}</span>
      <span className="pw-sub">
        {unit}
        {l.is_manual_line && " · aggiunta a mano"}
        {l.notes && ` · ${l.notes}`}
        {children}
      </span>
    </span>
  );
}

function EditableLine({
  sid,
  order,
  line: l,
  step,
  before,
  shown,
  onUndo,
  onEdit,
}: {
  sid: number;
  order: Order;
  line: OrderLine;
  step: number;
  before: string | undefined;
  shown: ShownLines;
  onUndo: (lineId: number, packs: string) => void;
  /** Una quantità sta per essere salvata. */
  onEdit: () => void;
}) {
  const { save } = useSave();
  const refresh = useRefreshOrders(sid);
  const name = l.description || "(articolo)";
  const qty = useQtySaver({
    serverValue: l.packs,
    step,
    save: async (value) => {
      onEdit();
      const r = await save(() => api.updateLine(sid, order.id, l.id, { packs: value }));
      return r.ok ? { ok: true } : { ok: false, error: r.error };
    },
    onSettled: () => refresh(),
  });
  useDirtyFlag(`giro-${l.id}`, qty.dirty);
  const { settle } = qty;
  useEffect(() => {
    const lines = shown.current;
    lines?.set(l.id, async () => {
      try {
        return await settle();
      } catch (e) {
        throw new Error(`${name}: quantità non salvata. ${errorMessage(e)}`, { cause: e });
      }
    });
    return () => {
      lines?.delete(l.id);
    };
  }, [shown, l.id, settle, name]);

  const value = parseDecimal(qty.text) ?? l.packs;
  const off = Number(value) === 0;
  const calculated = l.calculated_packs;
  const back = [before, calculated].find((q) => q !== undefined && q !== null && Number(q) > 0);
  const toggle = () => {
    if (off) qty.set(back ?? String(step));
    else {
      onUndo(l.id, value);
      qty.set("0");
    }
  };
  const label = off ? "Rimetti" : "Togli";
  return (
    <li className={`pw-row${off ? " is-off" : ""}`}>
      <SwipeRow left={{ label, onTrigger: toggle }}>
        <div className="pw-line">
          <LineText line={l}>
            {!off &&
              l.manual_override &&
              calculated !== null &&
              Number(calculated) !== Number(value) &&
              ` · calcolate ${formatNumber(calculated)}`}
          </LineText>
          <QtyStepper
            name={name}
            text={qty.text}
            setText={qty.setText}
            bump={qty.bump}
            commit={qty.commit}
            atZero={off}
          />
          <button
            type="button"
            className="pw-link"
            aria-label={`${label}: ${name}`}
            onClick={toggle}
          >
            {label}
          </button>
          {(qty.error != null || qty.invalid) && (
            <p className="field-error pw-line-err" role="alert">
              {qty.invalid ? (
                "Scrivi un numero, per esempio 2 o 1,5."
              ) : (
                <>
                  Non salvato. {errorMessage(qty.error)}{" "}
                  <button type="button" className="link-btn" onClick={() => qty.set(value)}>
                    Riprova
                  </button>
                </>
              )}
            </p>
          )}
        </div>
      </SwipeRow>
    </li>
  );
}

/** Ripensamenti, sempre possibili finché non è arrivato nulla: modificare un confermato, «Non l'ho inviato». */
function SectionActions({
  sid,
  group: g,
  onResend,
}: {
  sid: number;
  group: SupplierRound;
  onResend: (orders: Order[]) => void;
}) {
  const { save } = useSave();
  const refresh = useRefreshOrders(sid);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const confirmed = g.orders.filter((o) => o.status === "confermato");
  const sent = g.orders.filter((o) => o.status === "inviato");
  const again = g.orders.filter((o) => o.status !== "bozza" && o.status !== "confermato");
  const move = async (to: "bozza" | "confermato", list: Order[]) => {
    setBusy(true);
    setError(null);
    const r = await save(() =>
      api.transitionMany(sid, {
        to,
        orders: list.map((o) => ({ id: o.id, row_version: o.row_version })),
      }),
    );
    setBusy(false);
    if (r.ok) for (const o of r.data.orders) refresh(o);
    else {
      setError(r.error);
      refresh();
    }
  };
  if (confirmed.length + again.length === 0)
    return g.orders.every(isEmptyDraft) ? (
      <p className="pw-hint">Hai tolto tutto: a {g.name} non si manda niente.</p>
    ) : null;
  return (
    <div className="pw-actions">
      {confirmed.length > 0 && (
        <Button size="md" busy={busy} onClick={() => void move("bozza", confirmed)}>
          Modifica le quantità
        </Button>
      )}
      {sent.length > 0 && (
        <Button size="md" busy={busy} onClick={() => void move("confermato", sent)}>
          Non l&apos;ho inviato
        </Button>
      )}
      {again.length > 0 && (
        <Button size="md" onClick={() => onResend(again)}>
          Manda di nuovo
        </Button>
      )}
      {error !== null && (
        <Banner tone="err" role="alert">
          {errorMessage(error)}
        </Banner>
      )}
    </div>
  );
}

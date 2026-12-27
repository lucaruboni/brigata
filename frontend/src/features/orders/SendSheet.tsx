import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { BookUser, FileText, MessageCircle } from "lucide-react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { orders as api, suppliers as suppliersApi } from "../../api/resources";
import type { Order, Supplier } from "../../api/types";
import { ApiError, errorMessage } from "../../api/client";
import { Dialog } from "../../components/Dialog";
import { Banner, Button, Spinner, TextField } from "../../components/ui";
import { useStructure } from "../../hooks/auth";
import { keys, useSuppliers } from "../../hooks/queries";
import { useSave } from "../../hooks/save";
import { canPickContact, pickContactNumbers } from "../../lib/contacts";
import { formatDateShort } from "../../lib/dates";
import { haptic } from "../../lib/haptics";
import { browserDownload, canShareFile, fetchPdf } from "../../lib/orderPdf";
import { plural } from "../../lib/plural";
import {
  displayNumber,
  isItalianLandline,
  supplierNumber,
  whatsappNumber,
  whatsappUrl,
} from "../../lib/whatsapp";
import { shareMeta, useRefreshOrders, useShare } from "./sendHooks";
import { matchesScreen, settleShown } from "./shownLines";
import "../../styles/send-sheet.css";

type Channel = "WhatsApp" | "PDF";

/** Attesa prima della domanda se la pagina non passa in secondo piano (es. WhatsApp in un'altra finestra). */
export const ASK_DELAY_MS = 2000;

// «Hai inviato?» sopravvive alla chiusura dell'app: il telefono può ricaricare la pagina mentre si è in WhatsApp
const askKey = (sid: number, orders: Order[]) =>
  `brigata.invio.${sid}.${orders.map((o) => o.id).join("-")}`;
// dopo mezza giornata non si chiede più appena aperto il foglio: un «sì» per riflesso segnerebbe il falso
const ASK_FOR_MS = 12 * 3600 * 1000;
function readAsk(key: string): Channel | null {
  try {
    const [channel, at] = (localStorage.getItem(key) ?? "").split("|");
    if (!at || Date.now() - Number(at) > ASK_FOR_MS) return null;
    return channel === "WhatsApp" || channel === "PDF" ? channel : null;
  } catch {
    return null;
  }
}
function writeAsk(key: string, value: Channel | null) {
  try {
    if (value) localStorage.setItem(key, `${value}|${Date.now()}`);
    else localStorage.removeItem(key);
  } catch {
    /* archivio non disponibile: la domanda resta solo in questa pagina */
  }
}

/** La richiesta può essere arrivata anche se la risposta no. */
const isUncertain = (e: unknown) =>
  e instanceof ApiError && (e.kind === "network" || e.kind === "server");

/**
 * Invio degli ordini di **un** fornitore (tutte le consegne passate): un solo messaggio WhatsApp già
 * scritto nella sua chat, oppure un solo PDF. Le bozze si confermano all'apertura, così aprire WhatsApp o
 * la condivisione è un tocco pulito.
 *
 * Brigata prepara tutto ma non manda nulla: «invia» lo preme la persona, e solo lei segna «Inviato».
 */
export function SendSheet({
  sid,
  orders,
  onClose,
  onChanged,
  onSent,
}: {
  sid: number;
  orders: Order[];
  onClose: () => void;
  /** Ordini cambiati di stato (confermati o segnati inviati). */
  onChanged?: (updated: Order[]) => void;
  /** La persona ha risposto «Sì, inviato» e il server l'ha registrato (il foglio si chiude da solo). */
  onSent?: () => void;
}) {
  const { canWrite } = useStructure();
  const { save } = useSave();
  const refresh = useRefreshOrders(sid);
  const suppliers = useSuppliers(sid);
  const name = orders[0].supplier_name;
  const supplier = suppliers.data?.find((s) => s.id === orders[0].supplier) ?? null;
  const number = supplier ? supplierNumber(supplier) : null;

  // ordini pronti da mandare (null = conferma ancora da fare o in corso)
  const [ready, setReady] = useState<Order[] | null>(() =>
    orders.every((o) => o.status !== "bozza") ? orders : null,
  );
  const [confirmError, setConfirmError] = useState<unknown>(null);
  const changed = useRef(onChanged);
  useEffect(() => {
    changed.current = onChanged;
  });

  const confirm = useCallback(async () => {
    setConfirmError(null);
    let fresh: Order[];
    try {
      // salvataggi finiti e ordini riletti: si confermano solo le quantità che si stavano guardando. Rileggere
      // serve anche dopo un errore di rete: la conferma può essere passata lo stesso
      const quantities = await settleShown(orders);
      fresh = await api.list(sid, { ids: orders.map((o) => o.id).join(",") });
      if (!matchesScreen(fresh, orders, quantities))
        throw new ApiError({ kind: "conflict", status: 409, detail: "" });
    } catch (e) {
      setConfirmError(e);
      return;
    }
    const drafts = fresh.filter((o) => o.status === "bozza");
    const already = fresh.filter((o) => o.status === "confermato");
    if (drafts.length === 0) {
      setReady(already);
      changed.current?.(already);
      return;
    }
    const r = await save(() =>
      api.transitionMany(sid, {
        to: "confermato",
        drop_zero_lines: true,
        orders: drafts.map((o) => ({ id: o.id, row_version: o.row_version })),
      }),
    );
    if (!r.ok) {
      setConfirmError(r.error);
      return;
    }
    const all = [...already, ...r.data.orders].sort((a, b) =>
      a.delivery_date.localeCompare(b.delivery_date),
    );
    setReady(all);
    changed.current?.(all);
  }, [orders, save, sid]);
  const started = useRef(false);
  useEffect(() => {
    if (started.current || ready) return;
    started.current = true;
    void confirm();
  }, [confirm, ready]);

  // comunque si chiuda (✕, «indietro» del telefono, errore di rete) gli elenchi sotto si rileggono
  const refreshRef = useRef(refresh);
  useEffect(() => {
    refreshRef.current = refresh;
  });
  useEffect(() => () => refreshRef.current(), []);
  const conflict = confirmError instanceof ApiError && confirmError.kind === "conflict";

  return (
    <Dialog title={name} onClose={onClose}>
      <div className="stack send-sheet">
        <p className="send-what">
          {plural(orders.length, "consegna", "consegne")}:{" "}
          {orders.map((o) => formatDateShort(o.delivery_date)).join(", ")}
        </p>
        {orders.some((o) => o.deadline_passed) && (
          <Banner tone="warn">
            Il termine d&apos;ordine è già passato: senti il fornitore prima di contarci.
          </Banner>
        )}
        {confirmError !== null && (
          <Banner tone="err" role="alert">
            {conflict ? (
              <>Qualcuno ha cambiato questo ordine. Ricontrolla le quantità.</>
            ) : (
              <>
                {errorMessage(confirmError)}{" "}
                {isUncertain(confirmError)
                  ? "Non è partito niente, ma non so se la conferma è passata: riprova per ricontrollare."
                  : "L'ordine è ancora una bozza: non è partito niente."}
              </>
            )}
            <div className="send-btns">
              {conflict ? (
                <Button variant="primary" onClick={onClose}>
                  Ricarica
                </Button>
              ) : (
                <Button variant="primary" onClick={() => void confirm()}>
                  Riprova
                </Button>
              )}
            </div>
          </Banner>
        )}
        {suppliers.isError && (
          <Banner tone="err" role="alert">
            {errorMessage(suppliers.error)}{" "}
            <button type="button" className="link-btn" onClick={() => void suppliers.refetch()}>
              Riprova
            </button>
          </Banner>
        )}
        {ready?.length === 0 ? (
          <Banner tone="info">
            Tutte le quantità sono a zero: non c&apos;è niente da mandare a {name}.
          </Banner>
        ) : suppliers.isLoading ? (
          <Spinner label="Cerco il numero del fornitore…" />
        ) : (
          supplier && (
            <Channels
              sid={sid}
              supplier={supplier}
              number={number}
              ready={ready}
              waiting={ready === null && confirmError === null}
              canMark={canWrite && (ready ?? []).some((o) => o.status === "confermato")}
              onSent={(updated) => {
                onChanged?.(updated);
                onClose();
                onSent?.();
              }}
              onReload={onClose}
            />
          )
        )}
      </div>
    </Dialog>
  );
}

function Channels({
  sid,
  supplier,
  number,
  ready,
  waiting,
  canMark,
  onSent,
  onReload,
}: {
  sid: number;
  supplier: Supplier;
  number: string | null;
  ready: Order[] | null;
  waiting: boolean;
  canMark: boolean;
  onSent: (updated: Order[]) => void;
  onReload: () => void;
}) {
  const { canWrite } = useStructure();
  const { save } = useSave();
  const share = useShare();
  const [editing, setEditing] = useState(false);
  const [asked, setAsked] = useState<Channel | null>(null);
  const [marking, setMarking] = useState(false);
  /** Il telefono ha rifiutato la condivisione: resta la strada del file scaricato. */
  const [blocked, setBlocked] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const question = useRef<HTMLParagraphElement>(null);

  const ids = useMemo(() => (ready ?? []).map((o) => o.id), [ready]);
  const versions = (ready ?? []).map((o) => `${o.id}.${o.row_version}`).join("-");
  // testo e PDF pronti prima del tocco: dopo un'attesa di rete alcuni telefoni bloccano l'apertura
  const text = useQuery({
    queryKey: ["s", sid, "orders-message", versions],
    queryFn: () => api.message(sid, ids),
    enabled: ids.length > 0,
    gcTime: 0,
  });
  const pdfUrl = api.pdfBatchUrl(sid, { ids });
  const pdf = useQuery({
    queryKey: ["s", sid, "orders-pdf-file", versions],
    queryFn: () => fetchPdf(pdfUrl, `ordine-${ids[0]}.pdf`),
    enabled: ids.length > 0,
    gcTime: 0,
    retry: false,
  });

  const key = ready ? askKey(sid, ready) : null;
  useEffect(() => {
    if (key && canMark) setAsked(readAsk(key));
  }, [key, canMark]);
  useEffect(() => {
    if (asked) question.current?.focus();
  }, [asked]);

  // la domanda compare al ritorno da WhatsApp (o dopo un attimo): un doppio tocco non può rispondere «sì»
  const cleanup = useRef<(() => void) | null>(null);
  useEffect(() => () => cleanup.current?.(), []);
  const askLater = (channel: Channel) => {
    if (!key || !canMark) return;
    writeAsk(key, channel);
    cleanup.current?.();
    const show = () => {
      cleanup.current?.();
      setAsked(channel);
    };
    const onVisible = () => {
      if (document.visibilityState === "visible") show();
    };
    const timer = window.setTimeout(show, ASK_DELAY_MS);
    document.addEventListener("visibilitychange", onVisible);
    cleanup.current = () => {
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisible);
      cleanup.current = null;
    };
  };

  const sharesFiles = pdf.data ? canShareFile(pdf.data) : false;
  const sendPdf = async () => {
    if (!ready) return;
    const outcome = await share.run(
      pdfUrl,
      `ordine-${ids[0]}.pdf`,
      shareMeta(ready),
      undefined,
      pdf.data,
    );
    setBlocked(outcome === "blocked");
    if (outcome === "shared" || outcome === "downloaded") askPdf();
  };
  const askPdf = () => {
    if (!key || !canMark) return;
    writeAsk(key, "PDF");
    setAsked("PDF");
  };

  const markSent = async () => {
    if (!ready || !key) return;
    setMarking(true);
    setError(null);
    const r = await save(() =>
      api.transitionMany(sid, {
        to: "inviato",
        sent_note: asked ?? "",
        orders: ready
          .filter((o) => o.status === "confermato")
          .map((o) => ({ id: o.id, row_version: o.row_version })),
      }),
    );
    setMarking(false);
    if (!r.ok) {
      setError(r.error);
      return;
    }
    writeAsk(key, null);
    haptic("success");
    onSent(r.data.orders);
  };
  const conflict = error instanceof ApiError && error.kind === "conflict";

  const asksNumber = canWrite && (editing || number === null);
  const link = (label: string, primary: boolean, to: string | null) =>
    text.data ? (
      <a
        className={`btn btn-lg btn-block ${primary ? "btn-primary" : "btn-secondary"}`}
        href={whatsappUrl(to, text.data.text)}
        target="_blank"
        rel="noopener noreferrer"
        onClick={() => askLater("WhatsApp")}
      >
        <MessageCircle size={20} strokeWidth={2.25} aria-hidden="true" />
        {label}
      </a>
    ) : (
      <Button size="lg" block busy={waiting || text.isLoading} disabled>
        {waiting || text.isLoading ? "Preparo il messaggio…" : label}
      </Button>
    );

  return (
    <>
      {asked && canMark && (
        <div
          className="send-ask"
          role="group"
          aria-label={`Hai inviato l'ordine a ${supplier.name}?`}
        >
          <p ref={question} tabIndex={-1}>
            <strong>Hai inviato l&apos;ordine a {supplier.name}?</strong>
          </p>
          {error !== null && (
            <Banner tone="err" role="alert">
              {conflict
                ? "Qualcuno ha cambiato questo ordine."
                : `Non ho potuto segnarlo come inviato. ${errorMessage(error)}`}
            </Banner>
          )}
          <div className="send-btns">
            <Button
              size="lg"
              disabled={marking}
              onClick={() => {
                if (key) writeAsk(key, null);
                setAsked(null);
              }}
            >
              Non ancora
            </Button>
            {conflict ? (
              <Button size="lg" variant="primary" onClick={onReload}>
                Ricarica
              </Button>
            ) : (
              <Button size="lg" variant="primary" busy={marking} onClick={() => void markSent()}>
                Sì, inviato
              </Button>
            )}
          </div>
        </div>
      )}

      {asksNumber ? (
        <NumberForm
          sid={sid}
          supplier={supplier}
          onSaved={() => setEditing(false)}
          onCancel={editing && number !== null ? () => setEditing(false) : undefined}
        />
      ) : (
        number !== null && (
          <p className="send-number">
            <span>
              Si apre la chat di <strong>{displayNumber(number)}</strong>
            </span>
            {canWrite && (
              <button type="button" className="link-btn" onClick={() => setEditing(true)}>
                Cambia
              </button>
            )}
          </p>
        )
      )}

      {text.isError && (
        <Banner tone="err" role="alert">
          {errorMessage(text.error)}{" "}
          <button type="button" className="link-btn" onClick={() => void text.refetch()}>
            Riprova
          </button>
        </Banner>
      )}
      {(ready || waiting) && (
        <>
          <div>
            {asksNumber || number === null
              ? link("Scegli il contatto in WhatsApp", !canWrite && !asked, null)
              : link(asked ? "Apri di nuovo WhatsApp" : "Apri WhatsApp", !asked, number)}
            <p className="field-hint">L&apos;ordine è già scritto: in WhatsApp premi solo invia.</p>
          </div>
          <div>
            <Button
              size="lg"
              block
              icon={FileText}
              busy={share.busy}
              disabled={!ready || pdf.isLoading}
              onClick={() => void sendPdf()}
            >
              {waiting || pdf.isLoading
                ? "Preparo il PDF…"
                : sharesFiles
                  ? "Manda il PDF"
                  : "Scarica il PDF"}
            </Button>
            <p className="field-hint">
              {sharesFiles
                ? "Scegli tu WhatsApp e il contatto."
                : "Poi allegalo in WhatsApp o nella mail."}
            </p>
            {share.error && (
              <p className="field-error send-error" role="alert">
                {share.error}{" "}
                {blocked && pdf.data && (
                  <button
                    type="button"
                    className="link-btn"
                    onClick={() => {
                      browserDownload(pdf.data);
                      askPdf();
                    }}
                  >
                    Scarica il PDF
                  </button>
                )}
              </p>
            )}
          </div>
        </>
      )}
      {text.data && (
        <details className="send-preview">
          <summary>Leggi il messaggio</summary>
          <pre>{text.data.text}</pre>
        </details>
      )}
    </>
  );
}

/** Numero mancante o da cambiare: si chiede qui, una volta, e resta nella scheda del fornitore. */
function NumberForm({
  sid,
  supplier,
  onSaved,
  onCancel,
}: {
  sid: number;
  supplier: Supplier;
  onSaved: () => void;
  onCancel?: () => void;
}) {
  const qc = useQueryClient();
  const { save } = useSave();
  const [value, setValue] = useState(supplier.whatsapp);
  const [found, setFound] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const number = whatsappNumber(value);
  const landline = whatsappNumber(supplier.phone);

  const submit = async () => {
    if (number === null) {
      setError("Non sembra un numero: scrivilo intero, per esempio 333 1234567.");
      return;
    }
    setBusy(true);
    setError(null);
    const r = await save(() =>
      suppliersApi.update(sid, supplier.id, {
        whatsapp: value.trim(),
        row_version: supplier.row_version,
      }),
    );
    setBusy(false);
    if (!r.ok) {
      setError(errorMessage(r.error));
      void qc.invalidateQueries({ queryKey: keys.suppliers(sid) });
      return;
    }
    qc.setQueryData<Supplier[]>(keys.suppliers(sid), (old) =>
      old?.map((s) => (s.id === r.data.id ? r.data : s)),
    );
    onSaved();
  };

  const pick = async () => {
    const { numbers, problem } = await pickContactNumbers();
    setError(problem);
    if (numbers.length === 1) setValue(numbers[0]);
    setFound(numbers.length > 1 ? numbers : []);
  };

  return (
    <form
      className="send-form"
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      <TextField
        label={`Numero WhatsApp di ${supplier.name}`}
        type="tel"
        inputMode="tel"
        autoComplete="off"
        enterKeyHint="done"
        placeholder="333 1234567"
        value={value}
        onChange={(e) => {
          setValue(e.target.value);
          setError(null);
        }}
        error={error ?? undefined}
        hint={
          number
            ? `Si aprirà la chat di ${displayNumber(number)}`
            : landline && isItalianLandline(landline)
              ? `Nella scheda c'è il fisso ${supplier.phone}: scrivi qui il numero con WhatsApp.`
              : "Lo scrivi una volta sola: resta nella scheda del fornitore."
        }
      />
      {found.length > 1 && (
        <div className="send-found" role="group" aria-label="Numeri del contatto">
          {found.map((n) => (
            <button
              key={n}
              type="button"
              className="pill"
              onClick={() => {
                setValue(n);
                setFound([]);
              }}
            >
              {n}
            </button>
          ))}
        </div>
      )}
      <div className="send-btns">
        {onCancel && (
          <Button size="lg" onClick={onCancel} disabled={busy}>
            Annulla
          </Button>
        )}
        {canPickContact() && (
          <Button size="lg" icon={BookUser} onClick={() => void pick()} disabled={busy}>
            Dalla rubrica
          </Button>
        )}
        <Button type="submit" size="lg" variant="primary" busy={busy}>
          Salva il numero
        </Button>
      </div>
    </form>
  );
}

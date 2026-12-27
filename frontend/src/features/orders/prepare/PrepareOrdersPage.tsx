import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { plan as planApi } from "../../../api/resources";
import { errorMessage } from "../../../api/client";
import type { GenerateOrdersResult, ShoppingList } from "../../../api/types";
import {
  BackLink,
  Banner,
  Button,
  ErrorBox,
  PageHeader,
  Spinner,
  TextField,
} from "../../../components/ui";
import { useStructure } from "../../../hooks/auth";
import { keys } from "../../../hooks/queries";
import { formatDateShort, isISODate, todayISO } from "../../../lib/dates";
import { useIdempotentAction } from "../../../lib/idempotency";
import { plural } from "../../../lib/plural";
import { BatchPdfButton } from "../OrderSend";
import { ListStep } from "./ListStep";
import { SummaryStep } from "./SummaryStep";
import { SuppliersStep } from "./SuppliersStep";
import {
  STEPS,
  buildPayload,
  clearDraft,
  freshDraft,
  hasProgress,
  loadDraft,
  periodError,
  quickRanges,
  saveDraft,
  unresolvedItems,
  type Draft,
  type StepId,
} from "./logic";
import "./prepare.css";

/** «Prepara gli ordini»: periodo → cosa comprare → da chi → riepilogo → bozze create. Un passo per schermata. */
export function PrepareOrdersPage() {
  const { sid, canWrite } = useStructure();
  const qc = useQueryClient();
  const today = todayISO();
  const saved = useMemo(() => loadDraft(sid), [sid]);
  // `?dal=&al=` (da Pianifica → «Da ordinare»): periodo iniziale di una preparazione nuova
  const [sp] = useSearchParams();
  const qFrom = sp.get("dal");
  const qTo = sp.get("al");
  const urlPeriod =
    isISODate(qFrom) && isISODate(qTo) && qFrom <= qTo ? { from: qFrom, to: qTo } : null;
  const [draft, setDraft] = useState<Draft>(() =>
    saved && hasProgress(saved) ? saved : { ...freshDraft(today), ...(urlPeriod ?? {}) },
  );
  // bozza salvata con dei progressi: prima si chiede «Riprendi» o «Ricomincia»
  const [asking, setAsking] = useState(saved !== null && hasProgress(saved));
  const [done, setDone] = useState<GenerateOrdersResult | null>(null);
  const [step, setStep] = useState<StepId>(() =>
    saved && hasProgress(saved) ? saved.step : "periodo",
  );
  const readOnly = !canWrite;
  const steps = readOnly ? STEPS.slice(0, 2) : STEPS;
  const pane = useRef<HTMLDivElement>(null);
  const firstRender = useRef(true);

  const update = (patch: Partial<Draft>) => setDraft((d) => ({ ...d, ...patch }));

  useEffect(() => {
    if (asking || done) return;
    saveDraft(sid, { ...draft, step: step === "fatto" ? "riepilogo" : step });
  }, [sid, draft, step, asking, done]);

  useEffect(() => {
    if (firstRender.current) {
      firstRender.current = false;
      return;
    }
    const h = pane.current?.querySelector<HTMLElement>(".pw-h");
    if (h) {
      h.setAttribute("tabindex", "-1");
      h.focus({ preventScroll: true });
    }
    pane.current?.scrollIntoView?.({ block: "start" });
  }, [step]);

  const error = periodError(draft.from, draft.to);
  const listQuery = useQuery({
    queryKey: ["s", sid, "shopping", draft.from, draft.to],
    queryFn: () => planApi.shoppingList(sid, draft.from, draft.to),
    enabled: !asking && !error && step !== "fatto",
    staleTime: 0,
    gcTime: 0,
  });
  const list = listQuery.data;
  const payload = useMemo(() => (list ? buildPayload(list.items, draft) : null), [list, draft]);
  const preview = useQuery({
    queryKey: ["s", sid, "plan-preview", JSON.stringify(payload)],
    queryFn: () => planApi.preview(sid, payload!),
    enabled: step === "riepilogo" && payload !== null && !readOnly,
    staleTime: 0,
    gcTime: 0,
  });
  const gen = useIdempotentAction((key) => planApi.generateOrders(sid, payload!, key));
  const [createError, setCreateError] = useState<string | null>(null);

  const unresolved = list ? unresolvedItems(list.items, draft) : [];
  const idx = steps.findIndex((s) => s.id === step);
  const prev = idx > 0 ? steps[idx - 1].id : null;
  const next = idx >= 0 && idx < steps.length - 1 ? steps[idx + 1].id : null;

  let blocker: string | null = null;
  if (step === "periodo") {
    if (error) blocker = error;
    else if (listQuery.isLoading) blocker = "Calcolo in corso…";
    else if (!list) blocker = "Non riesco a calcolare la lista: riprova.";
  } else if (step === "lista" && list && list.items.length === 0) {
    blocker = "Non c'è niente da comprare in questo periodo.";
  } else if (step === "fornitori" && unresolved.length > 0) {
    blocker = `${plural(unresolved.length, "voce senza fornitore", "voci senza fornitore")}.`;
  }
  const hasLines = (preview.data?.items ?? []).some((i) => i.orderable && Number(i.packs ?? 0) > 0);

  const create = async () => {
    setCreateError(null);
    const r = await gen.run();
    if (r.ok) {
      clearDraft(sid);
      void qc.invalidateQueries({ queryKey: keys.ordersAll(sid) });
      void qc.invalidateQueries({ queryKey: keys.planAll(sid) });
      void qc.invalidateQueries({ queryKey: ["s", sid, "ingredients"] });
      setDone(r.data);
      setStep("fatto");
    } else setCreateError(errorMessage(r.error));
  };

  const restart = () => {
    clearDraft(sid);
    setDone(null);
    setDraft({ ...freshDraft(today), ...(urlPeriod ?? {}) });
    setStep("periodo");
    setAsking(false);
  };

  const toggleExcluded = (id: number) =>
    update({
      excluded: draft.excluded.includes(id)
        ? draft.excluded.filter((x) => x !== id)
        : [...draft.excluded, id],
      outside: draft.outside.filter((x) => x !== id),
    });

  const outsideNames = list
    ? list.items
        .filter((i) => draft.outside.includes(i.ingredient_id))
        .map((i) => i.ingredient_name)
    : [];

  if (asking && saved)
    return (
      <div className="page cx pw">
        <BackLink to={`/s/${sid}/ordini`}>Ordini</BackLink>
        <PageHeader title="Prepara gli ordini" />
        <Banner tone="info" role="status">
          <p className="pw-resume-text">
            Hai una preparazione iniziata, dal {formatDateShort(saved.from)} al{" "}
            {formatDateShort(saved.to)}.
          </p>
          <div className="pw-actions">
            <Button
              variant="primary"
              onClick={() => {
                setAsking(false);
              }}
            >
              Riprendi
            </Button>
            <Button onClick={restart}>Ricomincia</Button>
          </div>
        </Banner>
      </div>
    );

  return (
    <div className="page cx pw">
      <BackLink to={`/s/${sid}/ordini`}>Ordini</BackLink>
      <PageHeader title="Prepara gli ordini" />
      <nav aria-label="Passi" className="pw-steps">
        <p className="pw-steps-now" aria-hidden="true">
          Passo {idx + 1} di {steps.length}: {steps[idx]?.label}
        </p>
        <ol>
          {steps.map((s, i) => {
            const reachable = !done && i < idx;
            return (
              <li
                key={s.id}
                aria-current={s.id === step ? "step" : undefined}
                className={i < idx ? "is-past" : ""}
              >
                {reachable ? (
                  <button type="button" onClick={() => setStep(s.id)}>
                    <span className="pw-n">{i + 1}</span>
                    <span className="pw-l">{s.label}</span>
                  </button>
                ) : (
                  <span className="pw-step-static">
                    <span className="pw-n">{i + 1}</span>
                    <span className="pw-l">{s.label}</span>
                  </span>
                )}
              </li>
            );
          })}
        </ol>
      </nav>
      {readOnly && (
        <Banner tone="info">
          Puoi vedere cosa comprare. Per creare le bozze serve un ruolo con permesso di modifica.
        </Banner>
      )}

      <div ref={pane}>
        {step === "periodo" && (
          <section aria-labelledby="pw-h-periodo" className="pw-pane">
            <h2 id="pw-h-periodo" className="pw-h">
              Per quali giorni?
            </h2>
            <div className="pw-quick" role="group" aria-label="Scelte rapide">
              {quickRanges(today).map((r) => (
                <button
                  key={r.id}
                  type="button"
                  className={`pill${draft.from === r.from && draft.to === r.to ? " on" : ""}`}
                  aria-pressed={draft.from === r.from && draft.to === r.to}
                  onClick={() => update({ from: r.from, to: r.to })}
                >
                  {r.label}
                </button>
              ))}
            </div>
            <div className="pw-dates">
              <TextField
                label="Dal"
                type="date"
                value={draft.from}
                onChange={(e) => update({ from: e.target.value })}
              />
              <TextField
                label="Al"
                type="date"
                value={draft.to}
                min={draft.from}
                onChange={(e) => update({ to: e.target.value })}
              />
            </div>
            {error && <Banner tone="err">{error}</Banner>}
            {!error && listQuery.isLoading && <Spinner label="Controllo i servizi del periodo…" />}
            {listQuery.isError && (
              <ErrorBox error={listQuery.error} onRetry={() => void listQuery.refetch()} />
            )}
            {list && !error && <Coverage list={list} sid={sid} />}
          </section>
        )}

        {step === "lista" && listQuery.isLoading && <Spinner label="Calcolo cosa comprare…" />}
        {step !== "periodo" && listQuery.isError && (
          <ErrorBox error={listQuery.error} onRetry={() => void listQuery.refetch()} />
        )}
        {step === "lista" && list && (
          <ListStep
            sid={sid}
            list={list}
            draft={draft}
            readOnly={readOnly}
            onToggleExcluded={toggleExcluded}
          />
        )}
        {step === "fornitori" && list && !readOnly && (
          <SuppliersStep
            list={list}
            draft={draft}
            readOnly={readOnly}
            onChoose={(ing, pid) =>
              update({
                choices: { ...draft.choices, [String(ing)]: pid },
                outside: draft.outside.filter((x) => x !== ing),
              })
            }
            onChooseMany={(choices) => update({ choices })}
            onOutside={(ing, out) =>
              update({
                outside: out ? [...draft.outside, ing] : draft.outside.filter((x) => x !== ing),
              })
            }
            onRemember={(remember) => update({ remember })}
          />
        )}
        {step === "riepilogo" && list && !readOnly && (
          <>
            <SummaryStep preview={preview} outsideNames={outsideNames} remember={draft.remember} />
            {createError && <Banner tone="err">{createError}</Banner>}
          </>
        )}
        {step === "fatto" && done && <DoneStep sid={sid} result={done} onRestart={restart} />}
      </div>

      {step !== "fatto" && (
        <div className="pw-footer" role="group" aria-label="Avanti e indietro">
          {blocker && (
            <p className="pw-blocker" role="status">
              {blocker}
            </p>
          )}
          <div className="pw-footer-btns">
            <Button size="lg" disabled={!prev} onClick={() => prev && setStep(prev)}>
              Indietro
            </Button>
            {step === "riepilogo" ? (
              <Button
                size="lg"
                variant="primary"
                busy={gen.busy}
                disabled={!hasLines || preview.isLoading || preview.isError}
                onClick={() => void create()}
              >
                Crea le bozze
              </Button>
            ) : (
              <Button
                size="lg"
                variant="primary"
                disabled={!next || blocker !== null}
                onClick={() => next && setStep(next)}
              >
                Avanti
              </Button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

function Coverage({ list, sid }: { list: ShoppingList; sid: number }) {
  const c = list.coverage;
  return (
    <div className="pw-cover" role="status">
      <p>
        <strong>{plural(c.services, "servizio", "servizi")}</strong> nel periodo
        {c.services > 0 &&
          `, ${plural(list.items.length + list.not_orderable.length, "ingrediente da comprare", "ingredienti da comprare")}`}
        .
      </p>
      {c.services === 0 && (
        <Banner tone="warn">
          Nessun servizio con piatti in questi giorni.{" "}
          <Link to={`/s/${sid}/pianifica`}>Vai a Pianifica</Link> per comporre il menu.
        </Banner>
      )}
      {c.without_covers > 0 && (
        <Banner tone="warn">
          {plural(c.without_covers, "servizio è senza coperti", "servizi sono senza coperti")}: le
          quantità saranno incomplete finché non li indichi in Pianifica.
        </Banner>
      )}
      {c.without_dishes > 0 && (
        <Banner tone="info">
          {plural(c.without_dishes, "servizio non ha piatti", "servizi non hanno piatti")}.
        </Banner>
      )}
    </div>
  );
}
function DoneStep({
  sid,
  result,
  onRestart,
}: {
  sid: number;
  result: GenerateOrdersResult;
  onRestart: () => void;
}) {
  return (
    <section aria-labelledby="pw-h-fatto" className="pw-pane">
      <h2 id="pw-h-fatto" className="pw-h">
        Bozze pronte
      </h2>
      <Banner tone="ok" role="status">
        Bozze create: {result.created} nuove, {result.updated} aggiornate. Nulla è stato inviato ai
        fornitori: controlla ogni ordine, ritocca le quantità e invialo tu.
      </Banner>
      <ul className="pw-list">
        {result.orders.map((o) => (
          <li key={o.id} className="pw-row">
            <Link className="pw-order" to={`/s/${sid}/ordini/${o.id}`}>
              <span className="pw-row-main">
                <span className="pw-name">{o.supplier_name}</span>
                <span className="pw-qty">{plural(o.lines.length, "riga", "righe")}</span>
              </span>
              <span className="pw-sub">
                consegna {formatDateShort(o.delivery_date)} · bozza n. {o.id}
              </span>
            </Link>
          </li>
        ))}
      </ul>
      <div className="pw-actions">
        <BatchPdfButton
          sid={sid}
          orders={result.orders}
          label="PDF di tutti gli ordini"
          size="md"
        />
        <Link className="btn btn-primary" to={`/s/${sid}/ordini`}>
          Vai agli ordini
        </Link>
        <Button onClick={onRestart}>Prepara altri ordini</Button>
      </div>
    </section>
  );
}

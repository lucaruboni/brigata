import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { orders as ordersApi, plan as planApi } from "../../../api/resources";
import { ApiError } from "../../../api/client";
import type { GenerateOrdersBody, Order } from "../../../api/types";
import { WizardShell, useWizardStep, type WizardAction } from "../../../components/Wizard";
import { ErrorBox, Spinner } from "../../../components/ui";
import { useToast } from "../../../components/Toast";
import { useStructure } from "../../../hooks/auth";
import { keys } from "../../../hooks/queries";
import { isISODate, todayISO } from "../../../lib/dates";
import { useIdempotentAction } from "../../../lib/idempotency";
import { plural } from "../../../lib/plural";
import { useSendSheet } from "../useSendSheet";
import { ListStep } from "./ListStep";
import { ChoiceRow, PeriodStep } from "./PeriodStep";
import { ReviewStep, supplierAnchor } from "./ReviewStep";
import { SuppliersStep, itemAnchor } from "./SuppliersStep";
import {
  activeItems,
  buildPayload,
  clearDraft,
  decisionKey,
  freshDraft,
  loadDraft,
  matchesScreen,
  nextPending,
  notOrderedItems,
  periodError,
  periodLabel,
  quickRanges,
  samePeriod,
  saveDraft,
  sentCount,
  supplierBlocks,
  supplierRounds,
  unresolvedItems,
  withPeriod,
  worthResuming,
  type Draft,
  type Period,
  type SupplierRound,
} from "./logic";
import "./prepare.css";

const TITLES = ["Per quali giorni?", "Cosa comprare", "Da chi compro", "Controlla e invia"];

function urlPeriodOf(params: URLSearchParams): Period | null {
  const from = params.get("dal");
  const to = params.get("al");
  return isISODate(from) && isISODate(to) && from <= to ? { from, to } : null;
}

/**
 * «Prepara gli ordini» in quattro passi: giorni → cosa comprare → da chi → controlla e invia.
 * Le bozze nascono entrando nell'ultimo passo e si correggono lì; l'invio lo fa sempre la persona.
 */
export function PrepareOrdersPage() {
  const { sid, canWrite } = useStructure();
  const today = todayISO();
  const [params, setParams] = useSearchParams();
  const [step, go] = useWizardStep(canWrite ? 4 : 2);
  // `?dal=&al=` (da Pianifica → «Da ordinare»): si parte dalla lista di quei giorni
  const asked = urlPeriodOf(params);
  const askedKey = asked && `${asked.from}|${asked.to}`;
  const [draft, setDraft] = useState<Draft>(() => loadDraft(sid) ?? freshDraft(today));
  // un lavoro a metà: prima si chiede se riprenderlo (`next` = l'altro periodo chiesto, se c'è)
  const [resume, setResume] = useState<{ next: Period | null } | null>(() =>
    !asked && step === 1 && worthResuming(draft, today) ? { next: null } : null,
  );

  const opened = useRef(false);
  useEffect(() => {
    if (askedKey) {
      const [from, to] = askedKey.split("|");
      const period = { from, to };
      const saved = loadDraft(sid);
      const busy = worthResuming(saved, today);
      if (busy && !samePeriod(saved, period)) {
        setDraft(saved);
        setResume({ next: period });
      } else {
        setDraft(busy ? saved : freshDraft(today, period));
        setResume(null);
      }
      const other = busy && !samePeriod(saved, period);
      setParams(
        (prev) => {
          const p = new URLSearchParams(prev);
          p.delete("dal");
          p.delete("al");
          if (other) p.delete("passo");
          else p.set("passo", "2");
          return p;
        },
        { replace: true },
      );
    } else if (!opened.current && step > 1 && loadDraft(sid) === null) {
      go(1, true); // indirizzo con un passo ma nessun lavoro salvato: si parte dai giorni
    } else if (!opened.current && step === 1 && !worthResuming(loadDraft(sid), today)) {
      setDraft((d) => (samePeriod(d, freshDraft(today)) ? d : freshDraft(today)));
    }
    opened.current = true;
  }, [askedKey, sid, today, step, go, setParams]);

  const waiting = asked !== null;
  useEffect(() => {
    if (!waiting && !resume) saveDraft(sid, { ...draft, step });
  }, [sid, draft, step, waiting, resume]);

  if (waiting) return <Spinner />;
  if (resume)
    return (
      <ResumeScreen
        sid={sid}
        saved={draft}
        next={resume.next}
        onResume={() => {
          setResume(null);
          go(Math.max(draft.step, 1), true);
        }}
        onRestart={() => {
          clearDraft(sid);
          setDraft(freshDraft(today, resume.next ?? undefined));
          setResume(null);
          if (resume.next) go(2, true);
        }}
      />
    );
  return (
    <Steps
      sid={sid}
      today={today}
      readOnly={!canWrite}
      step={step}
      go={go}
      draft={draft}
      setDraft={setDraft}
    />
  );
}

/** «Hai ordini a metà»: due righe grandi, i periodi scritti per intero. */
function ResumeScreen({
  sid,
  saved,
  next,
  onResume,
  onRestart,
}: {
  sid: number;
  saved: Draft;
  next: Period | null;
  onResume: () => void;
  onRestart: () => void;
}) {
  const round = useRound(sid, saved.orders, true);
  const count = sentCount(supplierRounds(round.data ?? []));
  return (
    <WizardShell
      title="Hai ordini a metà"
      exitTo={`/s/${sid}/ordini`}
      exitLabel="Ordini"
      lead={saved.orders.length > 0 ? "Le bozze già create restano in Ordini." : undefined}
      className="pw"
    >
      <ul className="pw-choices">
        <ChoiceRow
          label="Riprendi"
          detail={
            periodLabel(saved) +
            (count.total > 0 ? ` · ${count.sent} di ${count.total} inviati` : "")
          }
          onClick={onResume}
        />
        <ChoiceRow
          label={next ? "Nuovi ordini" : "Ricomincia"}
          detail={next ? periodLabel(next) : "scegli altri giorni"}
          onClick={onRestart}
        />
      </ul>
    </WizardShell>
  );
}

const roundKey = (sid: number, ids: number[]) => [...keys.ordersAll(sid), "giro", ids.join(",")];

/** Gli ordini del giro, riletti per id: quelli che non esistono più semplicemente mancano. */
function useRound(sid: number, ids: number[], enabled: boolean) {
  return useQuery({
    queryKey: roundKey(sid, ids),
    queryFn: () => ordersApi.list(sid, { ids: ids.join(",") }),
    enabled: enabled && ids.length > 0,
  });
}

function Steps({
  sid,
  today,
  readOnly,
  step,
  go,
  draft,
  setDraft,
}: {
  sid: number;
  today: string;
  readOnly: boolean;
  step: number;
  go: (step: number, replace?: boolean) => void;
  draft: Draft;
  setDraft: React.Dispatch<React.SetStateAction<Draft>>;
}) {
  const qc = useQueryClient();
  const toast = useToast();
  const navigate = useNavigate();
  const update = (patch: Partial<Draft>) => setDraft((d) => ({ ...d, ...patch }));

  const error = periodError(draft.from, draft.to);
  const [custom, setCustom] = useState(() => !quickRanges(today).some((r) => samePeriod(r, draft)));

  // bozze da fare o da rifare: al passo 4 con scelte diverse da quelle usate l'ultima volta
  const decisions = decisionKey(draft);
  const toGenerate = step === 4 && draft.generated !== decisions;
  const listQuery = useQuery({
    queryKey: ["s", sid, "shopping", draft.from, draft.to],
    queryFn: () => planApi.shoppingList(sid, draft.from, draft.to),
    enabled: !error && (step === 2 || step === 3 || toGenerate),
    staleTime: 0,
    gcTime: 0,
  });
  const list = listQuery.data;
  const unresolved = list ? unresolvedItems(list.items, draft) : [];

  const goTo = (next: number) => {
    if (next === 4) {
      // andare avanti ricalcola sempre, anche con le stesse scelte: intanto i menu possono essere cambiati
      update({ generated: null });
      setGenerateError(null);
    }
    // tornare indietro prende il posto del passo: così anche «indietro» del telefono va al passo prima
    go(next, next < step);
  };

  // ---------------------------------------------------------------- passo 4: bozze
  const body = useRef<GenerateOrdersBody | null>(null);
  const generation = useIdempotentAction((key) => planApi.generateOrders(sid, body.current!, key));
  const [generateError, setGenerateError] = useState<unknown>(null);
  const running = useRef(false);
  const ready = toGenerate && list !== undefined && !listQuery.isFetching && generateError === null;
  useEffect(() => {
    if (!ready || !list || running.current) return;
    if (unresolvedItems(list.items, draft).length > 0) {
      go(3, true);
      return;
    }
    running.current = true;
    const payload = buildPayload(list.items, draft);
    const notOrdered = notOrderedItems(list, draft);
    body.current = payload;
    void generation.run(JSON.stringify(payload)).then((r) => {
      running.current = false;
      if (!r.ok) {
        setGenerateError(r.error);
        return;
      }
      setDraft((d) => ({
        ...d,
        generated: decisions,
        // gli ordini già inviati in questo giro restano; quelli che non servono più spariscono da soli
        orders: [...new Set([...d.orders, ...r.data.orders.map((o) => o.id)])],
        open: null,
        removed: r.data.removed,
        leftovers: r.data.leftovers,
        notOrdered,
      }));
      void qc.invalidateQueries({ queryKey: keys.ordersAll(sid) });
      void qc.invalidateQueries({ queryKey: keys.planAll(sid) });
      if (payload.remember_choices)
        void qc.invalidateQueries({ queryKey: ["s", sid, "ingredients"] });
    });
  }, [ready, list, draft, decisions, generation, go, qc, setDraft, sid]);

  const round = useRound(sid, draft.orders, step === 4 && !toGenerate);
  const groups = useMemo(() => supplierRounds(round.data ?? []), [round.data]);
  const count = sentCount(groups);
  const openId = draft.open === null ? (nextPending(groups)?.supplier ?? null) : draft.open || null;
  const current = groups.find((g) => g.supplier === openId) ?? null;
  const shown = useRef(new Map<number, () => Promise<string>>());
  const sheet = useSendSheet(sid);

  const openSupplier = (supplier: number | null) => {
    update({ open: supplier ?? 0 });
    if (supplier !== null)
      window.setTimeout(() => {
        const section = document.getElementById(supplierAnchor(supplier));
        section?.scrollIntoView?.({ block: "start" });
        section?.querySelector<HTMLElement>("h2 button")?.focus({ preventScroll: true });
      }, 0);
  };

  /** Prima di confermare: salvataggi finiti e ordini uguali a quelli che si stanno guardando. */
  const check = async (group: SupplierRound): Promise<Order[]> => {
    const quantities = new Map<number, string>();
    for (const [id, settle] of shown.current) quantities.set(id, await settle());
    const ids = group.pending.map((o) => o.id);
    const fresh = await ordersApi.list(sid, { ids: ids.join(",") });
    if (!matchesScreen(fresh, group.pending, quantities))
      throw new ApiError({ kind: "conflict", status: 409, detail: "" });
    return fresh;
  };
  const send = (group: SupplierRound) =>
    sheet.open(group.pending, {
      prepare: () => check(group),
      onChanged: (updated) =>
        qc.setQueryData<Order[]>(roundKey(sid, draft.orders), (old) =>
          old?.map((o) => updated.find((u) => u.id === o.id) ?? o),
        ),
      onSent: () => {
        const next = nextPending(groups, group.supplier);
        if (next) openSupplier(next.supplier);
      },
    });

  const finish = () => {
    clearDraft(sid);
    void navigate(`/s/${sid}/ordini`);
  };

  // ---------------------------------------------------------------- barra e contenuto
  const setPeriod = (period: Period) => {
    if (draft.orders.length > 0 && !samePeriod(draft, period))
      toast.show("Le bozze già create restano in Ordini");
    setDraft((d) => withPeriod(d, period, today));
  };
  const pickPeriod = (period: Period) => {
    setPeriod(period);
    goTo(2);
  };
  const chooses = (items = list?.items ?? []) => {
    const b = supplierBlocks(items, draft);
    return b.choose.length + b.several.length > 0 || unresolved.length > 0;
  };
  const active = list ? activeItems(list.items, draft).length : 0;

  let primary: WizardAction | undefined;
  let back: WizardAction | undefined;
  let note: string | undefined;
  let content: React.ReactNode;
  let lead: string | undefined = periodLabel(draft);

  if (step === 1) {
    lead = undefined;
    if (custom)
      primary = { label: "Avanti", disabled: error !== null, onClick: () => pickPeriod(draft) };
    content = (
      <PeriodStep
        today={today}
        period={draft}
        custom={custom}
        error={error}
        onPick={pickPeriod}
        onCustom={setCustom}
        onDates={setPeriod}
      />
    );
  } else if (step === 2 || step === 3) {
    back = {
      label: "Indietro",
      onClick: () => goTo(step - 1),
    };
    if (listQuery.isError && !list)
      content = <ErrorBox error={listQuery.error} onRetry={() => void listQuery.refetch()} />;
    else if (error) content = <ErrorBox error={new Error(error)} onRetry={() => goTo(1)} />;
    else if (!list) content = <Spinner label="Calcolo cosa comprare…" />;
    else if (step === 2) {
      if (list.items.length > 0) lead += ` · ${plural(list.items.length, "voce", "voci")}`;
      const gone = list.items.filter((i) => draft.excluded.includes(i.ingredient_id)).length;
      if (gone > 0) note = `${active} da comprare, ${gone} ${gone === 1 ? "tolta" : "tolte"}.`;
      if (readOnly) note = "Per preparare gli ordini serve un ruolo che può modificare.";
      else if (list.items.length > 0)
        primary = {
          label: "Avanti",
          // tutto tolto e nessuna bozza da sistemare: non c'è niente da ordinare
          disabled: gone === list.items.length && draft.orders.length === 0,
          onClick: () => goTo(chooses() ? 3 : 4),
        };
      content = (
        <ListStep
          sid={sid}
          list={list}
          draft={draft}
          readOnly={readOnly}
          onChangePeriod={() => goTo(1)}
          onToggle={(id) =>
            setDraft((d) => ({
              ...d,
              excluded: d.excluded.includes(id)
                ? d.excluded.filter((x) => x !== id)
                : [...d.excluded, id],
              outside: d.outside.filter((x) => x !== id),
            }))
          }
        />
      );
    } else {
      primary =
        unresolved.length > 0
          ? {
              label: `Scegli ancora ${plural(unresolved.length, "fornitore", "fornitori")}`,
              onClick: () => {
                const el = document.getElementById(itemAnchor(unresolved[0].ingredient_id));
                el?.scrollIntoView?.({ block: "center" });
                el?.focus({ preventScroll: true });
              },
            }
          : { label: "Avanti", onClick: () => goTo(4) };
      content = (
        <SuppliersStep
          list={list}
          draft={draft}
          onChoose={(id, product) =>
            setDraft((d) => ({
              ...d,
              choices: { ...d.choices, [String(id)]: product },
              outside: d.outside.filter((x) => x !== id),
            }))
          }
          onChooseMany={(choices) => update({ choices })}
          onOutside={(id, outside) =>
            setDraft((d) => ({
              ...d,
              outside: outside ? [...d.outside, id] : d.outside.filter((x) => x !== id),
            }))
          }
          onRemember={(remember) => update({ remember })}
        />
      );
    }
  } else {
    back = { label: "Indietro", onClick: () => goTo(!list || chooses() ? 3 : 2) };
    const failed = generateError ?? (toGenerate ? listQuery.error : round.error);
    if (failed) {
      content = (
        <ErrorBox
          error={failed}
          onRetry={() => {
            if (generateError !== null) setGenerateError(null);
            else if (toGenerate) void listQuery.refetch();
            else void round.refetch();
          }}
        />
      );
    } else if (toGenerate || (draft.orders.length > 0 && !round.data)) {
      content = <Spinner label="Preparo gli ordini…" />;
    } else {
      const next = nextPending(groups, openId ?? undefined);
      if (count.total === 0) {
        primary = { label: "Fine", onClick: finish };
        note = "Niente da ordinare con queste scelte.";
      } else {
        note =
          count.sent === count.total
            ? count.total === 1
              ? "Ordine inviato."
              : "Tutti gli ordini sono inviati."
            : `${count.sent} di ${count.total} inviati`;
        if (current && current.pending.length > 0) {
          const label = current.state === "inviare" ? "Invia" : "Conferma e invia";
          primary = {
            label,
            ariaLabel: `${label}: ${current.name}`,
            onClick: () => send(current),
          };
        } else if (next)
          primary = {
            label: "Prossimo fornitore",
            ariaLabel: `Prossimo fornitore: ${next.name}`,
            onClick: () => openSupplier(next.supplier),
          };
        else primary = { label: "Fine", onClick: finish };
      }
      content = (
        <>
          {count.sent === 0 && count.total > 0 && (
            <p className="pw-hint">Sono bozze: non è partito niente.</p>
          )}
          <ReviewStep
            sid={sid}
            draft={draft}
            groups={groups}
            openId={openId}
            shown={shown}
            onOpen={(supplier) => update({ open: supplier ?? 0 })}
            onEdit={() => {
              // chi viene corretto resta aperto anche se resta senza righe: «Rimetti» deve essere lì
              if (draft.open === null) update({ open: openId });
            }}
            onUndo={(line, packs) =>
              setDraft((d) => ({ ...d, undo: { ...d.undo, [String(line)]: packs } }))
            }
            onResend={(list) => sheet.open(list)}
          />
        </>
      );
    }
  }

  return (
    <>
      <WizardShell
        step={step}
        total={readOnly ? 2 : 4}
        title={TITLES[step - 1]}
        lead={lead}
        exitTo={`/s/${sid}/ordini`}
        exitLabel="Ordini"
        back={back}
        primary={primary}
        note={note}
        className="pw"
      >
        {content}
      </WizardShell>
      {sheet.sheet}
    </>
  );
}

import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { flushSync } from "react-dom";
import { useNavigate, useSearchParams } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import { ApiError, errorMessage } from "../../api/client";
import { cycles as api, recipes as recipesApi } from "../../api/resources";
import type { Course, MenuCycle, Recipe, ServiceType } from "../../api/types";
import { Sheet } from "../../components/Sheet";
import { WizardShell } from "../../components/Wizard";
import { useHorizontalSwipe } from "../../components/Swipe";
import { Button } from "../../components/ui";
import { keys } from "../../hooks/queries";
import { useSave } from "../../hooks/save";
import {
  COURSES,
  COURSE_LABEL,
  COURSE_SINGULAR,
  SERVICE_LABEL,
  SERVING_LABEL,
} from "../../lib/labels";
import { plural } from "../../lib/plural";
import { DishBox, type DishChoice } from "./DishBox";
import { RecipeSearch } from "./RecipeSearch";
import {
  addBox,
  collectNewNames,
  copyInto,
  dayHasDishes,
  dayStatus,
  describeUses,
  emptyAll,
  firstIncompleteDay,
  hasEmptyBox,
  isNewName,
  isWritten,
  pairKey,
  pairStatus,
  pasteInto,
  removeLastEmpty,
  setSlot,
  shareProblems,
  slotName,
  slotsOf,
  totals,
  type Schemes,
  type Slot,
} from "./daysModel";
import { ensureRecipes } from "./newRecipes";
import { DaysTable, SchemeEditor, summaryLine } from "./parts";
import { useDaysEditor, type WorkSnapshot } from "./useDaysEditor";
import { weekdayOfDay } from "./wizardModel";

export type DaysView = "days" | "check";

const primaryButton = () => document.querySelector<HTMLButtonElement>(".wzs-bar .btn-primary");

/** Schermo largo: la tabella dei giorni sta a sinistra. */
function useWide() {
  const q = "(min-width: 1000px)";
  const [wide, setWide] = useState(() => window.matchMedia?.(q).matches ?? false);
  useEffect(() => {
    const m = window.matchMedia?.(q);
    if (!m) return;
    const on = () => setWide(m.matches);
    m.addEventListener?.("change", on);
    return () => m.removeEventListener?.("change", on);
  }, []);
  return wide;
}

/** Il campo in cui si sta scrivendo lascia il testo nella casella (come «nuovo») prima di cambiare giorno. */
function commitTyping() {
  const el = document.activeElement as HTMLElement | null;
  if (el && el.matches?.("input[data-wz-slot]")) flushSync(() => el.blur());
}

/**
 * Pagina dei giorni di un ciclo esistente, comune a «Nuovo ciclo guidato» (passi 3 e 4) e a «Compila
 * velocemente»: un giorno per volta, salvataggio sul server a ogni cambio di giorno, bozza sul telefono a
 * ogni modifica, piatti nuovi creati solo alla fine.
 */
export function CycleDaysFlow({
  sid,
  cycle,
  services,
  recipes,
  fetching,
  fetchFailed,
  mode,
  view,
  goView,
  title,
  lead,
  exitTo,
  exitLabel,
  onBack,
  activateOnFinish,
  onFinished,
  initialSchemes,
}: {
  sid: number;
  cycle: MenuCycle;
  services: ServiceType[];
  recipes: Recipe[];
  fetching: boolean;
  fetchFailed?: boolean;
  mode: "wizard" | "fill";
  view: DaysView;
  goView: (view: DaysView) => void;
  title: string;
  lead?: string;
  exitTo: string;
  exitLabel: string;
  /** «Indietro» dal giorno 1. */
  onBack: () => void;
  /** Il ciclo diventa attivo con «Fine» (percorso guidato). */
  activateOnFinish: boolean;
  onFinished: () => void;
  initialSchemes?: Schemes;
}) {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const { save } = useSave();
  const [params, setParams] = useSearchParams();
  const ed = useDaysEditor({
    sid,
    cycle,
    services,
    fetching,
    initialSchemes,
    written: mode === "fill",
  });
  const { ctx } = ed;
  const length = cycle.length_days;
  const wide = useWide();

  // giorno nell'indirizzo; «Compila velocemente» si apre sul primo giorno da finire
  const startDay = useRef<number | null>(null);
  if (startDay.current === null)
    startDay.current = mode === "fill" ? firstIncompleteDay(ctx, length, services) : 1;
  const raw = Number(params.get("giorno"));
  const day =
    Number.isInteger(raw) && raw >= 1 && raw <= length ? raw : Math.min(startDay.current, length);
  const setDay = (d: number) =>
    setParams(
      (prev) => {
        const p = new URLSearchParams(prev);
        p.set("giorno", String(d));
        return p;
      },
      { replace: true },
    );
  useEffect(() => {
    if (params.get("giorno") === null && view === "days") setDay(day);
    // una volta sola: scrive nell'indirizzo il giorno da cui si parte
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const root = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const [sheet, setSheet] = useState<null | "all" | "copy" | "courses">(null);
  const [copyScope, setCopyScope] = useState<"all" | ServiceType>("all");
  const [tool, setTool] = useState<{ text: string; snap?: WorkSnapshot } | null>(null);
  const [removed, setRemoved] = useState<{ pair: string; prev: Slot } | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [more, setMore] = useState<ServiceType | null>(null);
  const [pendingFocus, setPendingFocus] = useState<{ service: ServiceType | null } | null>(null);
  const [busy, setBusy] = useState(false);
  const [finishError, setFinishError] = useState<string | null>(null);
  const [nameErrors, setNameErrors] = useState<Record<string, string>>({});
  const [picking, setPicking] = useState<string | null>(null);
  const finishing = useRef(false);

  const clearTransient = () => {
    setTool(null);
    setRemoved(null);
    setEditing(null);
    setMore(null);
  };

  // ----- cambio di giorno -----
  const goDay = (target: number, focus?: ServiceType | null | true) => {
    const t = Math.min(Math.max(1, target), length);
    commitTyping();
    clearTransient();
    void ed.saveDirty();
    if (view !== "days") goView("days");
    setDay(t);
    window.scrollTo?.(0, 0);
    if (focus !== undefined) setPendingFocus({ service: focus === true ? null : focus });
  };

  useEffect(() => {
    if (!pendingFocus || sheet || view !== "days") return;
    const scope = pendingFocus.service
      ? root.current?.querySelector(`[data-service="${pendingFocus.service}"]`)
      : root.current;
    const first = (scope ?? root.current)?.querySelector<HTMLInputElement>("input[data-wz-slot]");
    first?.focus({ preventScroll: false });
    setPendingFocus(null);
  }, [pendingFocus, sheet, view, day]);

  // ----- modifiche del giorno -----
  const change = (service: ServiceType, fn: (slots: Slot[]) => Slot[]) => {
    clearTransient();
    ed.edit(day, service, fn);
  };

  const moveFocus = (input: HTMLInputElement | null, apply: () => void) => {
    const all = () =>
      Array.from(root.current?.querySelectorAll<HTMLInputElement>("input[data-wz-slot]") ?? []);
    const index = input ? all().indexOf(input) : -1;
    flushSync(apply);
    const next = index >= 0 ? all()[index] : undefined;
    if (next) {
      next.focus();
      return;
    }
    // era l'ultima casella: tastiera chiusa e fuoco sul pulsante «Avanti»
    delete document.body.dataset.wizardTyping;
    (document.activeElement as HTMLElement | null)?.blur?.();
    window.setTimeout(() => primaryButton()?.focus(), 0);
  };

  const choose = (
    service: ServiceType,
    slot: Slot,
    choice: DishChoice,
    viaKeyboard: boolean,
    input: HTMLInputElement | null,
  ) => {
    const apply = () =>
      change(service, (slots) =>
        setSlot(
          slots,
          slot.key,
          "recipe" in choice
            ? { recipe: { id: choice.recipe.id, name: choice.recipe.name } }
            : { typed: choice.typed },
        ),
      );
    if (viaKeyboard && !editing) moveFocus(input, apply);
    else apply();
  };

  const remove = (service: ServiceType, slot: Slot) => {
    change(service, (slots) => setSlot(slots, slot.key, null));
    setRemoved({ pair: pairKey(day, service), prev: slot });
  };
  const undoRemove = (service: ServiceType) => {
    if (!removed) return;
    const prev = removed.prev;
    clearTransient();
    ed.edit(day, service, (slots) => slots.map((s) => (s.key === prev.key ? { ...prev } : s)));
  };
  useEffect(() => {
    if (removed) root.current?.querySelector<HTMLButtonElement>("[data-undo]")?.focus();
  }, [removed]);

  const pasteLines = (service: ServiceType, slot: Slot, lines: string[]) => {
    const keyName = pairKey(day, service);
    const snap = ed.snapshot([keyName]);
    const before = slotsOf(ctx, day, service);
    const { slots, placed } = pasteInto(
      before,
      slot.course,
      slot.serving,
      slot.key,
      lines,
      recipes,
    );
    clearTransient();
    ed.edit(day, service, () => slots);
    setTool({ text: `Incollati ${plural(placed, "piatto", "piatti")}`, snap });
  };

  const copyFrom = (from: number) => {
    const targets = copyScope === "all" ? services : [copyScope];
    const ks = targets.map((sv) => pairKey(day, sv));
    const snap = ed.snapshot(ks);
    let copied = 0;
    const results = targets.map((sv) => {
      const r = copyInto(slotsOf(ctx, day, sv), slotsOf(ctx, from, sv));
      copied += r.copied;
      return { sv, slots: r.slots };
    });
    clearTransient();
    if (copied === 0) {
      setTool({ text: `Niente da copiare dal giorno ${from}: le caselle sono già piene.` });
      return;
    }
    for (const r of results) ed.edit(day, r.sv, () => r.slots);
    setTool({ text: `Copiati ${plural(copied, "piatto", "piatti")} dal giorno ${from}`, snap });
  };

  const clearDay = () => {
    const snap = ed.snapshot(services.map((sv) => pairKey(day, sv)));
    clearTransient();
    for (const sv of services) ed.edit(day, sv, (slots) => emptyAll(slots));
    setTool({ text: `Giorno ${day} svuotato`, snap });
  };

  // ----- creazione dei piatti nuovi (solo alla fine) -----
  const createNames = async (list: ReturnType<typeof collectNewNames>): Promise<boolean> => {
    const failures: Record<string, string> = {};
    await ensureRecipes(
      list.map((n) => ({ norm: n.norm, name: n.name, course: n.course })),
      {
        list: () => recipesApi.list(sid),
        create: (b) =>
          recipesApi.create(sid, {
            ...b,
            reference_portions: "1",
            quantities_approximate: false,
            procedure: "",
            lines: [],
          }),
      },
      (req, outcome) => {
        if (outcome.ok) ed.link(req.norm, outcome.recipe);
        else failures[req.norm] = outcome.message;
      },
    );
    setNameErrors((prev) => {
      const next = { ...prev };
      for (const n of list) delete next[n.norm];
      return { ...next, ...failures };
    });
    void qc.invalidateQueries({ queryKey: keys.recipes(sid) });
    return Object.keys(failures).length === 0;
  };

  const finish = async () => {
    if (finishing.current) return;
    finishing.current = true;
    setBusy(true);
    setFinishError(null);
    try {
      commitTyping();
      if (ed.conflicts.length > 0) {
        setFinishError(
          "Ci sono giorni cambiati anche da un altro dispositivo: scegli quale versione tenere.",
        );
        if (view === "check") goView("days");
        return;
      }
      const names = collectNewNames(ed.getWork());
      if (names.length > 0 && !(await createNames(names))) {
        setFinishError("Alcune ricette non sono state create: vedi sotto e riprova.");
        return;
      }
      const saved = await ed.saveDirty();
      if (!saved.ok) {
        setFinishError(
          `Non riesco a salvare i giorni: ${saved.message} Quello che hai scritto resta su questo telefono.`,
        );
        return;
      }
      if (activateOnFinish) {
        const latest = () =>
          qc.getQueryData<MenuCycle[]>(keys.cycles(sid))?.find((c) => c.id === cycle.id);
        const run = () =>
          save(() =>
            api.update(sid, cycle.id, {
              active: true,
              row_version: latest()?.row_version ?? cycle.row_version,
            }),
          );
        let r = await run();
        if (!r.ok && r.error instanceof ApiError && r.error.kind === "conflict") {
          await qc.invalidateQueries({ queryKey: keys.cycles(sid) });
          r = await run();
        }
        if (!r.ok) {
          setFinishError(`Il ciclo non è stato attivato: ${errorMessage(r.error)}`);
          return;
        }
      }
      await qc.invalidateQueries({ queryKey: keys.cycles(sid) });
      onFinished();
      navigate(`/s/${sid}/cicli/${cycle.id}`);
    } finally {
      finishing.current = false;
      setBusy(false);
    }
  };

  // ----- barra in basso -----
  const dirty = ed.dirtyCount > 0;
  const next = day + 1;
  const leave = async (then: () => void) => {
    commitTyping();
    const r = await ed.saveDirty();
    if (r.ok) then();
    else
      setFinishError(
        `Non riesco a salvare i giorni: ${r.message ?? ""} Quello che hai scritto resta su questo telefono.`,
      );
  };
  const newNames = useMemo(() => collectNewNames(ctx.work), [ctx.work]);

  const onPrimaryFinish = () => {
    if (collectNewNames(ed.getWork()).length > 0) {
      void ed.saveDirty();
      goView("check");
    } else void finish();
  };

  const onPrimary = () => {
    if (view === "check") return void finish();
    if (day < length) return goDay(next, true);
    commitTyping();
    if (mode === "wizard") {
      void ed.saveDirty();
      goView("check");
      return;
    }
    onPrimaryFinish();
  };

  let primaryLabel: string;
  if (view === "check")
    primaryLabel =
      newNames.length > 0
        ? `Crea ${plural(newNames.length, "ricetta", "ricette")} e finisci`
        : mode === "fill"
          ? "Salva e finisci"
          : "Fine";
  else if (day < length)
    primaryLabel =
      mode === "fill" && dirty ? `Salva e vai al giorno ${next}` : `Avanti: giorno ${next}`;
  else primaryLabel = mode === "wizard" ? "Avanti: controllo" : "Salva e finisci";

  const onBackClick = () => {
    if (view === "check") return goDay(length);
    if (day > 1) return goDay(day - 1);
    void leave(onBack);
  };

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === "Enter" && (e.ctrlKey || e.metaKey) && view === "days") {
      e.preventDefault();
      commitTyping();
      primaryButton()?.click();
    }
  };

  useHorizontalSwipe(
    content,
    {
      onLeft: () => day < length && goDay(day + 1),
      onRight: () => day > 1 && goDay(day - 1),
    },
    view === "days" && sheet === null,
    { overFields: true },
  );

  const conflictDays = ed.conflicts.map((k) => Number(k.split(":")[0]));
  // l'avviso sta in cima alla pagina: se si sta guardando più in basso, lo si porta sotto gli occhi
  const conflictHere = view === "days" && conflictDays.length > 0;
  useEffect(() => {
    if (conflictHere)
      root.current
        ?.querySelector(".wzc-conflict")
        ?.scrollIntoView?.({ block: "center", behavior: "auto" });
  }, [conflictHere]);
  const status = dayStatus(ctx, day, services);
  const grand = totals(ctx, length, services);
  const hasDishes = dayHasDishes(ctx, day, services);
  const noIngredients = useMemo(() => {
    const ids = new Set<number>();
    for (const slots of Object.values(ctx.server))
      for (const s of slots) if (s.recipeId) ids.add(s.recipeId);
    for (const slots of Object.values(ctx.work.edits))
      for (const s of slots) if (s.recipeId) ids.add(s.recipeId);
    return recipes.filter(
      (r) =>
        ids.has(r.id) &&
        Array.isArray(r.current_version?.lines) &&
        r.current_version.lines.length === 0,
    );
  }, [ctx.server, ctx.work.edits, recipes]);

  const note = (
    <>
      {ed.storageFailed && (
        <span className="wzc-warn">
          Questo telefono non riesce a tenere la bozza: non chiudere la pagina.{" "}
        </span>
      )}
      {(ed.lastError || finishError) && (
        <span className="wzc-warn">
          {finishError ?? "Non salvato: riprovo al prossimo giorno."} Quello che hai scritto resta
          su questo telefono.{" "}
          <button
            type="button"
            className="wzc-link"
            onClick={() => {
              setFinishError(null);
              void ed.saveDirty();
            }}
          >
            Riprova
          </button>
        </span>
      )}
      {fetchFailed && !ed.lastError && !finishError && (
        <span>Non riesco ad aggiornare dal server: lavori sull'ultima copia che c'è qui. </span>
      )}
      {newNames.length > 0 && view === "days" && (
        <span>
          {newNames.length === 1
            ? "1 piatto nuovo non ancora salvato."
            : `${newNames.length} piatti nuovi non ancora salvati.`}
        </span>
      )}
    </>
  );
  const hasNote =
    ed.storageFailed ||
    !!ed.lastError ||
    !!finishError ||
    (newNames.length > 0 && view === "days") ||
    !!fetchFailed;

  return (
    <WizardShell
      step={mode === "wizard" ? (view === "days" ? 3 : 4) : undefined}
      total={mode === "wizard" ? 4 : undefined}
      title={view === "check" ? (mode === "fill" ? `Controllo · ${title}` : "Controllo") : title}
      lead={lead}
      exitTo={exitTo}
      exitLabel={exitLabel}
      back={{ label: "Indietro", onClick: onBackClick, busy: false }}
      primary={{ label: primaryLabel, onClick: onPrimary, busy: busy || ed.saving }}
      note={hasNote ? note : undefined}
      wide
      focusKey={view}
    >
      <div className="wzc" ref={root} onKeyDown={onKeyDown}>
        {view === "days" ? (
          <>
            {conflictDays.length > 0 &&
              conflictDays.map((d) => {
                const keysOfDay = ed.conflicts.filter((k) => Number(k.split(":")[0]) === d);
                return (
                  <div key={d} className="wzc-conflict" role="alert">
                    <p>Il giorno {d} è stato cambiato anche da un altro dispositivo.</p>
                    {d === day ? (
                      <div className="wzc-conflict-btns">
                        <Button
                          onClick={() => {
                            keysOfDay.forEach((k) => ed.resolve(k, "mine"));
                            setFinishError(null);
                          }}
                        >
                          Tieni la mia versione
                        </Button>
                        <Button
                          onClick={() => {
                            keysOfDay.forEach((k) => ed.resolve(k, "theirs"));
                            setFinishError(null);
                          }}
                        >
                          Usa l'altra
                        </Button>
                      </div>
                    ) : (
                      <Button onClick={() => goDay(d)}>Vai al giorno {d}</Button>
                    )}
                  </div>
                );
              })}
            <div className="wzc-layout">
              {wide && (
                <aside className="wzc-aside" aria-label="Tutti i giorni">
                  <DaysTable
                    ctx={ctx}
                    length={length}
                    services={services}
                    start={cycle.start_date}
                    current={day}
                    compact
                    onPick={(d, sv) => goDay(d, sv ?? true)}
                  />
                </aside>
              )}
              <div className="wzc-main" ref={content}>
                <div className="wzc-daybar">
                  <button
                    type="button"
                    className="wzc-nav"
                    aria-label={day > 1 ? `Giorno ${day - 1}` : "Giorno precedente"}
                    disabled={day <= 1}
                    onClick={() => goDay(day - 1)}
                  >
                    ‹
                  </button>
                  <button
                    type="button"
                    className="wzc-daybtn"
                    aria-haspopup="dialog"
                    onClick={() => setSheet("all")}
                  >
                    <span className="wzc-daytitle">
                      Giorno {day} · {weekdayOfDay(cycle.start_date, day)}
                    </span>
                    <span className="wzc-daysub">
                      {status.total === 0
                        ? "nessuna casella"
                        : status.left === 0
                          ? "completo"
                          : `${status.left} da scrivere`}
                    </span>
                  </button>
                  <button
                    type="button"
                    className="wzc-nav"
                    aria-label={day < length ? `Giorno ${next}` : "Giorno successivo"}
                    disabled={day >= length}
                    onClick={() => goDay(next)}
                  >
                    ›
                  </button>
                </div>
                <p className="sr-only" role="status">
                  Giorno {day} di {length}, {weekdayOfDay(cycle.start_date, day)}
                </p>
                <div className="wzc-tools">
                  {tool ? (
                    <>
                      <span className="wzc-tool-text" role="status">
                        {tool.text}
                      </span>
                      {tool.snap && (
                        <button
                          type="button"
                          className="wzc-act"
                          onClick={() => {
                            ed.restore(tool.snap as WorkSnapshot);
                            clearTransient();
                          }}
                        >
                          Annulla
                        </button>
                      )}
                    </>
                  ) : (
                    <>
                      <button type="button" className="wzc-act" onClick={() => setSheet("copy")}>
                        Copia da…
                      </button>
                      {hasDishes && (
                        <button type="button" className="wzc-act" onClick={clearDay}>
                          Svuota
                        </button>
                      )}
                    </>
                  )}
                </div>
                {wide && <p className="wzc-keys">Invio: casella dopo · Ctrl+Invio: giorno dopo</p>}
                <div className="wzc-services" key={day}>
                  {services.map((sv) => (
                    <ServiceBlock
                      key={sv}
                      sv={sv}
                      day={day}
                      slots={slotsOf(ctx, day, sv)}
                      recipes={recipes}
                      editing={editing}
                      removed={removed}
                      more={more === sv}
                      onMore={(on) => setMore(on ? sv : null)}
                      onChoose={(slot, choice, kb, input) => choose(sv, slot, choice, kb, input)}
                      onEdit={(slot) => {
                        clearTransient();
                        setEditing(`${pairKey(day, sv)}|${slot.key}`);
                      }}
                      onCancelEdit={() => setEditing(null)}
                      onRemove={(slot) => remove(sv, slot)}
                      onUndo={() => undoRemove(sv)}
                      onAddBox={(course, serving) =>
                        change(sv, (slots) => addBox(slots, course, serving))
                      }
                      onSubBox={(course) => change(sv, (slots) => removeLastEmpty(slots, course))}
                      onPaste={(slot, lines) => pasteLines(sv, slot, lines)}
                      onEnterEmpty={(input) => moveFocus(input, () => undefined)}
                      schemeServing={(course) =>
                        (ctx.schemes.same
                          ? ctx.schemes.shared
                          : (ctx.schemes.own[sv] ?? ctx.schemes.shared)
                        ).find((r) => r.course === course)?.serving ?? "alternativa"
                      }
                    />
                  ))}
                </div>
              </div>
            </div>
          </>
        ) : (
          <div className="wzc-check">
            <p className="wzc-summary" role="status">
              {summaryLine(ctx, length, services)}
              {grand.left > 0 && " Puoi finire adesso e completare dopo."}
            </p>
            {finishError && (
              <div className="wzc-conflict" role="alert">
                <p>{finishError}</p>
              </div>
            )}
            {conflictDays.map((d) => (
              <div key={d} className="wzc-conflict" role="alert">
                <p>Il giorno {d} è stato cambiato anche da un altro dispositivo.</p>
                <Button onClick={() => goDay(d)}>Vai al giorno {d}</Button>
              </div>
            ))}
            <DaysTable
              ctx={ctx}
              length={length}
              services={services}
              start={cycle.start_date}
              onPick={(d, sv) => goDay(d, sv ?? true)}
            />
            {newNames.length > 0 && (
              <section className="wzc-new" aria-label="Piatti nuovi">
                <h3 className="wzc-block-h">Piatti nuovi ({newNames.length})</h3>
                <p className="muted">
                  Verranno create {plural(newNames.length, "ricetta", "ricette")} con il solo nome.
                  Finché non scrivi gli ingredienti, la lista della spesa non{" "}
                  {newNames.length === 1 ? "la conta" : "le conta"}.
                </p>
                <ul className="plain-list">
                  {newNames.map((n) => (
                    <li key={n.norm} className="wzc-new-row">
                      <div className="wzc-new-main">
                        <strong>{n.name}</strong>
                        <span className="muted">
                          {describeUses(
                            n.uses.map((u) => ({
                              day: u.day,
                              service: SERVICE_LABEL[u.service].toLowerCase(),
                            })),
                          )}
                        </span>
                        {nameErrors[n.norm] && (
                          <span className="wzc-warn" role="alert">
                            {nameErrors[n.norm]}
                          </span>
                        )}
                      </div>
                      <div className="wzc-new-btns">
                        {nameErrors[n.norm] && (
                          <button
                            type="button"
                            className="wzc-act"
                            onClick={() => void createNames([n])}
                          >
                            Riprova
                          </button>
                        )}
                        <button
                          type="button"
                          className="wzc-act"
                          onClick={() => setPicking(n.norm)}
                        >
                          Scegli dal ricettario
                        </button>
                      </div>
                    </li>
                  ))}
                </ul>
              </section>
            )}
            {noIngredients.length > 0 && (
              <details className="wzc-noing">
                <summary>Ricette senza ingredienti ({noIngredients.length})</summary>
                <p className="muted">
                  Per queste la lista della spesa non ha nulla da contare: le completi da «Ricette».
                </p>
                <ul className="plain-list">
                  {noIngredients.map((r) => (
                    <li key={r.id}>{r.name}</li>
                  ))}
                </ul>
              </details>
            )}
          </div>
        )}
      </div>

      {sheet === "all" && (
        <Sheet
          title="Tutti i giorni"
          onClose={() => setSheet(null)}
          footer={
            <>
              <Button onClick={() => setSheet("courses")}>Cambia le portate</Button>
              {mode === "fill" && (
                <Button
                  variant="primary"
                  onClick={() => {
                    setSheet(null);
                    onPrimaryFinish();
                  }}
                >
                  Salva e finisci
                </Button>
              )}
            </>
          }
        >
          <DaysTable
            ctx={ctx}
            length={length}
            services={services}
            start={cycle.start_date}
            current={day}
            onPick={(d, sv) => {
              setSheet(null);
              goDay(d, sv ?? true);
            }}
          />
        </Sheet>
      )}
      {sheet === "copy" && (
        <Sheet title="Copia da…" onClose={() => setSheet(null)}>
          {services.length > 1 && (
            <div className="wzc-seg wzc-seg-3" role="radiogroup" aria-label="Cosa copiare">
              {(["all", ...services] as const).map((s) => (
                <label key={s} className={copyScope === s ? "is-on" : ""}>
                  <input
                    type="radio"
                    name="wzc-copy-scope"
                    checked={copyScope === s}
                    onChange={() => setCopyScope(s)}
                  />
                  {s === "all"
                    ? services.length === 2 &&
                      services.includes("pranzo") &&
                      services.includes("cena")
                      ? "Pranzo e cena"
                      : "Tutti"
                    : `Solo ${SERVICE_LABEL[s].toLowerCase()}`}
                </label>
              ))}
            </div>
          )}
          <CopyList
            ctx={ctx}
            day={day}
            length={length}
            services={copyScope === "all" ? services : [copyScope]}
            start={cycle.start_date}
            onPick={(from) => {
              setSheet(null);
              copyFrom(from);
            }}
          />
        </Sheet>
      )}
      {sheet === "courses" && (
        <Sheet title="Cambia le portate" onClose={() => setSheet(null)}>
          <p className="muted">
            Quanti piatti ci sono di solito in un servizio. In ogni giorno si aggiungono o si
            tolgono solo le caselle vuote: i piatti già scritti restano.
          </p>
          <SchemeEditor schemes={ctx.schemes} services={services} onChange={ed.setSchemes} />
          <div className="wzc-sheet-btns">
            <Button variant="primary" onClick={() => setSheet(null)}>
              Fatto
            </Button>
          </div>
        </Sheet>
      )}
      {picking && (
        <Sheet title="Scegli dal ricettario" onClose={() => setPicking(null)}>
          <RecipeSearch
            recipes={recipes}
            course={newNames.find((n) => n.norm === picking)?.course ?? ("altro" as Course)}
            autoFocus
            onPick={(r) => {
              ed.link(picking, { id: r.id, name: r.name });
              setNameErrors((p) => {
                const next = { ...p };
                delete next[picking];
                return next;
              });
              setPicking(null);
            }}
          />
        </Sheet>
      )}
    </WizardShell>
  );
}

/** Righe «Giorno 1 · domenica · 40 piatti»: prima lo stesso giorno della settimana prima, poi il giorno prima. */
function CopyList({
  ctx,
  day,
  length,
  services,
  start,
  onPick,
}: {
  ctx: Parameters<typeof pairStatus>[0];
  day: number;
  length: number;
  services: ServiceType[];
  start: string;
  onPick: (day: number) => void;
}) {
  const days = Array.from({ length }, (_, i) => i + 1).filter(
    (d) => d !== day && dayStatus(ctx, d, services).written > 0,
  );
  const prio = (d: number) => (d === day - 7 ? 0 : d === day - 1 ? 1 : 2);
  const sorted = [...days].sort((a, b) => prio(a) - prio(b) || a - b);
  if (sorted.length === 0)
    return <p className="muted">Non c'è ancora un giorno da copiare: scrivi il primo.</p>;
  return (
    <ul className="wzc-copylist plain-list">
      {sorted.map((d) => (
        <li key={d}>
          <button type="button" onClick={() => onPick(d)}>
            Giorno {d} · {weekdayOfDay(start, d)} ·{" "}
            {plural(dayStatus(ctx, d, services).written, "piatto", "piatti")}
          </button>
        </li>
      ))}
    </ul>
  );
}

/** Un servizio del giorno: portate con le loro caselle. */
function ServiceBlock({
  sv,
  day,
  slots,
  recipes,
  editing,
  removed,
  more,
  onMore,
  onChoose,
  onEdit,
  onCancelEdit,
  onRemove,
  onUndo,
  onAddBox,
  onSubBox,
  onPaste,
  onEnterEmpty,
  schemeServing,
}: {
  sv: ServiceType;
  day: number;
  slots: Slot[];
  recipes: Recipe[];
  editing: string | null;
  removed: { pair: string; prev: Slot } | null;
  more: boolean;
  onMore: (on: boolean) => void;
  onChoose: (slot: Slot, c: DishChoice, kb: boolean, input: HTMLInputElement | null) => void;
  onEdit: (slot: Slot) => void;
  onCancelEdit: () => void;
  onRemove: (slot: Slot) => void;
  onUndo: () => void;
  onAddBox: (course: Course, serving: Slot["serving"]) => void;
  onSubBox: (course: Course) => void;
  onPaste: (slot: Slot, lines: string[]) => void;
  onEnterEmpty: (input: HTMLInputElement | null) => void;
  schemeServing: (course: Course) => Slot["serving"];
}) {
  const choice = slots.filter((s) => !s.fixed);
  const fixed = slots.filter((s) => s.fixed);
  const written = choice.filter(isWritten).length;
  const present = COURSES.filter((c) => choice.some((s) => s.course === c));
  const missing = COURSES.filter((c) => !present.includes(c));
  const problems = shareProblems(slots);
  const sName = SERVICE_LABEL[sv];
  return (
    <section className="wzc-service" aria-label={sName} data-service={sv}>
      <h3 className="wzc-service-h">
        <span>{sName.toUpperCase()}</span>
        <span className="wzc-count">
          {written} di {choice.length}
        </span>
      </h3>
      {present.map((course) => {
        const inCourse = choice.filter((s) => s.course === course);
        const serving = inCourse[0].serving;
        return (
          <div
            key={course}
            className="wzc-course"
            role="group"
            aria-label={`${COURSE_LABEL[course]} · ${sName}`}
          >
            <div className="wzc-course-h">
              <h4>
                {COURSE_LABEL[course].toUpperCase()}
                {serving !== "alternativa" && (
                  <span className="wzc-serving"> · {SERVING_LABEL[serving]}</span>
                )}
              </h4>
              <span className="wzc-steps" data-swipe-ignore>
                <button
                  type="button"
                  aria-label={`Togli una casella: ${COURSE_LABEL[course]} ${sName}`}
                  disabled={!hasEmptyBox(slots, course)}
                  onClick={() => onSubBox(course)}
                >
                  −
                </button>
                <button
                  type="button"
                  aria-label={`Aggiungi una casella: ${COURSE_LABEL[course]} ${sName}`}
                  onClick={() => onAddBox(course, serving)}
                >
                  +
                </button>
              </span>
            </div>
            {inCourse.map((slot, i) => {
              const label = `${COURSE_SINGULAR[course]} ${i + 1} · ${sName} giorno ${day}`;
              const pair = pairKey(day, sv);
              const isEditing = editing === `${pair}|${slot.key}`;
              const justRemoved = removed?.pair === pair && removed.prev.key === slot.key;
              const name = slotName(slot);
              return (
                <div className="wzc-row" key={`${day}-${sv}-${slot.key}`}>
                  {isWritten(slot) && !isEditing ? (
                    <>
                      <button
                        type="button"
                        className="wzc-name"
                        aria-label={`Cambia ${label}: ${name}`}
                        onClick={() => onEdit(slot)}
                      >
                        <span>{name}</span>
                        {isNewName(slot) && <span className="wzc-tag">nuovo</span>}
                      </button>
                      <button
                        type="button"
                        className="wzc-act"
                        aria-label={`Togli ${name}`}
                        onClick={() => onRemove(slot)}
                      >
                        Togli
                      </button>
                    </>
                  ) : (
                    <>
                      <DishBox
                        label={label}
                        placeholder={`${COURSE_SINGULAR[course]} ${i + 1}`}
                        course={course}
                        recipes={recipes}
                        initialText={isEditing ? name : ""}
                        editing={isEditing}
                        onChoose={(c, kb, input) => onChoose(slot, c, kb, input)}
                        onCancel={onCancelEdit}
                        onEnterEmpty={onEnterEmpty}
                        onPasteLines={(lines) => onPaste(slot, lines)}
                      />
                      {justRemoved && (
                        <button
                          type="button"
                          className="wzc-act"
                          data-undo="1"
                          aria-label={`Annulla: rimetti ${removed.prev.recipeName || removed.prev.typedName || "il piatto"}`}
                          onClick={onUndo}
                        >
                          Annulla
                        </button>
                      )}
                    </>
                  )}
                </div>
              );
            })}
            {problems
              .filter((p) => p.course === course)
              .map((p) => (
                <p key={p.course} className="wzc-warn wzc-share" role="status">
                  Le percentuali di questa portata sommano a {p.sum}%, non a 100%. Si cambiano dal
                  dettaglio del ciclo.
                </p>
              ))}
          </div>
        );
      })}
      {fixed.length > 0 && (
        <p className="wzc-fixed muted">
          Tutti i giorni: {fixed.map((f) => f.recipeName).join(", ")}
        </p>
      )}
      {missing.length > 0 && (
        <div className="wzc-more">
          {more ? (
            <div className="wzc-more-list" role="group" aria-label={`Altra portata · ${sName}`}>
              {missing.map((c) => (
                <button
                  key={c}
                  type="button"
                  onClick={() => {
                    onAddBox(c, schemeServing(c));
                    onMore(false);
                  }}
                >
                  {COURSE_SINGULAR[c]}
                </button>
              ))}
            </div>
          ) : (
            <button type="button" className="wzc-act" onClick={() => onMore(true)}>
              + Altra portata
            </button>
          )}
        </div>
      )}
    </section>
  );
}

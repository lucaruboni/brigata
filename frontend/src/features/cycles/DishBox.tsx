import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from "react";
import type { Course, Recipe } from "../../api/types";
import { COURSE_SINGULAR } from "../../lib/labels";
import { normalizeName, parsePastedLines, searchDishes } from "./dishSearch";

/** Quello che lo chef sceglie in una casella: una ricetta del ricettario o un nome nuovo. */
export type DishChoice = { recipe: Recipe } | { typed: string };

/** Quante righe di suggerimenti (3 ricette più «piatto nuovo»): sopra la tastiera lo spazio è poco. */
const MAX_MATCHES = 3;

/**
 * Casella di un piatto: scrivi il nome e scegli (tocco, Invio o il tasto «avanti» del telefono).
 * - il primo suggerimento è già evidenziato; l'ultima riga è «Usa «…» (piatto nuovo)»;
 * - Invio su una casella vuota passa alla successiva;
 * - uscendo con un testo non scelto, il testo resta nella casella come «nuovo»;
 * - più righe incollate vanno nelle caselle seguenti (`onPasteLines`);
 * - in modifica di un piatto scritto (`editing`): Esc o uscire senza scegliere lo ripristina.
 */
export function DishBox({
  label,
  placeholder,
  course,
  recipes,
  initialText = "",
  editing = false,
  onChoose,
  onCancel,
  onEnterEmpty,
  onPasteLines,
}: {
  label: string;
  placeholder: string;
  course: Course;
  recipes: Recipe[];
  initialText?: string;
  editing?: boolean;
  /** `viaKeyboard`: il fuoco passa alla casella dopo; con l'uscita dal campo no. */
  onChoose: (choice: DishChoice, viaKeyboard: boolean, input: HTMLInputElement | null) => void;
  onCancel?: () => void;
  onEnterEmpty?: (input: HTMLInputElement | null) => void;
  onPasteLines?: (lines: string[], input: HTMLInputElement | null) => void;
}) {
  const id = useId();
  const [q, setQ] = useState(initialText);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const done = useRef(false); // una scelta già fatta: l'uscita dal campo non ne fa un'altra
  const matches = useMemo(
    () => searchDishes(recipes, q, course, MAX_MATCHES),
    [recipes, q, course],
  );
  const exact = matches.some((m) => m.rank === 0);
  const text = q.trim();
  const rows = [
    ...matches.map((m) => ({ kind: "recipe" as const, recipe: m.recipe })),
    ...(text && !exact ? [{ kind: "new" as const, name: text }] : []),
  ];
  useEffect(() => setActive(0), [q]);
  useEffect(() => {
    if (editing) {
      input.current?.focus({ preventScroll: true });
      input.current?.select();
    }
  }, [editing]);

  const choose = (i: number, viaKeyboard: boolean) => {
    const row = rows[i];
    if (!row) return;
    done.current = true;
    setOpen(false);
    onChoose(
      row.kind === "recipe" ? { recipe: row.recipe } : { typed: row.name },
      viaKeyboard,
      input.current,
    );
  };

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "ArrowDown" && rows.length > 0) {
      e.preventDefault();
      setOpen(true);
      setActive((a) => Math.min(a + 1, rows.length - 1));
    } else if (e.key === "ArrowUp" && rows.length > 0) {
      e.preventDefault();
      setActive((a) => Math.max(a - 1, 0));
    } else if (e.key === "Enter") {
      if (e.ctrlKey || e.metaKey) return; // Ctrl+Invio: giorno dopo (lo gestisce la pagina)
      e.preventDefault();
      if (!text) {
        if (editing) {
          done.current = true;
          onCancel?.();
        } else onEnterEmpty?.(input.current);
      } else choose(active, true);
    } else if (e.key === "Escape") {
      if (editing || !open) {
        if (editing) {
          e.stopPropagation();
          done.current = true;
          onCancel?.();
        }
      } else {
        e.stopPropagation();
        setOpen(false);
      }
    }
  };

  const onBlur = () => {
    if (done.current) return;
    if (editing) {
      onCancel?.();
      return;
    }
    if (!text) return;
    // scritto ma non scelto: resta nella casella; se coincide con una ricetta, la si collega
    const same = recipes.find(
      (r) => r.active && !r.is_base && normalizeName(r.name) === normalizeName(text),
    );
    done.current = true;
    onChoose(same ? { recipe: same } : { typed: text }, false, input.current);
  };

  const listId = `${id}-list`;
  const shown = open && rows.length > 0;
  return (
    <div className="wzc-box">
      <input
        ref={input}
        id={id}
        data-wz-slot="1"
        type="text"
        role="combobox"
        aria-label={label}
        aria-expanded={shown}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={shown ? `${id}-o${active}` : undefined}
        enterKeyHint="next"
        autoComplete="off"
        autoCorrect="off"
        autoCapitalize="sentences"
        spellCheck={false}
        placeholder={placeholder}
        value={q}
        onChange={(e) => {
          setQ(e.target.value);
          setOpen(true);
        }}
        onFocus={(e) => {
          setOpen(true);
          revealUnderBar(e.currentTarget);
        }}
        onBlur={onBlur}
        onKeyDown={onKeyDown}
        onPaste={(e) => {
          const lines = parsePastedLines(e.clipboardData.getData("text"));
          if (lines.length > 1 && onPasteLines) {
            e.preventDefault();
            done.current = true;
            onPasteLines(lines, input.current);
          }
        }}
      />
      {shown && (
        <ul id={listId} role="listbox" aria-label={`Suggerimenti: ${label}`} className="wzc-sugg">
          {rows.map((row, i) => (
            <li
              key={row.kind === "recipe" ? row.recipe.id : "new"}
              id={`${id}-o${i}`}
              role="option"
              aria-selected={i === active}
              className={`wzc-opt ${i === active ? "active" : ""} ${row.kind === "new" ? "is-new" : ""}`}
              // il campo non perde il fuoco: la tastiera resta aperta
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => choose(i, true)}
            >
              {row.kind === "recipe" ? (
                <>
                  <span>{row.recipe.name}</span>
                  {row.recipe.category !== course && (
                    <small className="muted">
                      {" "}
                      {COURSE_SINGULAR[row.recipe.category].toLowerCase()}
                    </small>
                  )}
                </>
              ) : (
                <span>
                  Usa «{row.name}» <small className="muted">(piatto nuovo)</small>
                </span>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/**
 * Sugli schermi a tocco la tastiera copre il fondo: se sotto la casella restano meno di 240 px la si porta in
 * alto, appena sotto la barra del giorno (`scroll-margin-top` in CSS).
 */
export function revealUnderBar(el: HTMLElement) {
  if (!window.matchMedia?.("(pointer: coarse)").matches) return;
  const room = window.innerHeight - el.getBoundingClientRect().bottom;
  if (room < 240) el.scrollIntoView?.({ block: "start", behavior: "auto" });
}

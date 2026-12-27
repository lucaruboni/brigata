/**
 * Piatti per portata, righe compatte con un solo divisore. Sempre tutte e sei le portate.
 * «Togli» è un pulsante visibile (48 x 48) e lo swipe a sinistra ne è la scorciatoia; la riga tolta resta al suo
 * posto, barrata, con «Rimetti» accanto: niente messaggio a tempo.
 */
import { useEffect, useRef } from "react";
import { Plus, Trash2 } from "lucide-react";
import type { Course } from "../../../api/types";
import { errorMessage } from "../../../api/client";
import { SwipeRow } from "../../../components/Swipe";
import { Button, IconButton } from "../../../components/ui";
import { COURSE_LABEL, SERVING_WORD } from "../../../lib/labels";
import { sortedRows, type CourseGroup, type Ghost, type ShownDish } from "./model";

const ADD_TO: Record<Course, string> = {
  antipasto: "agli antipasti",
  primo: "ai primi",
  secondo: "ai secondi",
  contorno: "ai contorni",
  dessert: "ai dessert",
  altro: "in «Altro»",
};
export const addTitle = (c: Course) => `Aggiungi ${ADD_TO[c]}`;

function GhostRow({ ghost, onRestore }: { ghost: Ghost; onRestore: () => void }) {
  const root = useRef<HTMLLIElement>(null);
  // il fuoco passa su «Rimetti»: chi usa uno screen reader sente cosa è successo e dov'è l'annulla
  useEffect(() => {
    root.current?.querySelector("button")?.focus({ preventScroll: true });
  }, []);
  return (
    <li className="sv-item" ref={root}>
      <div className="sv-row is-removed">
        <span className="sv-name">
          <s>{ghost.name}</s>
          <small>Tolto</small>
        </span>
        <Button size="sm" busy={ghost.busy} onClick={onRestore}>
          Rimetti
        </Button>
      </div>
      {ghost.error !== undefined && ghost.error !== null && (
        <p className="sv-row-error" role="alert">
          Non rimesso: {errorMessage(ghost.error)}
          <button type="button" className="sv-link" onClick={onRestore}>
            Riprova
          </button>
        </p>
      )}
    </li>
  );
}

function DishRow({
  dish,
  canWrite,
  onRemove,
  onChange,
}: {
  dish: ShownDish;
  canWrite: boolean;
  onRemove: () => void;
  onChange: () => void;
}) {
  const word = SERVING_WORD[dish.serving];
  const text = (
    <>
      <span>{dish.name}</span>
      <small>{word}</small>
    </>
  );
  if (!canWrite)
    return (
      <li className="sv-item">
        <div className="sv-row">
          <span className="sv-name">{text}</span>
        </div>
      </li>
    );
  return (
    <li className="sv-item">
      <SwipeRow
        left={{
          label: "Togli",
          tone: "danger",
          icon: <Trash2 size={20} aria-hidden="true" />,
          onTrigger: onRemove,
        }}
      >
        <div className="sv-row">
          <button
            type="button"
            className="sv-name sv-name-btn"
            aria-label={`Cambia ${dish.name} (${word})`}
            onClick={onChange}
          >
            {text}
          </button>
          <IconButton
            icon={Trash2}
            label={`Togli ${dish.name}`}
            className="sv-togli"
            onClick={onRemove}
          />
        </div>
      </SwipeRow>
    </li>
  );
}

export function Dishes({
  groups,
  canWrite,
  altTitle,
  onRemove,
  onChange,
  onAdd,
  onRestore,
  announce,
}: {
  groups: CourseGroup[];
  canWrite: boolean;
  /** Testo scelto nelle impostazioni per le alternative sul menu stampato. */
  altTitle: string;
  onRemove: (d: ShownDish) => void;
  onChange: (d: ShownDish) => void;
  onAdd: (c: Course) => void;
  onRestore: (g: Ghost) => void;
  announce: string;
}) {
  return (
    <div className="sv-dishes">
      <p className="sr-only" role="status">
        {announce}
      </p>
      {groups.map((g) => (
        <section key={g.course} className="sv-course" aria-label={COURSE_LABEL[g.course]}>
          <h3 className="sv-course-title">
            {COURSE_LABEL[g.course]}
            {g.course === "altro" && <small> · sul menu «{altTitle}»</small>}
          </h3>
          <ul className="sv-list">
            {sortedRows(g).map((r) =>
              r.kind === "dish" ? (
                <DishRow
                  key={r.dish.key}
                  dish={r.dish}
                  canWrite={canWrite}
                  onRemove={() => onRemove(r.dish)}
                  onChange={() => onChange(r.dish)}
                />
              ) : (
                <GhostRow
                  key={`g${r.ghost.removedId}`}
                  ghost={r.ghost}
                  onRestore={() => onRestore(r.ghost)}
                />
              ),
            )}
            {canWrite && (
              <li className="sv-item">
                <button type="button" className="sv-add" onClick={() => onAdd(g.course)}>
                  <Plus size={20} strokeWidth={2.4} aria-hidden="true" />
                  {addTitle(g.course)}
                </button>
              </li>
            )}
            {!canWrite && g.dishes.length === 0 && g.ghosts.length === 0 && (
              <li className="sv-item sv-none">Nessun piatto</li>
            )}
          </ul>
        </section>
      ))}
    </div>
  );
}

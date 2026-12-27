import { useId, useMemo, useState } from "react";
import type { Course, Recipe } from "../../api/types";
import { COURSE_SINGULAR } from "../../lib/labels";
import { normalizeName, searchDishes } from "./dishSearch";

/**
 * Ricerca di un piatto nel ricettario dentro una finestra: un campo e al massimo sei righe da 48 px.
 * Con `allowNew` l'ultima riga è «Usa «…» (piatto nuovo)».
 */
export function RecipeSearch({
  recipes,
  course,
  label = "Piatto",
  autoFocus,
  allowNew,
  onPick,
  onNew,
}: {
  recipes: Recipe[];
  course: Course;
  label?: string;
  autoFocus?: boolean;
  allowNew?: boolean;
  onPick: (r: Recipe) => void;
  onNew?: (name: string) => void;
}) {
  const [q, setQ] = useState("");
  const id = useId();
  const matches = useMemo(() => searchDishes(recipes, q, course, 6), [recipes, q, course]);
  const text = q.trim();
  const exact = matches.some((m) => m.rank === 0);
  const newRow = allowNew && text && !exact;
  return (
    <div className="wzc-search">
      <label htmlFor={id} className="field-label">
        {label}
      </label>
      <input
        id={id}
        type="text"
        enterKeyHint="search"
        autoComplete="off"
        autoCorrect="off"
        spellCheck={false}
        autoFocus={autoFocus}
        placeholder="Scrivi il nome del piatto"
        value={q}
        onChange={(e) => setQ(e.target.value)}
        onKeyDown={(e) => {
          if (e.key !== "Enter") return;
          e.preventDefault();
          if (matches[0]) onPick(matches[0].recipe);
          else if (newRow) onNew?.(text);
        }}
      />
      {text && (
        <ul className="wzc-results plain-list" aria-label="Risultati">
          {matches.map((m) => (
            <li key={m.recipe.id}>
              <button type="button" onClick={() => onPick(m.recipe)}>
                <span>{m.recipe.name}</span>
                {m.recipe.category !== course && (
                  <small className="muted">
                    {" "}
                    {COURSE_SINGULAR[m.recipe.category].toLowerCase()}
                  </small>
                )}
              </button>
            </li>
          ))}
          {newRow && (
            <li>
              <button type="button" onClick={() => onNew?.(text)}>
                Usa «{text}» <small className="muted">(piatto nuovo)</small>
              </button>
            </li>
          )}
          {matches.length === 0 && !newRow && (
            <li className="wzc-none muted">
              Nessun piatto con «{normalizeName(text) ? text : q}» nel ricettario.
            </li>
          )}
        </ul>
      )}
    </div>
  );
}

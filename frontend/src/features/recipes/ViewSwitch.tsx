import { VIEWS, type RecipeView } from "./list";

/** Controllo a due-tre scelte (Piatti / Basi / Tutte). */
export function ViewSwitch({
  value,
  onChange,
  counts,
  label = "Mostra",
}: {
  value: RecipeView;
  onChange: (v: RecipeView) => void;
  counts?: Partial<Record<RecipeView, number>>;
  label?: string;
}) {
  return (
    <div className="cx-seg" role="radiogroup" aria-label={label}>
      {VIEWS.map((v) => (
        <button
          key={v.value}
          type="button"
          role="radio"
          aria-checked={value === v.value}
          className={`cx-seg-btn ${value === v.value ? "active" : ""}`}
          onClick={() => onChange(v.value)}
        >
          {v.label}
          {counts?.[v.value] !== undefined && <span className="cx-seg-n">{counts[v.value]}</span>}
        </button>
      ))}
    </div>
  );
}

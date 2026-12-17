import { useCallback, useMemo, useState, type KeyboardEvent } from "react";
import { flushSync } from "react-dom";
import type { Course, Recipe } from "../../api/types";
import { Autocomplete } from "../../components/Autocomplete";
import { Button } from "../../components/ui";
import { COURSE_SINGULAR } from "../../lib/labels";

const norm = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

/** Ricette che corrispondono a quanto digitato: prima il nome esatto, poi l'inizio, poi la portata. */
export function matchRecipes(
  recipes: Recipe[],
  query: string,
  course: Course,
  limit = 8,
): Recipe[] {
  const q = norm(query.trim());
  if (!q) return [];
  const rank = (r: Recipe) => {
    const n = norm(r.name);
    return n === q ? 0 : n.startsWith(q) ? 1 : 2;
  };
  return recipes
    .filter((r) => r.active && !r.is_base && norm(r.name).includes(q))
    .sort(
      (a, b) =>
        rank(a) - rank(b) ||
        Number(b.category === course) - Number(a.category === course) ||
        a.name.localeCompare(b.name, "it"),
    )
    .slice(0, limit);
}

/** Il fuoco passa subito alla casella vuota che segue (o resta sull'ultima) dopo aver applicato `change`. */
export function pickAndFocusNext(
  container: HTMLElement | null,
  current: HTMLElement | null,
  change: () => void,
) {
  const all = () =>
    Array.from(container?.querySelectorAll<HTMLInputElement>("input[data-wz-slot]") ?? []);
  const index = current ? all().indexOf(current as HTMLInputElement) : -1;
  // render sincrono: chi digita veloce non perde i primi caratteri della casella successiva
  flushSync(change);
  const now = all();
  (now[Math.max(0, index)] ?? now[now.length - 1])?.focus();
}

/**
 * Una casella del menu: se vuota è una casella di testo con suggerimenti (Invio sceglie il primo
 * suggerimento o apre la creazione veloce; Invio su casella vuota passa alla successiva),
 * se piena mostra il piatto con «Cambia».
 */
export function SlotInput({
  label,
  course,
  recipes,
  recipeName,
  container,
  onPick,
  onCreate,
  onClear,
  onRemove,
}: {
  label: string;
  course: Course;
  recipes: Recipe[];
  recipeName: string;
  container: () => HTMLElement | null;
  onPick: (r: { id: number; name: string }) => void;
  onCreate: (name: string) => void;
  onClear: () => void;
  onRemove: () => void;
}) {
  const [q, setQ] = useState("");
  const items = useMemo(
    () =>
      matchRecipes(recipes, q, course).map((r) => ({
        id: r.id,
        label: r.name,
        sublabel: r.category === course ? undefined : COURSE_SINGULAR[r.category].toLowerCase(),
      })),
    [recipes, q, course],
  );
  const [el, setEl] = useState<HTMLInputElement | null>(null);
  const setRef = useCallback((node: HTMLInputElement | null) => {
    if (node) node.dataset.wzSlot = "1";
    setEl(node);
  }, []);

  if (recipeName) {
    return (
      <div className="wz-slot filled">
        <span className="wz-slot-label">{label}</span>
        <span className="wz-slot-name">{recipeName}</span>
        <Button size="sm" variant="ghost" onClick={onClear} aria-label={`Cambia ${label}`}>
          Cambia
        </Button>
        <Button
          size="sm"
          variant="ghost"
          onClick={onRemove}
          aria-label={`Togli la casella ${label}`}
        >
          Togli
        </Button>
      </div>
    );
  }
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === "Enter" && !q.trim()) {
      e.preventDefault();
      const all = Array.from(
        container()?.querySelectorAll<HTMLInputElement>("input[data-wz-slot]") ?? [],
      );
      const i = el ? all.indexOf(el) : -1;
      all[i + 1]?.focus();
    }
  };
  return (
    <div className="wz-slot" onKeyDown={onKeyDown}>
      <div className="wz-slot-input">
        <Autocomplete
          label={label}
          hideLabel
          query={q}
          onQueryChange={setQ}
          items={items}
          onSelect={(it) => {
            const r = recipes.find((x) => x.id === it.id);
            if (!r) return;
            setQ("");
            pickAndFocusNext(container(), el, () => onPick({ id: r.id, name: r.name }));
          }}
          onCreate={(name) => {
            setQ("");
            onCreate(name);
          }}
          createLabel={(n) => `+ Crea ricetta «${n}»`}
          placeholder={`${label}: scrivi il nome…`}
          inputRef={setRef}
        />
      </div>
      <Button size="sm" variant="ghost" onClick={onRemove} aria-label={`Togli la casella ${label}`}>
        Togli
      </Button>
    </div>
  );
}

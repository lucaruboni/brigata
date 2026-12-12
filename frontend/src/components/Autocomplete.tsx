import { useEffect, useId, useRef, useState, type ReactNode } from "react";

export interface AutoItem {
  id: string | number;
  label: string;
  sublabel?: string;
  /** Etichetta in rilievo accanto al nome (es. «Base», «Ricetta»). */
  tag?: string;
}

/** Combobox accessibile (pattern ARIA 1.2): ricerca con elenco di suggerimenti e azione "crea". */
export function Autocomplete({
  label,
  query,
  onQueryChange,
  items,
  onSelect,
  onCreate,
  createLabel,
  placeholder,
  loading,
  hint,
  error,
  disabled,
  inputRef,
  hideLabel,
}: {
  label: string;
  query: string;
  onQueryChange: (q: string) => void;
  items: AutoItem[];
  onSelect: (item: AutoItem) => void;
  onCreate?: (q: string) => void;
  createLabel?: (q: string) => string;
  placeholder?: string;
  loading?: boolean;
  hint?: ReactNode;
  error?: string;
  disabled?: boolean;
  inputRef?: React.Ref<HTMLInputElement>;
  hideLabel?: boolean;
}) {
  const id = useId();
  const listId = `${id}-list`;
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const wrapRef = useRef<HTMLDivElement>(null);
  const canCreate =
    !!onCreate &&
    query.trim().length > 0 &&
    !items.some((i) => i.label.toLowerCase() === query.trim().toLowerCase());
  const total = items.length + (canCreate ? 1 : 0);

  useEffect(() => {
    const close = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, []);
  useEffect(() => setActive(0), [query, items.length]);

  const choose = (i: number) => {
    if (i < items.length) onSelect(items[i]);
    else if (canCreate) onCreate?.(query.trim());
    setOpen(false);
  };

  return (
    <div className="field combo" ref={wrapRef}>
      <label htmlFor={id} className={hideLabel ? "sr-only" : "field-label"}>
        {label}
      </label>
      <input
        id={id}
        ref={inputRef}
        type="text"
        role="combobox"
        aria-expanded={open && total > 0}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={open && total > 0 ? `${id}-o${active}` : undefined}
        aria-invalid={error ? true : undefined}
        autoComplete="off"
        disabled={disabled}
        placeholder={placeholder}
        value={query}
        onChange={(e) => {
          onQueryChange(e.target.value);
          setOpen(true);
        }}
        onFocus={() => setOpen(true)}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown") {
            e.preventDefault();
            setOpen(true);
            setActive((a) => Math.min(a + 1, Math.max(total - 1, 0)));
          } else if (e.key === "ArrowUp") {
            e.preventDefault();
            setActive((a) => Math.max(a - 1, 0));
          } else if (e.key === "Enter" && open && total > 0) {
            e.preventDefault();
            choose(active);
          } else if (e.key === "Escape") {
            if (open) {
              e.stopPropagation();
              setOpen(false);
            }
          }
        }}
      />
      {error && (
        <p className="field-error" role="alert">
          {error}
        </p>
      )}
      {hint && <p className="field-hint">{hint}</p>}
      {open && (total > 0 || loading) && (
        <ul id={listId} role="listbox" aria-label={label} className="combo-list">
          {loading && items.length === 0 && (
            <li className="combo-info" role="presentation">
              Ricerca…
            </li>
          )}
          {items.map((it, i) => (
            <li
              key={it.id}
              id={`${id}-o${i}`}
              role="option"
              aria-selected={i === active}
              className={`combo-opt ${i === active ? "active" : ""}`}
              onMouseDown={(e) => {
                e.preventDefault();
                choose(i);
              }}
            >
              <span>{it.label}</span>
              {it.tag && <span className="tag">{it.tag}</span>}
              {it.sublabel && <small className="muted"> {it.sublabel}</small>}
            </li>
          ))}
          {canCreate && (
            <li
              id={`${id}-o${items.length}`}
              role="option"
              aria-selected={active === items.length}
              className={`combo-opt combo-create ${active === items.length ? "active" : ""}`}
              onMouseDown={(e) => {
                e.preventDefault();
                choose(items.length);
              }}
            >
              {createLabel ? createLabel(query.trim()) : `Crea «${query.trim()}»`}
            </li>
          )}
        </ul>
      )}
    </div>
  );
}

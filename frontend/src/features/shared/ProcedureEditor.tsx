import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from "react";
import { Bold, Heading3, Italic, List, ListOrdered, Redo2, Underline, Undo2 } from "lucide-react";
import { MAX_PROCEDURE_LENGTH, sanitizeHtml, textToHtml } from "../../lib/sanitizeHtml";

/**
 * Editor del procedimento: `contentEditable` ristretto, senza librerie (caricato solo dove serve).
 * Formati ammessi: grassetto, corsivo, sottolineato, elenco puntato/numerato, sottotitolo (h3).
 * L'HTML emesso passa sempre da `sanitizeHtml` (solo p, br, strong, em, u, ul, ol, li, h3); anche
 * ciò che si incolla (Word, pagine web) viene ripulito prima di entrare nel testo.
 *
 * Usa `document.execCommand`: deprecato ma ancora l'unico modo uniforme (Safari/Chrome mobile
 * compresi) per formattare un `contentEditable` con annulla/ripeti nativi.
 */

type CommandState = Record<string, boolean>;

const FORMATS: { cmd: string; label: string; icon: ReactNode; key?: string }[] = [
  { cmd: "bold", label: "Grassetto", icon: <Bold size={18} aria-hidden="true" />, key: "b" },
  { cmd: "italic", label: "Corsivo", icon: <Italic size={18} aria-hidden="true" />, key: "i" },
  {
    cmd: "underline",
    label: "Sottolineato",
    icon: <Underline size={18} aria-hidden="true" />,
    key: "u",
  },
  {
    cmd: "insertUnorderedList",
    label: "Elenco puntato",
    icon: <List size={18} aria-hidden="true" />,
  },
  {
    cmd: "insertOrderedList",
    label: "Elenco numerato",
    icon: <ListOrdered size={18} aria-hidden="true" />,
  },
  { cmd: "heading", label: "Sottotitolo", icon: <Heading3 size={18} aria-hidden="true" /> },
];

function exec(cmd: string, value?: string) {
  try {
    document.execCommand(cmd, false, value);
  } catch {
    /* comando non supportato dal browser: nessun effetto */
  }
}

function queryState(cmd: string): boolean {
  try {
    if (cmd === "heading") {
      const v = document.queryCommandValue("formatBlock").toLowerCase();
      return v === "h3";
    }
    return document.queryCommandState(cmd);
  } catch {
    return false;
  }
}

export function ProcedureEditor({
  value,
  onChange,
  label = "Procedimento",
  disabled,
  error,
}: {
  /** HTML (anche non ripulito): si mostra ripulito. */
  value: string;
  onChange: (html: string) => void;
  label?: string;
  disabled?: boolean;
  error?: string;
}) {
  const id = useId();
  const ref = useRef<HTMLDivElement>(null);
  const lastEmitted = useRef<string | null>(null);
  const saved = useRef<Range | null>(null);
  const [active, setActive] = useState<CommandState>({});
  const [empty, setEmpty] = useState(!sanitizeHtml(value));

  // Il contenuto parte da `value` e si aggiorna solo se cambia dall'esterno (non a ogni battuta,
  // altrimenti il cursore salterebbe).
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const clean = sanitizeHtml(value);
    if (lastEmitted.current === clean) return;
    el.innerHTML = clean;
    lastEmitted.current = clean;
    setEmpty(!clean);
  }, [value]);

  const refreshState = useCallback(() => {
    const el = ref.current;
    const sel = window.getSelection();
    if (!el || !sel || sel.rangeCount === 0 || !el.contains(sel.anchorNode)) return;
    saved.current = sel.getRangeAt(0).cloneRange();
    const next: CommandState = {};
    for (const f of FORMATS) next[f.cmd] = queryState(f.cmd);
    setActive(next);
  }, []);

  useEffect(() => {
    document.addEventListener("selectionchange", refreshState);
    return () => document.removeEventListener("selectionchange", refreshState);
  }, [refreshState]);

  const emit = () => {
    const el = ref.current;
    if (!el) return;
    const clean = sanitizeHtml(el.innerHTML);
    setEmpty(!clean);
    if (clean === lastEmitted.current) return;
    lastEmitted.current = clean;
    onChange(clean);
  };

  /** Riporta il fuoco (e la selezione) nell'editor: i pulsanti non devono far perdere il cursore. */
  const focusEditor = () => {
    const el = ref.current;
    if (!el) return;
    if (document.activeElement !== el) {
      el.focus({ preventScroll: true });
      const sel = window.getSelection();
      if (sel && saved.current && el.contains(saved.current.startContainer)) {
        sel.removeAllRanges();
        sel.addRange(saved.current);
      }
    }
  };

  const run = (cmd: string) => {
    if (disabled) return;
    focusEditor();
    if (cmd === "heading") {
      exec("formatBlock", queryState("heading") ? "p" : "h3");
    } else exec(cmd);
    emit();
    refreshState();
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    const mod = e.ctrlKey || e.metaKey;
    if (!mod || e.altKey) return;
    const k = e.key.toLowerCase();
    const f = FORMATS.find((x) => x.key === k);
    if (f && !e.shiftKey) {
      e.preventDefault();
      run(f.cmd);
    }
  };

  const onPaste = (e: React.ClipboardEvent) => {
    e.preventDefault();
    const html = e.clipboardData.getData("text/html");
    const text = e.clipboardData.getData("text/plain");
    const clean = html ? sanitizeHtml(html) : textToHtml(text);
    if (!clean) return;
    if (clean.length > MAX_PROCEDURE_LENGTH) return;
    exec("insertHTML", clean);
    emit();
  };

  const onFocus = () => {
    // paragrafi veri (<p>) e non <div> quando si va a capo
    exec("defaultParagraphSeparator", "p");
  };

  return (
    <div className="pe" data-disabled={disabled || undefined}>
      <span id={`${id}-l`} className="field-label">
        {label}
      </span>
      <div className="pe-box" data-invalid={error ? "true" : undefined}>
        <div className="pe-bar" role="toolbar" aria-label="Formato del testo" aria-controls={id}>
          {FORMATS.map((f) => (
            <button
              key={f.cmd}
              type="button"
              className="pe-btn"
              aria-label={f.label}
              title={f.key ? `${f.label} (Ctrl+${f.key.toUpperCase()})` : f.label}
              aria-pressed={!!active[f.cmd]}
              disabled={disabled}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => run(f.cmd)}
            >
              {f.icon}
            </button>
          ))}
          <span className="pe-sep" aria-hidden="true" />
          <button
            type="button"
            className="pe-btn"
            aria-label="Annulla"
            title="Annulla (Ctrl+Z)"
            disabled={disabled}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => run("undo")}
          >
            <Undo2 size={18} aria-hidden="true" />
          </button>
          <button
            type="button"
            className="pe-btn"
            aria-label="Ripeti"
            title="Ripeti (Ctrl+Maiusc+Z)"
            disabled={disabled}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => run("redo")}
          >
            <Redo2 size={18} aria-hidden="true" />
          </button>
        </div>
        <div
          id={id}
          ref={ref}
          className="pe-area proc"
          role="textbox"
          aria-multiline="true"
          aria-labelledby={`${id}-l`}
          aria-invalid={error ? true : undefined}
          aria-readonly={disabled || undefined}
          contentEditable={!disabled}
          suppressContentEditableWarning
          spellCheck
          lang="it"
          data-empty={empty || undefined}
          data-placeholder="Scrivi qui il procedimento…"
          onInput={emit}
          onBlur={emit}
          onKeyDown={onKeyDown}
          onPaste={onPaste}
          onFocus={onFocus}
        />
      </div>
      {error && (
        <p className="field-error" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}

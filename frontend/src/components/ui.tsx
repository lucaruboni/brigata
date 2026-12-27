import {
  useId,
  useRef,
  type ButtonHTMLAttributes,
  type ReactNode,
  type InputHTMLAttributes,
  type SelectHTMLAttributes,
  type TextareaHTMLAttributes,
  useState,
} from "react";
import {
  AlertTriangle,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Info,
  Search,
  XCircle,
  type LucideIcon,
} from "lucide-react";
import { Link } from "react-router-dom";
import { ApiError, errorMessage } from "../api/client";
import { useHeaderTitle } from "../hooks/header";
import { parseDecimal } from "../lib/decimal";
import { SuggestRow, useSuggestFocus, type SuggestProps } from "./Suggestions";

// ---------- Pulsanti ----------
interface BtnProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: "primary" | "secondary" | "danger" | "ghost";
  size?: "lg" | "md" | "sm";
  /** Operazione in corso: il pulsante si disabilita (anti doppio clic). */
  busy?: boolean;
  /** Icona a sinistra (decorativa: il nome accessibile resta il testo). */
  icon?: LucideIcon;
  /** Occupa tutta la larghezza. */
  block?: boolean;
}
export function Button({
  variant = "secondary",
  size = "md",
  busy,
  disabled,
  className = "",
  children,
  type = "button",
  icon: Icon,
  block,
  ...rest
}: BtnProps) {
  return (
    <button
      type={type}
      className={`btn btn-${variant} ${size === "sm" ? "btn-sm" : size === "lg" ? "btn-lg" : ""} ${block ? "btn-block" : ""} ${className}`}
      disabled={disabled || busy}
      aria-busy={busy || undefined}
      {...rest}
    >
      {busy ? (
        <span className="spinner" aria-hidden="true" />
      ) : Icon ? (
        <Icon size={20} strokeWidth={2.25} aria-hidden="true" />
      ) : null}
      {children}
    </button>
  );
}

/** Pulsante tondo con sola icona: `label` è obbligatoria (nome accessibile). */
export function IconButton({
  icon: Icon,
  label,
  filled,
  className = "",
  type = "button",
  ...rest
}: Omit<ButtonHTMLAttributes<HTMLButtonElement>, "children"> & {
  icon: LucideIcon;
  label: string;
  filled?: boolean;
}) {
  return (
    <button
      type={type}
      className={`icon-btn ${filled ? "filled" : ""} ${className}`}
      aria-label={label}
      title={label}
      {...rest}
    >
      <Icon size={22} strokeWidth={2.25} aria-hidden="true" />
    </button>
  );
}

/** Contenitore a scheda. */
export function Card({
  children,
  className = "",
  as: Tag = "section",
  ...rest
}: {
  children: ReactNode;
  className?: string;
  as?: "section" | "div" | "article";
} & React.HTMLAttributes<HTMLElement>) {
  return (
    <Tag className={`card ${className}`} {...rest}>
      {children}
    </Tag>
  );
}

/** Riga di una lista raggruppata: icona, titolo, sottotitolo, valore a destra. */
export function ListItem({
  title,
  sub,
  icon: Icon,
  end,
  to,
  onClick,
  chevron,
}: {
  title: ReactNode;
  sub?: ReactNode;
  icon?: LucideIcon;
  end?: ReactNode;
  to?: string;
  onClick?: () => void;
  chevron?: boolean;
}) {
  const inner = (
    <>
      {Icon && (
        <span className="list-item-icon">
          <Icon size={20} strokeWidth={2.2} aria-hidden="true" />
        </span>
      )}
      <span className="list-item-main">
        <span className="list-item-title">{title}</span>
        {sub && <span className="list-item-sub">{sub}</span>}
      </span>
      {(end || chevron) && (
        <span className="list-item-end">
          {end}
          {chevron && <ChevronRight size={18} aria-hidden="true" />}
        </span>
      )}
    </>
  );
  return (
    <li>
      {to ? (
        <Link to={to} className="list-item">
          {inner}
        </Link>
      ) : onClick ? (
        <button type="button" className="list-item" onClick={onClick}>
          {inner}
        </button>
      ) : (
        <div className="list-item">{inner}</div>
      )}
    </li>
  );
}

/** Numero grande e leggibile a colpo d'occhio (cifre tabulari). */
export function Stat({
  label,
  value,
  unit,
  hint,
  small,
}: {
  label: string;
  value: ReactNode;
  unit?: string;
  hint?: ReactNode;
  small?: boolean;
}) {
  return (
    <div className={`stat ${small ? "stat-sm" : ""}`}>
      <span className="stat-label">{label}</span>
      <span className="stat-value">
        {value}
        {unit ? <small>{unit}</small> : null}
      </span>
      {hint ? <span className="stat-hint">{hint}</span> : null}
    </div>
  );
}

/** Link di ritorno in stile navigazione nativa: «‹ Ricette». */
export function BackLink({ to, children }: { to: string; children: ReactNode }) {
  return (
    <Link to={to} className="back-link">
      <ChevronLeft size={22} strokeWidth={2.4} aria-hidden="true" />
      {children}
    </Link>
  );
}

/** Campo di ricerca con lente. `label` è il nome accessibile. */
export function SearchField({
  label,
  value,
  onChange,
  placeholder,
  className = "",
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
  className?: string;
}) {
  return (
    <div className={`search-field ${className}`}>
      <Search size={20} aria-hidden="true" />
      <input
        type="search"
        aria-label={label}
        placeholder={placeholder ?? label}
        value={value}
        onChange={(e) => onChange(e.target.value)}
      />
    </div>
  );
}

/** Scelta singola a pillole che scorrono in orizzontale (es. filtro per stato). */
export function ChipFilter<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: { value: T; label: string }[];
  onChange: (v: T) => void;
}) {
  return (
    <div className="chip-filter" role="radiogroup" aria-label={label}>
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          role="radio"
          aria-checked={value === o.value}
          className={value === o.value ? "pill on" : "pill"}
          onClick={() => onChange(o.value)}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function Skeleton({
  className = "",
  style,
}: {
  className?: string;
  style?: React.CSSProperties;
}) {
  return <span className={`skeleton ${className}`} style={style} aria-hidden="true" />;
}

// ---------- Campi ----------
export function fieldError(error: unknown, name: string): string | undefined {
  if (error instanceof ApiError && error.kind === "validation")
    return error.fieldErrors[name]?.join(" ");
  return undefined;
}
/** Errori di validazione non associati a un campo noto (da mostrare sopra il modulo). */
export function formLevelError(error: unknown, knownFields: string[]): string | undefined {
  if (!(error instanceof ApiError)) return error ? errorMessage(error) : undefined;
  if (error.kind !== "validation") return errorMessage(error);
  const rest = Object.entries(error.fieldErrors).filter(
    ([k]) => !knownFields.some((f) => k === f || k.startsWith(`${f}.`)),
  );
  const parts = [
    error.detail,
    ...rest.map(([k, v]) => (k === "non_field_errors" ? v.join(" ") : `${k}: ${v.join(" ")}`)),
  ].filter(Boolean);
  return parts.join(" · ") || undefined;
}

interface FieldProps {
  label: string;
  error?: string;
  hint?: ReactNode;
  required?: boolean;
  className?: string;
  /** Indizi toccabili sotto al campo, visibili finché il campo ha il fuoco. */
  suggest?: SuggestProps;
  children: (p: {
    id: string;
    "aria-describedby"?: string;
    "aria-invalid"?: boolean;
    "aria-required"?: boolean;
  }) => ReactNode;
}
export function Field({
  label,
  error,
  hint,
  required,
  className = "",
  suggest,
  children,
}: FieldProps) {
  const id = useId();
  const descId = `${id}-d`;
  const hasDesc = !!(error || hint);
  const sg = useSuggestFocus();
  const showSuggest = sg.open && suggest && !suggest.off;
  return (
    <div
      className={`field ${className}`}
      ref={sg.ref}
      {...(suggest && !suggest.off ? sg.handlers : {})}
    >
      <label htmlFor={id} className="field-label">
        {label}
        {required ? <span aria-hidden="true"> *</span> : null}
      </label>
      {children({
        id,
        "aria-describedby": hasDesc ? descId : undefined,
        "aria-invalid": error ? true : undefined,
        "aria-required": required || undefined,
      })}
      {hasDesc && (
        <div id={descId} className="field-desc">
          {error && (
            <p className="field-error" role="alert">
              {error}
            </p>
          )}
          {hint && <p className="field-hint">{hint}</p>}
        </div>
      )}
      {showSuggest ? <SuggestRow chips={suggest.chips} note={suggest.note} /> : null}
    </div>
  );
}

type BaseProps = {
  label: string;
  error?: string;
  hint?: ReactNode;
  className?: string;
  suggest?: SuggestProps;
};

export function TextField({
  label,
  error,
  hint,
  className,
  required,
  suggest,
  ...rest
}: BaseProps & InputHTMLAttributes<HTMLInputElement>) {
  return (
    <Field
      label={label}
      error={error}
      hint={hint}
      required={required}
      className={className}
      suggest={suggest}
    >
      {(p) => <input type="text" enterKeyHint="next" {...p} {...rest} />}
    </Field>
  );
}

/** Campo numerico: tastiera numerica, accetta virgola e punto. `value` è il testo digitato. */
export function DecimalField({
  label,
  value,
  onChange,
  error,
  hint,
  unit,
  required,
  className,
  allowNegative,
  disabled,
  placeholder,
  integer,
  onBlur,
  selectOnFocus,
  suggest,
}: {
  suggest?: SuggestProps;
  onBlur?: () => void;
  /** Toccando il campo si seleziona il numero: per cambiarlo basta scrivere quello nuovo. */
  selectOnFocus?: boolean;
  label: string;
  value: string;
  onChange: (v: string) => void;
  error?: string;
  hint?: ReactNode;
  unit?: string;
  required?: boolean;
  className?: string;
  allowNegative?: boolean;
  disabled?: boolean;
  placeholder?: string;
  integer?: boolean;
}) {
  const parsed = parseDecimal(value);
  const invalid =
    value.trim() !== "" &&
    (parsed === null ||
      (!allowNegative && parsed.startsWith("-")) ||
      (integer && parsed.includes(".")));
  return (
    <Field
      label={label}
      error={
        error ??
        (invalid
          ? integer
            ? "Inserisci un numero intero."
            : "Inserisci un numero (es. 1,5)."
          : undefined)
      }
      hint={hint}
      required={required}
      className={className}
      suggest={suggest}
    >
      {(p) => (
        <span className="with-unit">
          <input
            type="text"
            inputMode={integer ? "numeric" : "decimal"}
            enterKeyHint="done"
            autoComplete="off"
            value={value}
            disabled={disabled}
            placeholder={placeholder}
            onChange={(e) => onChange(e.target.value)}
            onBlur={onBlur}
            onFocus={selectOnFocus ? (e) => e.currentTarget.select() : undefined}
            {...p}
          />
          {unit ? <span className="unit">{unit}</span> : null}
        </span>
      )}
    </Field>
  );
}

export function SelectField({
  label,
  error,
  hint,
  className,
  required,
  suggest,
  children,
  ...rest
}: BaseProps & SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <Field
      label={label}
      error={error}
      hint={hint}
      required={required}
      className={className}
      suggest={suggest}
    >
      {(p) => (
        <select {...p} {...rest}>
          {children}
        </select>
      )}
    </Field>
  );
}

export function TextAreaField({
  label,
  error,
  hint,
  className,
  required,
  ...rest
}: BaseProps & TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return (
    <Field label={label} error={error} hint={hint} required={required} className={className}>
      {(p) => <textarea rows={3} {...p} {...rest} />}
    </Field>
  );
}

export function CheckField({
  label,
  checked,
  onChange,
  hint,
  disabled,
}: {
  label: ReactNode;
  checked: boolean;
  onChange: (v: boolean) => void;
  hint?: ReactNode;
  disabled?: boolean;
}) {
  return (
    <label className="check">
      <input
        type="checkbox"
        checked={checked}
        disabled={disabled}
        onChange={(e) => onChange(e.target.checked)}
      />
      <span>
        {label}
        {hint ? <span className="field-hint block">{hint}</span> : null}
      </span>
    </label>
  );
}

// ---------- Varie ----------
export function Badge({
  tone = "neutral",
  children,
  title,
  dashed,
}: {
  tone?: "neutral" | "ok" | "warn" | "err" | "info";
  children: ReactNode;
  title?: string;
  dashed?: boolean;
}) {
  return (
    <span className={`badge badge-${tone} ${dashed ? "badge-dashed" : ""}`} title={title}>
      {children}
    </span>
  );
}

/** Segnaposto di caricamento: scheletro al posto dello spinner (la scritta resta per i lettori di schermo). */
export function Spinner({ label = "Caricamento…" }: { label?: string }) {
  return (
    <div className="loading skeleton-stack" role="status" aria-busy="true">
      <span className="sr-only">{label}</span>
      <Skeleton className="skeleton-line" style={{ width: "46%", height: 22 }} />
      <Skeleton className="skeleton-block" />
      <Skeleton className="skeleton-block" />
    </div>
  );
}

export function Banner({
  tone = "info",
  children,
  role,
}: {
  tone?: "info" | "warn" | "err" | "ok";
  children: ReactNode;
  role?: "alert" | "status";
}) {
  const Icon =
    tone === "err"
      ? XCircle
      : tone === "warn"
        ? AlertTriangle
        : tone === "ok"
          ? CheckCircle2
          : Info;
  return (
    <div className={`banner banner-${tone}`} role={role ?? (tone === "err" ? "alert" : undefined)}>
      <Icon size={20} strokeWidth={2.25} aria-hidden="true" />
      <div className="banner-body">{children}</div>
    </div>
  );
}

export function ErrorBox({ error, onRetry }: { error: unknown; onRetry?: () => void }) {
  return (
    <Banner tone="err" role="alert">
      <div>{errorMessage(error)}</div>
      {onRetry && (
        <Button size="sm" onClick={onRetry}>
          Riprova
        </Button>
      )}
    </Banner>
  );
}

export function QueryState({
  query,
  children,
  loadingLabel,
}: {
  query: { isLoading: boolean; isError: boolean; error: unknown; refetch: () => unknown };
  children: ReactNode;
  loadingLabel?: string;
}) {
  if (query.isLoading) return <Spinner label={loadingLabel} />;
  if (query.isError) return <ErrorBox error={query.error} onRetry={() => void query.refetch()} />;
  return <>{children}</>;
}

export function EmptyState({
  title,
  children,
  icon: Icon,
}: {
  title: string;
  children?: ReactNode;
  icon?: LucideIcon;
}) {
  return (
    <div className="empty">
      {Icon && (
        <span className="empty-icon">
          <Icon size={32} strokeWidth={1.8} aria-hidden="true" />
        </span>
      )}
      <p className="empty-title">{title}</p>
      {children}
    </div>
  );
}

export function Collapsible({
  summary,
  children,
  defaultOpen,
}: {
  summary: ReactNode;
  children: ReactNode;
  defaultOpen?: boolean;
}) {
  const [open, setOpen] = useState(!!defaultOpen);
  const id = useId();
  return (
    <div className="collapsible">
      <button
        type="button"
        className="collapsible-btn"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen(!open)}
      >
        <ChevronRight size={18} strokeWidth={2.5} aria-hidden="true" />
        {summary}
      </button>
      {open && (
        <div id={id} className="collapsible-body">
          {children}
        </div>
      )}
    </div>
  );
}

export function PageHeader({
  title,
  actions,
  children,
}: {
  title: string;
  actions?: ReactNode;
  children?: ReactNode;
}) {
  const ref = useRef<HTMLHeadingElement>(null);
  useHeaderTitle(title, ref);
  return (
    <header className="page-header">
      <div className="row between">
        <h1 className="page-title" ref={ref}>
          {title}
        </h1>
        {actions ? <div className="row">{actions}</div> : null}
      </div>
      {children}
    </header>
  );
}

/** Errore a livello di modulo (non legato a un campo); non mostra nulla se non c'è. */
export function FormError({ error, known = [] }: { error: unknown; known?: string[] }) {
  const msg = error ? formLevelError(error, known) : undefined;
  return msg ? <Banner tone="err">{msg}</Banner> : null;
}

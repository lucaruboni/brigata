import {
  useId,
  type ButtonHTMLAttributes,
  type ReactNode,
  type InputHTMLAttributes,
  type SelectHTMLAttributes,
  type TextareaHTMLAttributes,
  useState,
} from "react";
import { ApiError, errorMessage } from "../api/client";
import { parseDecimal } from "../lib/decimal";

// ---------- Pulsanti ----------
interface BtnProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: "primary" | "secondary" | "danger" | "ghost";
  size?: "md" | "sm";
  /** Operazione in corso: il pulsante si disabilita (anti doppio clic). */
  busy?: boolean;
}
export function Button({
  variant = "secondary",
  size = "md",
  busy,
  disabled,
  className = "",
  children,
  type = "button",
  ...rest
}: BtnProps) {
  return (
    <button
      type={type}
      className={`btn btn-${variant} ${size === "sm" ? "btn-sm" : ""} ${className}`}
      disabled={disabled || busy}
      aria-busy={busy || undefined}
      {...rest}
    >
      {busy ? <span className="spinner" aria-hidden="true" /> : null}
      {children}
    </button>
  );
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
  children: (p: {
    id: string;
    "aria-describedby"?: string;
    "aria-invalid"?: boolean;
    "aria-required"?: boolean;
  }) => ReactNode;
}
export function Field({ label, error, hint, required, className = "", children }: FieldProps) {
  const id = useId();
  const descId = `${id}-d`;
  const hasDesc = !!(error || hint);
  return (
    <div className={`field ${className}`}>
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
        <div id={descId}>
          {error && (
            <p className="field-error" role="alert">
              {error}
            </p>
          )}
          {hint && <p className="field-hint">{hint}</p>}
        </div>
      )}
    </div>
  );
}

type BaseProps = { label: string; error?: string; hint?: ReactNode; className?: string };

export function TextField({
  label,
  error,
  hint,
  className,
  required,
  ...rest
}: BaseProps & InputHTMLAttributes<HTMLInputElement>) {
  return (
    <Field label={label} error={error} hint={hint} required={required} className={className}>
      {(p) => <input type="text" {...p} {...rest} />}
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
}: {
  onBlur?: () => void;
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
    >
      {(p) => (
        <span className="with-unit">
          <input
            type="text"
            inputMode={integer ? "numeric" : "decimal"}
            autoComplete="off"
            value={value}
            disabled={disabled}
            placeholder={placeholder}
            onChange={(e) => onChange(e.target.value)}
            onBlur={onBlur}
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
  children,
  ...rest
}: BaseProps & SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <Field label={label} error={error} hint={hint} required={required} className={className}>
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

export function Spinner({ label = "Caricamento…" }: { label?: string }) {
  return (
    <div className="loading" role="status">
      <span className="spinner" aria-hidden="true" /> {label}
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
  return (
    <div className={`banner banner-${tone}`} role={role ?? (tone === "err" ? "alert" : undefined)}>
      {children}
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

export function EmptyState({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="empty">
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
        <span aria-hidden="true">{open ? "▾" : "▸"}</span> {summary}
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
  return (
    <header className="page-header">
      <div className="row between">
        <h1 className="page-title">{title}</h1>
        <div className="row">{actions}</div>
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

import { AlertCircle, Check, CircleDot, Loader2 } from "lucide-react";
import { saveStatusText, useSave } from "../hooks/save";

/** Stato di salvataggio globale: "Salvataggio…", "Salvato alle HH:MM", "Errore: non salvato — Riprova". */
export function SaveStatus() {
  const { state, dirty, retry } = useSave();
  const text = saveStatusText(state, dirty);
  const unsaved = dirty && state.phase !== "saving";
  const cls =
    state.phase === "error"
      ? "save-status save-error"
      : unsaved
        ? "save-status save-dirty"
        : "save-status";
  return (
    <div className={cls} role="status" aria-live="polite" data-phase={state.phase}>
      {text && state.phase === "saving" && (
        <Loader2 size={14} className="spinner-icon" aria-hidden="true" />
      )}
      {text && state.phase === "error" && <AlertCircle size={14} aria-hidden="true" />}
      {text && state.phase !== "error" && state.phase !== "saving" && unsaved && (
        <CircleDot size={14} aria-hidden="true" />
      )}
      {text && state.phase === "saved" && !dirty && <Check size={14} aria-hidden="true" />}
      {text}
      {state.phase === "error" && (
        <>
          {" — "}
          {state.canRetry ? (
            <button type="button" className="link-btn" onClick={retry}>
              Riprova
            </button>
          ) : (
            <span>{state.error}</span>
          )}
          {state.canRetry && <span className="sr-only"> {state.error}</span>}
        </>
      )}
    </div>
  );
}

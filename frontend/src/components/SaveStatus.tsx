import { saveStatusText, useSave } from "../hooks/save";

/** Stato di salvataggio globale: "Salvataggio…", "Salvato alle HH:MM", "Errore: non salvato — Riprova". */
export function SaveStatus() {
  const { state, dirty, retry } = useSave();
  const text = saveStatusText(state, dirty);
  const cls =
    state.phase === "error"
      ? "save-status save-error"
      : dirty && state.phase !== "saving"
        ? "save-status save-dirty"
        : "save-status";
  return (
    <div className={cls} role="status" aria-live="polite" data-phase={state.phase}>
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

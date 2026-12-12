import { AlertTriangle, Info, OctagonAlert } from "lucide-react";
import type { PlanWarning } from "../../api/types";
import { INFO_WARNINGS, SEVERE_WARNINGS, normalizeWarning, warningText } from "../../lib/labels";
import { Badge } from "../../components/ui";

/** Avvisi del motore: testo = message, stile in base al code. Righe compatte: icona + testo. */
export function WarningList({
  warnings,
  inline,
}: {
  warnings: (string | PlanWarning)[] | undefined;
  inline?: boolean;
}) {
  if (!warnings || warnings.length === 0) return null;
  return (
    <ul className={inline ? "pl-warns pl-warns-inline" : "pl-warns"}>
      {warnings.map((w, i) => {
        const n = normalizeWarning(w);
        const severe = SEVERE_WARNINGS.has(n.code);
        return (
          <li
            key={`${n.code}-${i}`}
            className={severe ? "pl-warn pl-warn-severe" : "pl-warn"}
            data-code={n.code || undefined}
          >
            {severe ? (
              <OctagonAlert size={16} aria-hidden="true" />
            ) : INFO_WARNINGS.has(n.code) ? (
              <Info size={16} aria-hidden="true" />
            ) : (
              <AlertTriangle size={16} aria-hidden="true" />
            )}
            <span>{warningText(w)}</span>
          </li>
        );
      })}
    </ul>
  );
}

/** Un badge per tipo di avviso (i duplicati dello stesso testo si fondono); il messaggio completo è nel title. */
export function WarningBadges({ warnings }: { warnings: (string | PlanWarning)[] | undefined }) {
  if (!warnings?.length) return null;
  const seen = new Set<string>();
  return (
    <>
      {warnings.map((w, i) => {
        const n = normalizeWarning(w);
        const text = n.code ? warningText({ code: n.code, message: "" }) : n.message;
        if (seen.has(text)) return null;
        seen.add(text);
        return (
          <Badge
            key={`${n.code}-${i}`}
            tone={SEVERE_WARNINGS.has(n.code) ? "err" : INFO_WARNINGS.has(n.code) ? "info" : "warn"}
            title={n.message}
          >
            {text}
          </Badge>
        );
      })}
    </>
  );
}

import { AlertTriangle, OctagonAlert } from "lucide-react";
import type { PlanWarning } from "../../api/types";
import { SEVERE_WARNINGS, normalizeWarning, warningText } from "../../lib/labels";
import { Badge } from "../../components/ui";

/** Avvisi del motore: testo = message, stile in base al code. */
export function WarningList({
  warnings,
  inline,
}: {
  warnings: (string | PlanWarning)[] | undefined;
  inline?: boolean;
}) {
  if (!warnings || warnings.length === 0) return null;
  return (
    <ul className={inline ? "warn-inline" : "warn-list"}>
      {warnings.map((w, i) => {
        const n = normalizeWarning(w);
        const severe = SEVERE_WARNINGS.has(n.code);
        return (
          <li
            key={`${n.code}-${i}`}
            className={severe ? "warn-severe" : "warn-soft"}
            data-code={n.code || undefined}
          >
            {severe ? (
              <OctagonAlert size={18} aria-hidden="true" />
            ) : (
              <AlertTriangle size={18} aria-hidden="true" />
            )}
            <span>{warningText(w)}</span>
          </li>
        );
      })}
    </ul>
  );
}

export function WarningBadges({ warnings }: { warnings: (string | PlanWarning)[] | undefined }) {
  if (!warnings?.length) return null;
  return (
    <>
      {warnings.map((w, i) => {
        const n = normalizeWarning(w);
        return (
          <Badge
            key={`${n.code}-${i}`}
            tone={SEVERE_WARNINGS.has(n.code) ? "err" : "warn"}
            title={n.message}
          >
            {n.code ? warningText({ code: n.code, message: "" }) : n.message}
          </Badge>
        );
      })}
    </>
  );
}

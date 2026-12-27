/** Fogli del percorso: scelta della ricetta (aggiungi / cambia) e scelta di «Da dove prendo i piatti». */
import { useState } from "react";
import { ChevronRight } from "lucide-react";
import type { Course, MenuCycle, Recipe, Service, ServiceType, Serving } from "../../../api/types";
import { Dialog } from "../../../components/Dialog";
import { Sheet } from "../../../components/Sheet";
import { Banner, ErrorBox, Spinner } from "../../../components/ui";
import { formatDateShort } from "../../../lib/dates";
import { COURSE_SINGULAR, SERVICE_LABEL, SERVING_WORD } from "../../../lib/labels";
import { plural } from "../../../lib/plural";
import { RecipeForm } from "../../shared/RecipeForm";
import { cycleSlot, type Origin } from "./model";

const norm = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
const SERVINGS: Serving[] = ["tutti", "alternativa", "buffet"];
const MAX_ROWS = 60;

export function RecipeSheet({
  sid,
  title,
  course,
  recipes,
  recipesState,
  onPick,
  onClose,
  serving,
  busy,
  error,
  currentRecipe,
}: {
  sid: number;
  title: string;
  course: Course;
  recipes: Recipe[];
  /** Stato del caricamento: senza ricette lette non si dice «nessuna ricetta». */
  recipesState?: { isLoading: boolean; isError: boolean; error: unknown; refetch: () => unknown };
  onPick: (r: Recipe) => void;
  onClose: () => void;
  /** Solo per «Aggiungi»: come si serve il piatto nuovo (parte dal valore degli altri della portata). */
  serving?: { value: Serving; onChange: (s: Serving) => void };
  busy?: boolean;
  error?: string | null;
  currentRecipe?: number;
}) {
  const [q, setQ] = useState<string | null>(null);
  const [all, setAll] = useState(false);
  const [creating, setCreating] = useState(false);
  const active = recipes.filter((r) => r.active && r.id !== currentRecipe);
  const query = (q ?? "").trim();
  const pool = query
    ? active.filter((r) => norm(r.name).includes(norm(query)))
    : all
      ? active
      : active.filter((r) => r.category === course && !r.is_base);
  const rows = [...pool]
    .sort(
      (a, b) =>
        Number(b.category === course) - Number(a.category === course) ||
        Number(!!a.is_base) - Number(!!b.is_base) ||
        a.name.localeCompare(b.name, "it"),
    )
    .slice(0, MAX_ROWS);
  return (
    <Sheet title={title} onClose={onClose}>
      <div className="sv-sheet">
        {serving && (
          <div className="sv-serving" role="group" aria-label="Come si serve">
            <span className="sv-serving-label">Come si serve</span>
            <div className="sv-seg">
              {SERVINGS.map((s) => (
                <button
                  key={s}
                  type="button"
                  className="sv-seg-btn"
                  aria-pressed={serving.value === s}
                  onClick={() => serving.onChange(s)}
                >
                  {SERVING_WORD[s][0].toUpperCase() + SERVING_WORD[s].slice(1)}
                </button>
              ))}
            </div>
          </div>
        )}
        {q === null ? (
          <button type="button" className="sv-search-btn" onClick={() => setQ("")}>
            Cerca una ricetta
          </button>
        ) : (
          <input
            className="sv-search"
            type="search"
            aria-label="Cerca una ricetta"
            placeholder="Scrivi il nome del piatto…"
            value={q}
            autoFocus
            onChange={(e) => setQ(e.target.value)}
          />
        )}
        {error && (
          <Banner tone="err" role="alert">
            {error}
          </Banner>
        )}
        {recipesState?.isError && (
          <ErrorBox error={recipesState.error} onRetry={() => void recipesState.refetch()} />
        )}
        {recipesState?.isLoading && <Spinner label="Carico le ricette…" />}
        <ul className="sv-picks">
          {rows.map((r) => (
            <li key={r.id}>
              <button type="button" className="sv-pick" disabled={busy} onClick={() => onPick(r)}>
                <span>{r.name}</span>
                <small>
                  {r.is_base ? "Base" : (COURSE_SINGULAR[r.category as Course] ?? r.category)}
                </small>
              </button>
            </li>
          ))}
          {rows.length === 0 && !recipesState?.isError && !recipesState?.isLoading && (
            <li className="sv-empty">
              {query ? "Nessuna ricetta con questo nome." : "Nessuna ricetta in questa categoria."}
            </li>
          )}
        </ul>
        {!query && !all && (
          <button type="button" className="sv-more" onClick={() => setAll(true)}>
            Tutte le ricette
            <ChevronRight size={18} aria-hidden="true" />
          </button>
        )}
        <button type="button" className="sv-more" onClick={() => setCreating(true)}>
          Crea ricetta veloce
          <ChevronRight size={18} aria-hidden="true" />
        </button>
      </div>
      {creating && (
        <Dialog title="Nuova ricetta veloce" wide onClose={() => setCreating(false)}>
          <p className="muted">
            Inserisci almeno nome, porzioni e gli ingredienti principali. Potrai completarla dopo da
            «Ricette».
          </p>
          <RecipeForm
            sid={sid}
            initialName={query}
            initialCategory={course}
            onCancel={() => setCreating(false)}
            onSaved={(r) => {
              setCreating(false);
              onPick(r);
            }}
          />
        </Dialog>
      )}
    </Sheet>
  );
}

const dayName = (iso: string) => formatDateShort(iso);

/** Elenco delle origini possibili; un tocco sceglie. */
export function SourceList({
  cycles,
  date,
  type,
  copyServices,
  copyLoading,
  onPick,
}: {
  cycles: MenuCycle[];
  date: string;
  type: ServiceType;
  copyServices: Service[];
  copyLoading: boolean;
  onPick: (o: Origin, label: string) => void;
}) {
  const [showCopy, setShowCopy] = useState(false);
  const copies = copyServices
    .filter((s) => s.dishes.length > 0 && !(s.date === date && s.service_type === type))
    .sort(
      (a, b) =>
        Math.abs(Date.parse(a.date) - Date.parse(date)) -
        Math.abs(Date.parse(b.date) - Date.parse(date)),
    )
    .slice(0, 40);
  return (
    <ul className="sv-sources">
      {cycles
        .filter((c) => c.active)
        .map((c) => {
          const { day, dishes } = cycleSlot(c, date, type);
          const none = dishes.length === 0;
          return (
            <li key={c.id}>
              <button
                type="button"
                className="sv-source"
                disabled={none}
                onClick={() => onPick({ kind: "ciclo", cycleId: c.id }, c.name)}
              >
                <span>
                  {c.name}
                  <small>
                    {none
                      ? `giorno ${day} · nessun piatto in questo giorno`
                      : `giorno ${day} · ${plural(dishes.length, "piatto", "piatti")}`}
                  </small>
                </span>
              </button>
            </li>
          );
        })}
      <li>
        <button
          type="button"
          className="sv-source"
          aria-expanded={showCopy}
          onClick={() => setShowCopy(!showCopy)}
        >
          <span>
            Copia da un altro giorno
            <small>Porta qui i piatti di un servizio già pianificato</small>
          </span>
          <ChevronRight size={18} aria-hidden="true" />
        </button>
        {showCopy &&
          (copyLoading ? (
            <Spinner label="Cerco i servizi pianificati…" />
          ) : copies.length === 0 ? (
            <p className="sv-empty">Non ci sono servizi con dei piatti da copiare.</p>
          ) : (
            <ul className="sv-sources sv-sources-sub">
              {copies.map((s) => (
                <li key={s.id}>
                  <button
                    type="button"
                    className="sv-source"
                    onClick={() =>
                      onPick(
                        { kind: "copia", serviceId: s.id },
                        `${dayName(s.date)} · ${SERVICE_LABEL[s.service_type]}`,
                      )
                    }
                  >
                    <span>
                      {dayName(s.date)} · {SERVICE_LABEL[s.service_type]}
                      <small>{plural(s.dishes.length, "piatto", "piatti")}</small>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          ))}
      </li>
      <li>
        <button
          type="button"
          className="sv-source"
          onClick={() => onPick({ kind: "zero" }, "Lista vuota")}
        >
          <span>
            Lista vuota
            <small>Aggiungi i piatti uno alla volta</small>
          </span>
        </button>
      </li>
    </ul>
  );
}

export function SourceSheet(
  props: React.ComponentProps<typeof SourceList> & { onClose: () => void },
) {
  const { onClose, onPick, ...rest } = props;
  return (
    <Sheet title="Da dove prendo i piatti" onClose={onClose}>
      <SourceList
        {...rest}
        onPick={(o, l) => {
          onPick(o, l);
          onClose();
        }}
      />
    </Sheet>
  );
}

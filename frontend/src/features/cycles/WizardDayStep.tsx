import { useRef, useState } from "react";
import type { Course, Recipe, ServiceType } from "../../api/types";
import { Dialog } from "../../components/Dialog";
import { Badge, Button } from "../../components/ui";
import {
  COURSES,
  COURSE_LABEL,
  COURSE_SINGULAR,
  SERVICE_LABEL,
  SERVING_LABEL,
} from "../../lib/labels";
import { plural } from "../../lib/plural";
import { RecipeForm } from "../shared/RecipeForm";
import { SlotInput, pickAndFocusNext } from "./SlotInput";
import {
  addSlot,
  clearDay,
  copyFromPrevious,
  dayStatus,
  lengthOf,
  removeSlot,
  setSlotRecipe,
  slotsFor,
  weekdayOfDay,
  type Slot,
  type WizardState,
} from "./wizardModel";

/** Passo «Giorno per giorno»: caselle dello schema, da riempire digitando il nome del piatto. */
export function WizardDayStep({
  sid,
  state,
  setState,
  recipes,
}: {
  sid: number;
  state: WizardState;
  setState: (fn: (s: WizardState) => WizardState) => void;
  recipes: Recipe[];
}) {
  const length = lengthOf(state);
  const day = Math.min(Math.max(1, state.currentDay), length);
  const box = useRef<HTMLDivElement>(null);
  const [creating, setCreating] = useState<{
    service: ServiceType;
    slot: Slot;
    name: string;
  } | null>(null);
  const goto = (d: number) =>
    setState((s) => ({ ...s, currentDay: Math.min(Math.max(1, d), length) }));
  const status = dayStatus(state, day);

  return (
    <div className="wz-day" ref={box}>
      <div className="wz-daynav">
        <Button size="sm" onClick={() => goto(day - 1)} disabled={day <= 1}>
          ← Giorno {day - 1 || ""}
        </Button>
        <div className="wz-daytitle" aria-live="polite">
          <h3>
            Giorno {day} di {length}
          </h3>
          <span className="muted">
            {weekdayOfDay(state.start, day)} ·{" "}
            {status.empty === 0
              ? "completo"
              : `${plural(status.empty, "casella vuota", "caselle vuote")}`}
          </span>
        </div>
        <Button size="sm" onClick={() => goto(day + 1)} disabled={day >= length}>
          Giorno {day < length ? day + 1 : ""} →
        </Button>
      </div>
      <ol className="wz-daychips" aria-label="Scegli il giorno">
        {Array.from({ length }, (_, i) => i + 1).map((d) => {
          const st = dayStatus(state, d);
          const cls = st.total > 0 && st.empty === 0 ? "done" : st.filled > 0 ? "part" : "";
          return (
            <li key={d}>
              <button
                type="button"
                className={`wz-daychip ${cls}`}
                aria-current={d === day ? "step" : undefined}
                aria-label={`Giorno ${d}: ${st.filled} caselle su ${st.total} compilate`}
                onClick={() => goto(d)}
              >
                {d}
              </button>
            </li>
          );
        })}
      </ol>
      <div className="wz-quick">
        <Button
          size="sm"
          disabled={day <= 1}
          onClick={() => setState((s) => copyFromPrevious(s, day))}
        >
          Copia dal giorno precedente
        </Button>
        <Button size="sm" onClick={() => setState((s) => clearDay(s, day))}>
          Svuota il giorno
        </Button>
      </div>

      {state.services.map((sv) => {
        const slots = slotsFor(state, day, sv);
        const fixed = state.fixed.filter((f) => f.services.includes(sv));
        return (
          <section key={sv} className="wz-service" aria-label={SERVICE_LABEL[sv]}>
            <h4 className="wz-service-title">{SERVICE_LABEL[sv]}</h4>
            {COURSES.map((course) => {
              const inCourse = slots.filter((s) => s.course === course);
              if (inCourse.length === 0) return null;
              return (
                <div key={course} className="wz-course">
                  <div className="wz-course-title">
                    {COURSE_LABEL[course]}
                    {inCourse[0].serving !== "alternativa" && (
                      <Badge>{SERVING_LABEL[inCourse[0].serving]}</Badge>
                    )}
                  </div>
                  {inCourse.map((slot, i) => (
                    <SlotInput
                      key={slot.key}
                      label={`${COURSE_SINGULAR[course]} ${i + 1} · ${SERVICE_LABEL[sv]} giorno ${day}`}
                      course={course}
                      recipes={recipes}
                      recipeName={slot.recipeName}
                      container={() => box.current}
                      onPick={(r) => setState((s) => setSlotRecipe(s, day, sv, slot.key, r))}
                      onCreate={(name) => setCreating({ service: sv, slot, name })}
                      onClear={() => setState((s) => setSlotRecipe(s, day, sv, slot.key, null))}
                      onRemove={() => setState((s) => removeSlot(s, day, sv, slot.key))}
                    />
                  ))}
                </div>
              );
            })}
            {fixed.length > 0 && (
              <p className="wz-fixed muted">Fissi: {fixed.map((f) => f.recipeName).join(", ")}</p>
            )}
            <div
              className="wz-addrow"
              role="group"
              aria-label={`Aggiungi una casella a ${SERVICE_LABEL[sv]}`}
            >
              <span className="muted">Aggiungi casella:</span>
              {COURSES.map((c: Course) => (
                <Button
                  key={c}
                  size="sm"
                  variant="ghost"
                  aria-label={`Aggiungi ${COURSE_SINGULAR[c].toLowerCase()} a ${SERVICE_LABEL[sv]}`}
                  onClick={() => setState((s) => addSlot(s, day, sv, c))}
                >
                  + {COURSE_SINGULAR[c]}
                </Button>
              ))}
            </div>
          </section>
        );
      })}

      {creating && (
        <Dialog title="Nuova ricetta veloce" wide onClose={() => setCreating(null)}>
          <p className="muted">
            Inserisci almeno nome, porzioni e gli ingredienti principali. Potrai completarla dopo da
            «Ricette».
          </p>
          <RecipeForm
            sid={sid}
            initialName={creating.name}
            initialCategory={creating.slot.course}
            onCancel={() => setCreating(null)}
            onSaved={(r) => {
              const { service, slot } = creating;
              setCreating(null);
              pickAndFocusNext(box.current, null, () =>
                setState((s) =>
                  setSlotRecipe(s, day, service, slot.key, { id: r.id, name: r.name }),
                ),
              );
            }}
          />
        </Dialog>
      )}
    </div>
  );
}

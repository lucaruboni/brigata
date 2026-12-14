import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import { errorMessage } from "../../api/client";
import { auth } from "../../api/resources";
import type { Membership, Recipe } from "../../api/types";
import { Sheet } from "../../components/Sheet";
import { Banner, Button, QueryState, SearchField, SelectField } from "../../components/ui";
import { ME_KEY, useAuth } from "../../hooks/auth";
import { useCycles, useRecipes } from "../../hooks/queries";
import { plural } from "../../lib/plural";
import { filterRecipes } from "../recipes/list";
import { CopyFlow } from "./CopyFlow";

export const MAX_RECIPES_PER_COPY = 500;

/** Alberghi in cui l'utente può scrivere (amministratore o responsabile cucina): destinazioni possibili. */
export function writableHotels(memberships: Membership[]): Membership[] {
  return memberships.filter(
    (m) => m.structure.kind !== "personale" && (m.role === "admin" || m.role === "chef"),
  );
}

interface Ctx {
  sid: number;
  name: string;
}

/** «Salva nel mio ricettario»: copia nel ricettario personale (lo crea se non c'è ancora). */
export function SaveToPersonalButton({
  from,
  recipeIds,
  cycleIds,
  label = "Salva nel mio ricettario",
}: {
  from: Ctx;
  recipeIds: number[];
  cycleIds?: number[];
  label?: string;
}) {
  const { user } = useAuth();
  const qc = useQueryClient();
  const [dest, setDest] = useState<Ctx | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const start = async () => {
    setError(null);
    const existing = user?.personal_structure;
    if (existing) {
      setDest({ sid: existing.id, name: existing.name });
      return;
    }
    setBusy(true);
    try {
      const created = await auth.createPersonalRicettario();
      await qc.invalidateQueries({ queryKey: ME_KEY });
      setDest({ sid: created.id, name: created.name });
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <Button
        busy={busy}
        disabled={recipeIds.length === 0 && !(cycleIds?.length ?? 0)}
        onClick={() => void start()}
      >
        {label}
      </Button>
      {error && (
        <Banner tone="err" role="alert">
          {error}
        </Banner>
      )}
      {dest && (
        <CopyFlow
          source={from.sid}
          sourceName={from.name}
          dest={dest.sid}
          destName={dest.name}
          recipeIds={recipeIds}
          cycleIds={cycleIds}
          onClose={() => setDest(null)}
        />
      )}
    </>
  );
}

/** «Porta in un albergo»: sceglie l'albergo (fra quelli in cui l'utente è admin o chef), poi anteprima. */
export function BringToHotelButton({
  from,
  recipeIds,
  cycleIds,
}: {
  from: Ctx;
  recipeIds: number[];
  cycleIds?: number[];
}) {
  const { user } = useAuth();
  const hotels = useMemo(() => writableHotels(user?.memberships ?? []), [user]);
  const [choosing, setChoosing] = useState(false);
  const [hotel, setHotel] = useState<number | "">("");
  const [dest, setDest] = useState<Ctx | null>(null);
  const picked = hotels.find((h) => h.structure.id === Number(hotel));
  return (
    <>
      <Button
        variant="primary"
        disabled={recipeIds.length === 0 && !(cycleIds?.length ?? 0)}
        onClick={() => {
          setHotel(hotels.length === 1 ? hotels[0].structure.id : "");
          setChoosing(true);
        }}
      >
        Porta in un albergo
      </Button>
      {choosing && (
        <Sheet
          title="Porta in un albergo"
          onClose={() => setChoosing(false)}
          footer={
            <>
              <Button onClick={() => setChoosing(false)}>Annulla</Button>
              <Button
                variant="primary"
                disabled={!picked}
                onClick={() => {
                  if (!picked) return;
                  setDest({ sid: picked.structure.id, name: picked.structure.name });
                  setChoosing(false);
                }}
              >
                Continua
              </Button>
            </>
          }
        >
          {hotels.length === 0 ? (
            <Banner tone="info">
              Non hai ancora un albergo in cui sei amministratore o responsabile cucina. Crea una
              cucina dal selettore in alto, poi torna qui.
            </Banner>
          ) : (
            <div className="stack">
              <p className="muted" style={{ margin: 0 }}>
                L'albergo riceve una <strong>copia</strong> delle ricette: da quel momento le due
                versioni sono indipendenti. Fornitori, prodotti e prezzi dell'albergo non cambiano.
              </p>
              <SelectField
                label="In quale albergo?"
                value={String(hotel)}
                onChange={(e) => setHotel(e.target.value ? Number(e.target.value) : "")}
              >
                <option value="">Scegli…</option>
                {hotels.map((h) => (
                  <option key={h.structure.id} value={h.structure.id}>
                    {h.structure.name}
                  </option>
                ))}
              </SelectField>
            </div>
          )}
        </Sheet>
      )}
      {dest && (
        <CopyFlow
          source={from.sid}
          sourceName={from.name}
          dest={dest.sid}
          destName={dest.name}
          recipeIds={recipeIds}
          cycleIds={cycleIds}
          onClose={() => setDest(null)}
        />
      )}
    </>
  );
}

function PersonalPicker({
  personal,
  onClose,
  onPick,
}: {
  personal: Ctx;
  onClose: () => void;
  onPick: (recipeIds: number[], cycleIds: number[]) => void;
}) {
  const recipes = useRecipes(personal.sid);
  const cycles = useCycles(personal.sid);
  const [q, setQ] = useState("");
  const [rs, setRs] = useState<Set<number>>(new Set());
  const [cs, setCs] = useState<Set<number>>(new Set());
  const list: Recipe[] = useMemo(
    () => filterRecipes(recipes.data ?? [], "tutte", q),
    [recipes.data, q],
  );
  const toggle = (set: Set<number>, id: number) => {
    const n = new Set(set);
    if (n.has(id)) n.delete(id);
    else n.add(id);
    return n;
  };
  const total = rs.size + cs.size;
  return (
    <Sheet
      title="Importa dal mio ricettario"
      onClose={onClose}
      wide
      footer={
        <>
          <Button onClick={onClose}>Annulla</Button>
          <Button
            variant="primary"
            disabled={total === 0 || rs.size > MAX_RECIPES_PER_COPY}
            onClick={() => onPick([...rs], [...cs])}
          >
            Continua{total > 0 ? ` (${total})` : ""}
          </Button>
        </>
      }
    >
      <div className="stack">
        <p className="muted" style={{ margin: 0 }}>
          Scegli le ricette e i menu ciclici da portare qui. Le preparazioni di base usate si
          aggiungono da sole.
        </p>
        <SearchField label="Cerca nel mio ricettario" value={q} onChange={setQ} />
        <QueryState query={recipes}>
          {list.length === 0 ? (
            <p className="muted">Nessuna ricetta nel tuo ricettario.</p>
          ) : (
            <>
              <div className="cp-selbar">
                <span>{plural(rs.size, "ricetta selezionata", "ricette selezionate")}</span>
                <button
                  type="button"
                  className="link-btn"
                  onClick={() => setRs(new Set(list.map((r) => r.id)))}
                >
                  Seleziona tutte ({list.length})
                </button>
                {rs.size > 0 && (
                  <button type="button" className="link-btn" onClick={() => setRs(new Set())}>
                    Deseleziona
                  </button>
                )}
              </div>
              <ul className="cp-list cp-scroll" aria-label="Ricette del mio ricettario">
                {list.map((r) => (
                  <li key={r.id} className="cp-row">
                    <label className="cp-pick">
                      <input
                        type="checkbox"
                        checked={rs.has(r.id)}
                        onChange={() => setRs(toggle(rs, r.id))}
                      />
                      <span className="cp-name">
                        {r.name}
                        {r.is_base && <span className="tag">Base</span>}
                      </span>
                    </label>
                  </li>
                ))}
              </ul>
            </>
          )}
        </QueryState>
        {(cycles.data?.length ?? 0) > 0 && (
          <>
            <h3 className="cp-h">Menu ciclici</h3>
            <ul className="cp-list" aria-label="Menu ciclici del mio ricettario">
              {cycles.data?.map((c) => (
                <li key={c.id} className="cp-row">
                  <label className="cp-pick">
                    <input
                      type="checkbox"
                      checked={cs.has(c.id)}
                      onChange={() => setCs(toggle(cs, c.id))}
                    />
                    <span className="cp-name">{c.name}</span>
                  </label>
                </li>
              ))}
            </ul>
          </>
        )}
      </div>
    </Sheet>
  );
}

/** «Importa dal mio ricettario» (in un albergo): sceglie cosa portare qui, poi anteprima. */
export function ImportFromPersonalButton({ into }: { into: Ctx }) {
  const { user } = useAuth();
  const personal = user?.personal_structure;
  const [picking, setPicking] = useState(false);
  const [chosen, setChosen] = useState<{ recipes: number[]; cycles: number[] } | null>(null);
  if (!personal) {
    return (
      <Link className="btn btn-secondary" to="/mio-ricettario">
        Importa dal mio ricettario
      </Link>
    );
  }
  return (
    <>
      <Button onClick={() => setPicking(true)}>Importa dal mio ricettario</Button>
      {picking && (
        <PersonalPicker
          personal={{ sid: personal.id, name: personal.name }}
          onClose={() => setPicking(false)}
          onPick={(recipes, cycles) => {
            setChosen({ recipes, cycles });
            setPicking(false);
          }}
        />
      )}
      {chosen && (
        <CopyFlow
          source={personal.id}
          sourceName={personal.name}
          dest={into.sid}
          destName={into.name}
          recipeIds={chosen.recipes}
          cycleIds={chosen.cycles}
          onClose={() => setChosen(null)}
        />
      )}
    </>
  );
}

import { vi } from "vitest";
import { render } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { SaveStatus } from "../../components/SaveStatus";
import { StructureContext } from "../../hooks/auth";
import { SaveProvider } from "../../hooks/save";
import type { CycleDish, MenuCycle, Recipe } from "../../api/types";

/**
 * Attrezzi per i test di pagina del percorso dei cicli: un «server» in memoria dietro `fetch` e il contesto
 * (struttura, salvataggio, indirizzo) che la pagina si aspetta. Solo nomi inventati.
 */

export const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

export const SETTINGS = {
  id: 1,
  name: "Albergo di prova",
  services: ["pranzo", "cena"],
  usual_covers: {},
  default_planning_mode: "misto",
  default_margin_percent: "5",
  buffet_min_display: false,
  buffet_learn_leftovers: false,
  buffet_trays: false,
  buffet_grams_per_head: false,
};

export const recipe = (id: number, name: string, category: Recipe["category"]): Recipe =>
  ({
    id,
    name,
    category,
    active: true,
    is_base: false,
    row_version: 1,
    current_version: { id, number: 1, lines: [] },
  }) as unknown as Recipe;

export const dish = (
  id: number,
  day: number,
  service: CycleDish["service_type"],
  course: CycleDish["course"],
  r: Recipe,
  extra: Partial<CycleDish> = {},
): CycleDish => ({
  id,
  day_index: day,
  service_type: service,
  course,
  recipe: r.id,
  recipe_name: r.name,
  serving: "alternativa",
  share_percent: null,
  min_portions: null,
  station: "",
  sort: 0,
  ...extra,
});

export interface Call {
  method: string;
  path: string;
  body?: Record<string, unknown>;
}

/** Stato del finto server: i cicli e le ricette che `fetch` restituisce e modifica. */
export class FakeServer {
  cycles: MenuCycle[] = [];
  recipes: Recipe[] = [];
  calls: Call[] = [];
  nextId = 100;
  /** Se impostata, decide la risposta a una richiesta prima del comportamento normale. */
  hook: ((c: Call) => Response | undefined | Promise<Response | undefined>) | null = null;

  posts(path: RegExp): Call[] {
    return this.calls.filter((c) => c.method === "POST" && path.test(c.path));
  }

  install(fetchMock: ReturnType<typeof vi.fn>) {
    fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
      const path = url.split("?")[0];
      const method = init?.method ?? "GET";
      const body = init?.body
        ? (JSON.parse(String(init.body)) as Record<string, unknown>)
        : undefined;
      const call: Call = { method, path, body };
      if (method !== "GET") this.calls.push(call);
      const hooked = await this.hook?.(call);
      if (hooked) return hooked;
      if (path.endsWith("/settings/")) return json(SETTINGS);
      if (path.endsWith("/recipes/") && method === "GET") return json(this.recipes);
      if (path.endsWith("/recipes/") && method === "POST") {
        const r = recipe(this.nextId++, String(body?.name), body?.category as Recipe["category"]);
        this.recipes.push(r);
        return json(r, 201);
      }
      if (path.endsWith("/cycles/") && method === "GET") return json(this.cycles);
      if (path.endsWith("/cycles/") && method === "POST") {
        const c: MenuCycle = {
          id: this.nextId++,
          name: String(body?.name),
          kind: body?.kind as MenuCycle["kind"],
          length_days: Number(body?.length_days),
          start_date: String(body?.start_date),
          notes: "",
          active: body?.active !== false,
          row_version: 1,
          dishes: [],
          courses: [],
        };
        this.cycles.push(c);
        return json(c, 201);
      }
      const bulk = path.match(/\/cycles\/(\d+)\/dishes\/bulk\/$/);
      if (bulk && method === "POST") {
        const c = this.cycles.find((x) => x.id === Number(bulk[1]));
        if (!c) return json({}, 404);
        const replace = (body?.replace ?? []) as { day_index: number; service_type: string }[];
        c.dishes = c.dishes.filter(
          (d) =>
            !replace.some((p) => p.day_index === d.day_index && p.service_type === d.service_type),
        );
        for (const d of (body?.dishes ?? []) as Record<string, unknown>[]) {
          const r = this.recipes.find((x) => x.id === d.recipe);
          c.dishes.push({
            ...(d as unknown as CycleDish),
            id: this.nextId++,
            recipe_name: r?.name ?? "",
            share_percent: (d.share_percent as string | null | undefined) ?? null,
            min_portions: null,
            station: "",
            serving: (d.serving as CycleDish["serving"]) ?? "alternativa",
          });
        }
        c.row_version += 1;
        return json({ created: (body?.dishes as unknown[]).length, deleted: 0 }, 201);
      }
      const one = path.match(/\/cycles\/(\d+)\/$/);
      if (one && method === "PATCH") {
        const c = this.cycles.find((x) => x.id === Number(one[1]));
        if (!c) return json({}, 404);
        Object.assign(c, body, { row_version: c.row_version + 1 });
        return json(c);
      }
      if (/\/cycles\/\d+\/courses\/$/.test(path) && method === "PUT") return json(body);
      return json({}, 404);
    });
  }
}

function Where() {
  const l = useLocation();
  return <output data-testid="where">{l.pathname + l.search}</output>;
}

/** Disegna una pagina nel contesto dell'app: dentro una struttura (chef), con lo stato di salvataggio. */
export function renderAt(
  element: ReactNode,
  { route, entry, qc }: { route: string; entry: string; qc?: QueryClient },
) {
  const client = qc ?? new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const ui = (
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[entry]}>
        <SaveProvider>
          <SaveStatus />
          <StructureContext.Provider
            value={{
              sid: 1,
              structure: { id: 1, name: "Albergo", is_demo: false },
              role: "chef",
              canWrite: true,
              isAdmin: false,
            }}
          >
            <Routes>
              <Route path={route} element={element} />
              <Route path="*" element={<p>altrove</p>} />
            </Routes>
            <Where />
          </StructureContext.Provider>
        </SaveProvider>
      </MemoryRouter>
    </QueryClientProvider>
  );
  return { client, ...render(ui) };
}

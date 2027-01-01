import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { StructureContext } from "../../hooks/auth";
import { SaveProvider } from "../../hooks/save";
import { ToastProvider } from "../../components/Toast";
import { ServiceWizardPage } from "./ServiceWizardPage";
import type { CycleDish, Service, ServiceDish } from "../../api/types";
import { addDays, todayISO } from "../../lib/dates";

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

const DATE = "2026-12-17";
const settings = {
  id: 1,
  name: "Hotel di prova",
  services: ["pranzo", "cena"],
  usual_covers: { pranzo: 45, cena: 70 },
  default_planning_mode: "misto",
  default_margin_percent: "5",
  menu_alternatives_title: "Alternative",
  buffet_min_display: false,
  buffet_learn_leftovers: false,
  buffet_trays: false,
  buffet_grams_per_head: false,
};
const cycleDish = (
  id: number,
  name: string,
  course: CycleDish["course"],
  recipe: number,
  type = "cena",
) =>
  ({
    id,
    day_index: 3,
    service_type: type,
    course,
    recipe,
    recipe_name: name,
    serving: "tutti",
    share_percent: null,
    min_portions: null,
    station: "",
    sort: 0,
  }) as CycleDish;
const cycle = (id: number, name: string, dishes: CycleDish[]) => ({
  id,
  name,
  kind: "8",
  length_days: 8,
  start_date: "2026-12-15", // 17 dicembre = giorno 3
  notes: "",
  active: true,
  row_version: 1,
  dishes,
  courses: [],
});
const recipe = (id: number, name: string, category: string, extra = {}) => ({
  id,
  name,
  category,
  active: true,
  row_version: 1,
  current_version: { id, number: 1, lines: [] },
  ...extra,
});
const RECIPES = [
  recipe(1, "Zuppa di prova", "primo"),
  recipe(2, "Pasta di prova", "primo"),
  recipe(3, "Piatto di prova", "primo"),
  recipe(5, "Piatto copiato", "primo"),
  recipe(11, "Minestra di prova", "primo"),
  recipe(12, "Risotto di prova", "primo"),
  recipe(13, "Arrosto di prova", "secondo"),
  recipe(14, "Tiramisù di prova", "dessert"),
];

function makeDish(
  id: number,
  name: string,
  course: ServiceDish["course"],
  over: Partial<ServiceDish> = {},
) {
  return {
    id,
    course,
    recipe: id,
    recipe_name: name,
    recipe_version: id,
    recipe_version_number: 1,
    latest_version_number: 1,
    serving: "tutti" as const,
    share_percent: null,
    confirmed_portions: null,
    min_portions: null,
    station: "",
    leftover_portions: null,
    notes: "",
    sort: 0,
    ...over,
  } as ServiceDish;
}
function makeService(over: Partial<Service> = {}): Service {
  return {
    id: 9,
    date: DATE,
    service_type: "cena",
    covers: 55,
    covers_confirmed: false,
    planning_mode: "misto",
    margin_percent: null,
    effective_margin_percent: "5",
    cycle: null,
    cycle_day: null,
    is_exception: false,
    notes: "",
    row_version: 1,
    courses: [],
    dishes: [],
    ...over,
  };
}

interface Call {
  method: string;
  path: string;
  body?: Record<string, unknown>;
}

describe("Pianifica il servizio (percorso in due passi)", () => {
  const fetchMock = vi.fn();
  let services: Service[] = [];
  let cycles: ReturnType<typeof cycle>[] = [];
  let calls: Call[] = [];
  let fail: ((c: Call) => Response | null) | null = null;
  let nextId = 100;

  const writes = () => calls.filter((c) => c.method !== "GET");
  const bySvc = (id: number) => services.find((s) => s.id === id)!;

  beforeEach(() => {
    services = [];
    cycles = [
      cycle(5, "Ciclo di prova", [
        cycleDish(1, "Zuppa di prova", "primo", 11),
        cycleDish(2, "Arrosto di prova", "secondo", 13),
      ]),
    ];
    calls = [];
    fail = null;
    nextId = 100;
    localStorage.clear();
    fetchMock.mockReset();
    vi.stubGlobal("fetch", fetchMock);
    document.cookie = "csrftoken=t; path=/";
    fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
      const path = url.split("?")[0];
      const query = new URLSearchParams(url.split("?")[1] ?? "");
      const method = init?.method ?? "GET";
      const body = init?.body ? JSON.parse(String(init.body)) : undefined;
      const call = { method, path, body };
      if (method !== "GET") calls.push(call);
      const forced = fail?.(call);
      if (forced) return forced;
      let m: RegExpMatchArray | null;
      if (method === "POST" && (m = path.match(/\/cycles\/(\d+)\/apply\/$/))) {
        const cy = cycles.find((c) => c.id === Number(m![1]))!;
        const type = body!.service_types[0];
        const dishes = cy.dishes.filter((d) => d.service_type === type && d.day_index === 3);
        if (dishes.length === 0) return json({ created: 0, replaced: 0, skipped: [] });
        const cur = services.find((s) => s.service_type === type);
        const filled = dishes.map((d, i) =>
          makeDish(200 + i, d.recipe_name, d.course, { recipe: d.recipe }),
        );
        if (cur) {
          cur.dishes = filled;
          cur.cycle = cy.id;
          cur.cycle_day = 3;
          return json({ created: 0, replaced: 1, skipped: [] });
        }
        services.push(
          makeService({
            id: nextId++,
            service_type: type,
            covers: settings.usual_covers[type as "cena"],
            cycle: cy.id,
            cycle_day: 3,
            dishes: filled,
          }),
        );
        return json({ created: 1, replaced: 0, skipped: [] });
      }
      if (method === "POST" && (m = path.match(/\/services\/(\d+)\/duplicate\/$/))) {
        const src = bySvc(Number(m[1]));
        const cur = services.find(
          (s) => s.service_type === body!.service_type && s.date === body!.to_date,
        );
        if (cur) {
          cur.dishes = src.dishes.map((d) => ({ ...d, id: nextId++ }));
          return json(cur, 200);
        }
        const s = makeService({
          id: nextId++,
          covers: settings.usual_covers.cena,
          dishes: src.dishes.map((d) => ({ ...d, id: nextId++ })),
        });
        services.push(s);
        return json(s, 201);
      }
      if (method === "POST" && /\/services\/$/.test(path)) {
        const s = makeService({
          id: nextId++,
          service_type: body!.service_type as "cena",
          covers: (body!.covers as number) ?? null,
        });
        services.push(s);
        return json(s, 201);
      }
      if (method === "POST" && (m = path.match(/\/services\/(\d+)\/dishes\/$/))) {
        const s = bySvc(Number(m[1]));
        const r = RECIPES.find((x) => x.id === body!.recipe)!;
        const d = makeDish(nextId++, r.name, body!.course as "primo", {
          ...(body as object),
          recipe: r.id,
        });
        s.dishes.push(d);
        return json(d, 201);
      }
      if (method === "PATCH" && (m = path.match(/\/services\/(\d+)\/dishes\/(\d+)\/$/))) {
        const d = bySvc(Number(m[1])).dishes.find((x) => x.id === Number(m![2]))!;
        const r = RECIPES.find((x) => x.id === body!.recipe)!;
        Object.assign(d, { recipe: r.id, recipe_name: r.name });
        return json(d);
      }
      if (method === "DELETE" && (m = path.match(/\/services\/(\d+)\/dishes\/(\d+)\/$/))) {
        const s = bySvc(Number(m[1]));
        s.dishes = s.dishes.filter((x) => x.id !== Number(m![2]));
        return new Response(null, { status: 204 });
      }
      if (method === "PATCH" && (m = path.match(/\/services\/(\d+)\/$/))) {
        const s = bySvc(Number(m[1]));
        if (body!.row_version !== s.row_version)
          return json({ detail: "Modificato altrove." }, 409);
        Object.assign(s, body, { row_version: s.row_version + 1 });
        return json(s);
      }
      if (path.endsWith("/plan/menu-del-giorno/")) {
        return json({
          title: "Menu del giorno",
          alternatives_title: "Alternative",
          buffet_title: "Al buffet",
          footer: "",
          date_from: DATE,
          date_to: DATE,
          unsupported_chars: [],
          days: services.some((s) => s.dishes.length)
            ? [
                {
                  date: DATE,
                  date_long: "Giovedì 17 dicembre 2026",
                  layout: { split: "day", font_pt: 14 },
                  services: [],
                },
              ]
            : [],
        });
      }
      if (path.endsWith("/services/")) {
        const [a, b] = [query.get("date_from") ?? "", query.get("date_to") ?? "9999"];
        return json(services.filter((s) => s.date >= a && s.date <= b));
      }
      if (path.endsWith("/cycles/")) return json(cycles);
      if (path.endsWith("/recipes/")) return json(RECIPES);
      if (path.endsWith("/settings/")) return json(settings);
      return json({}, 404);
    });
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  function Where() {
    const l = useLocation();
    return <output aria-label="indirizzo">{l.pathname + l.search}</output>;
  }
  function renderWizard(
    canWrite = true,
    url = `/s/1/pianifica/servizio?data=${DATE}&servizio=cena`,
  ) {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    return render(
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={[url]}>
          <ToastProvider>
            <SaveProvider>
              <StructureContext.Provider
                value={{
                  sid: 1,
                  structure: { id: 1, name: "Hotel", is_demo: false },
                  role: canWrite ? "chef" : "operatore",
                  canWrite,
                  isAdmin: false,
                }}
              >
                <Routes>
                  <Route path="/s/:sid/pianifica/servizio" element={<ServiceWizardPage />} />
                  <Route path="/s/:sid/pianifica" element={<p>Pianifica</p>} />
                </Routes>
                <Where />
              </StructureContext.Provider>
            </SaveProvider>
          </ToastProvider>
        </MemoryRouter>
      </QueryClientProvider>,
    );
  }
  const coversField = (t: string) => screen.findByLabelText(`Coperti ${t}`);

  // ---------- S1, S2 (menu-6): i coperti di un servizio esistente ----------
  it("servizio esistente: mostra i coperti salvati (non gli abituali) e un cambio si salva da solo con la row_version", async () => {
    services = [
      makeService({ covers: 55, row_version: 4, dishes: [makeDish(1, "Zuppa di prova", "primo")] }),
    ];
    renderWizard();
    const cena = await coversField("cena");
    expect(cena).toHaveValue("55"); // non 70
    await userEvent.click(screen.getByRole("button", { name: "Aumenta coperti cena" }));
    await userEvent.click(screen.getByRole("button", { name: "Aumenta coperti cena" }));
    await waitFor(() => expect(writes().some((c) => c.method === "PATCH")).toBe(true), {
      timeout: 3000,
    });
    const patch = writes().find((c) => c.method === "PATCH")!;
    expect(patch.path).toMatch(/\/services\/9\/$/);
    expect(patch.body).toEqual({ covers: 57, row_version: 4 });
    expect(await screen.findByText("Salvato")).toBeInTheDocument();
    expect(bySvc(9).covers).toBe(57);
    expect(await coversField("cena")).toHaveValue("57");
  });

  it("servizio esistente senza coperti: campo vuoto, «coperti da indicare» e «Usa 70 (abituali)»", async () => {
    services = [makeService({ covers: null, dishes: [makeDish(1, "Zuppa di prova", "primo")] })];
    renderWizard();
    expect(await coversField("cena")).toHaveValue("");
    expect(screen.getByText(/Coperti da indicare/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Usa 70 (abituali)" }));
    await waitFor(() => expect(bySvc(9).covers).toBe(70));
    expect(writes()[0].body).toMatchObject({ covers: 70 });
  });

  it("un salvataggio fallito dice cosa è successo, tiene il numero scritto e «Riprova» lo rimanda", async () => {
    services = [makeService({ covers: 55, dishes: [makeDish(1, "Zuppa di prova", "primo")] })];
    fail = (c) => (c.method === "PATCH" ? json({ detail: "Errore del server." }, 500) : null);
    renderWizard();
    await userEvent.click(await screen.findByRole("button", { name: "Aumenta coperti cena" }));
    expect(
      await screen.findByText(/Non salvato: 56/, undefined, { timeout: 3000 }),
    ).toBeInTheDocument();
    expect(await coversField("cena")).toHaveValue("56");
    fail = null;
    await userEvent.click(screen.getByRole("button", { name: "Riprova" }));
    await waitFor(() => expect(bySvc(9).covers).toBe(56));
  });

  it("409: «Un'altra persona ha cambiato i coperti», con «Tieni» e «Usa»", async () => {
    services = [makeService({ covers: 55, dishes: [makeDish(1, "Zuppa di prova", "primo")] })];
    renderWizard();
    await coversField("cena");
    services[0].covers = 64; // un collega, nel frattempo
    services[0].row_version = 7;
    await userEvent.click(screen.getByRole("button", { name: "Aumenta coperti cena" }));
    expect(
      await screen.findByText(/Un'altra persona ha cambiato i coperti: ora sono 64/, undefined, {
        timeout: 3000,
      }),
    ).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Tieni 56" }));
    await waitFor(() => expect(bySvc(9).covers).toBe(56));
  });

  // ---------- S4, S5: due passi, una riga per servizio ----------
  it("passo 1 di 2 con una riga di coperti per ogni servizio e le sei portate sempre presenti", async () => {
    services = [
      makeService({
        id: 8,
        service_type: "pranzo",
        covers: 45,
        dishes: [makeDish(3, "Pasta di prova", "primo")],
      }),
      makeService({ covers: 55, dishes: [makeDish(1, "Zuppa di prova", "primo")] }),
    ];
    renderWizard();
    expect(await screen.findByText("Passo 1 di 2")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Coperti e piatti" })).toBeInTheDocument();
    expect(await coversField("pranzo")).toHaveValue("45");
    expect(await coversField("cena")).toHaveValue("55");
    for (const c of ["Antipasti", "Primi", "Secondi", "Contorni", "Dessert", "Altro"])
      expect(screen.getByRole("region", { name: c })).toBeInTheDocument();
    expect(screen.getByText("Zuppa di prova")).toBeInTheDocument();
    expect(screen.queryByText("Pasta di prova")).toBeNull(); // sotto ci sono i piatti del solo servizio scelto
    expect(screen.queryByLabelText("Piatto da aggiungere")).toBeNull(); // niente blocco di aggiunta in cima
    expect(screen.getByRole("button", { name: "Aggiungi ai primi" })).toBeInTheDocument();
  });

  it("«Altro» dice che sul menu si chiama «Alternative» (il titolo scelto nelle impostazioni)", async () => {
    services = [makeService({ dishes: [makeDish(1, "Zuppa di prova", "primo")] })];
    renderWizard();
    expect(await screen.findByText(/sul menu «Alternative»/)).toBeInTheDocument();
    expect(screen.getAllByText("per tutti").length).toBeGreaterThan(0);
    expect(screen.queryByText(/Alternativa/)).toBeNull();
  });

  // ---------- S12: i piatti proposti si vedono prima di creare ----------
  it("servizio da creare: propone i piatti del ciclo e li crea con i coperti scritti solo andando avanti (mai planning_mode)", async () => {
    renderWizard();
    expect(await screen.findByText("Zuppa di prova")).toBeInTheDocument();
    expect(screen.getByText("Arrosto di prova")).toBeInTheDocument();
    expect(screen.getByText(/Dal ciclo «Ciclo di prova», giorno 3/)).toBeInTheDocument();
    expect(screen.getByText("70 abituali · si salva quando prosegui")).toBeInTheDocument();
    expect(screen.getByText("Si crea la cena con i 2 piatti del ciclo.")).toBeInTheDocument();
    expect(writes()).toHaveLength(0); // nessun servizio nasce senza il tocco dello chef
    await userEvent.click(screen.getByRole("button", { name: "Aumenta coperti cena" }));
    await userEvent.click(screen.getByRole("button", { name: "Vedi il menu" }));
    expect(await screen.findByText("Passo 2 di 2")).toBeInTheDocument();
    const apply = writes().find((c) => c.path.endsWith("/cycles/5/apply/"))!;
    expect(apply.body).toMatchObject({ date_from: DATE, date_to: DATE, service_types: ["cena"] });
    const patch = writes().find((c) => c.method === "PATCH")!;
    expect(patch.body).toMatchObject({ covers: 71 });
    for (const w of writes()) expect(JSON.stringify(w.body ?? {})).not.toContain("planning_mode");
    expect(screen.getByLabelText("indirizzo")).toHaveTextContent("passo=2");
  });

  it("un «Riprova» dopo il fallimento dei coperti non ricrea il servizio e rimanda solo i coperti", async () => {
    renderWizard();
    await screen.findByText("Zuppa di prova");
    await userEvent.click(screen.getByRole("button", { name: "Aumenta coperti cena" }));
    fail = (c) => (c.method === "PATCH" ? json({ detail: "x" }, 500) : null);
    await userEvent.click(screen.getByRole("button", { name: "Vedi il menu" }));
    expect(await screen.findByRole("alert")).toBeInTheDocument();
    expect(screen.getByText("Passo 1 di 2")).toBeInTheDocument();
    fail = null;
    await userEvent.click(
      within(screen.getByRole("alert")).getByRole("button", { name: "Riprova" }),
    );
    expect(await screen.findByText("Passo 2 di 2")).toBeInTheDocument();
    expect(writes().filter((c) => c.path.endsWith("/apply/"))).toHaveLength(1); // il servizio c'era già
    expect(services).toHaveLength(1);
    expect(services[0].covers).toBe(71);
  });

  it("più cicli con piatti: nessuna scelta automatica, l'elenco è aperto; un solo ciclo vuoto non si può scegliere", async () => {
    cycles.push(cycle(6, "Ciclo estivo", [cycleDish(9, "Insalata di prova", "antipasto", 15)]));
    renderWizard();
    expect(await screen.findByText("Ciclo di prova")).toBeInTheDocument();
    expect(screen.queryByText("Zuppa di prova")).toBeNull(); // nessun piatto proposto finché non sceglie
    expect(screen.getByText("Da dove prendo i piatti?")).toBeInTheDocument();
    expect(screen.getByText("Nessun piatto in questo giorno.")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: /Ciclo estivo/ }));
    expect(await screen.findByText("Insalata di prova")).toBeInTheDocument();
  });

  it("giorno non caricato: messaggio con «Riprova» e pulsante principale spento", async () => {
    fail = (c) =>
      c.method === "GET" && c.path.endsWith("/services/") ? json({ detail: "x" }, 500) : null;
    renderWizard();
    expect(await screen.findByText("Non riesco a leggere il servizio.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Vedi il menu" })).toBeDisabled();
    fail = null;
    await userEvent.click(screen.getByRole("button", { name: "Riprova" }));
    expect(await screen.findByText("Zuppa di prova")).toBeInTheDocument();
  });

  // ---------- S13: servizio esistente senza piatti ----------
  it("servizio esistente senza piatti: la riga «Da dove prendo i piatti» c'è e il ciclo lo riempie senza toccare i coperti", async () => {
    services = [makeService({ covers: 99 })];
    renderWizard();
    expect(await screen.findByText(/Dal ciclo «Ciclo di prova»/)).toBeInTheDocument();
    expect(await coversField("cena")).toHaveValue("99");
    await userEvent.click(screen.getByRole("button", { name: "Vedi il menu" }));
    expect(await screen.findByText("Passo 2 di 2")).toBeInTheDocument();
    expect(services).toHaveLength(1);
    expect(services[0].dishes.map((d) => d.recipe_name)).toEqual([
      "Zuppa di prova",
      "Arrosto di prova",
    ]);
    expect(services[0].covers).toBe(99);
    expect(writes().some((c) => c.method === "PATCH" && c.path.endsWith("/services/9/"))).toBe(
      false,
    );
  });

  // ---------- menu-11: la scelta «copia» non sopravvive a un cambio di data ----------
  it("la sorgente scelta per la copia non resta agganciata dopo un cambio di data", async () => {
    cycles = [];
    services = [
      makeService({
        id: 30,
        date: "2026-12-10",
        covers: 40,
        dishes: [makeDish(5, "Piatto copiato", "primo")],
      }),
    ];
    renderWizard();
    await userEvent.click(await screen.findByRole("button", { name: "Scegli" }));
    await userEvent.click(await screen.findByRole("button", { name: /Copia da un altro giorno/ }));
    await userEvent.click(await screen.findByRole("button", { name: /Cena.*1 piatto/ }));
    expect(await screen.findByText("Piatto copiato")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Giorno dopo" }));
    await waitFor(() =>
      expect(screen.getByLabelText("indirizzo")).toHaveTextContent("data=2026-12-18"),
    );
    expect(screen.queryByText("Piatto copiato")).toBeNull();
    expect(await screen.findByText("Da dove prendo i piatti?")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Vedi il menu" })).toBeDisabled();
  });

  // ---------- S7: Togli / Rimetti ----------
  it("«Togli» lascia la riga barrata al suo posto con «Rimetti», che rifà il piatto con tutti i suoi dati", async () => {
    services = [
      makeService({
        dishes: [
          makeDish(1, "Zuppa di prova", "primo", {
            serving: "alternativa",
            share_percent: "40",
            confirmed_portions: 12,
            sort: 3,
          }),
          makeDish(2, "Pasta di prova", "primo", { sort: 4 }),
        ],
      }),
    ];
    renderWizard();
    await userEvent.click(await screen.findByRole("button", { name: "Togli Zuppa di prova" }));
    const rimetti = await screen.findByRole("button", { name: "Rimetti" });
    expect(rimetti).toHaveFocus();
    expect(screen.getByText("Tolto")).toBeInTheDocument();
    const names = within(screen.getByRole("region", { name: "Primi" }))
      .getAllByText(/di prova$/)
      .map((n) => n.textContent);
    expect(names).toEqual(["Zuppa di prova", "Pasta di prova"]); // al suo posto, non in fondo
    expect(screen.getByText("Zuppa di prova tolto. Puoi rimetterlo.")).toBeInTheDocument();
    expect(writes().map((c) => c.method)).toEqual(["DELETE"]);
    await userEvent.click(rimetti);
    await waitFor(() => expect(screen.queryByText("Tolto")).toBeNull());
    const post = writes().find((c) => c.method === "POST")!;
    expect(post.body).toMatchObject({
      course: "primo",
      recipe: 1,
      recipe_version: 1,
      serving: "alternativa",
      share_percent: "40",
      confirmed_portions: 12,
      min_portions: null,
      sort: 3,
    });
    const togli = await screen.findByRole("button", { name: "Togli Zuppa di prova" });
    await waitFor(() => expect(togli).toHaveFocus()); // il fuoco non si perde quando sparisce «Rimetti»
  });

  it("«Rimetti» che non riesce lo dice, tiene la riga barrata e offre «Riprova»", async () => {
    services = [makeService({ dishes: [makeDish(1, "Zuppa di prova", "primo")] })];
    renderWizard();
    await userEvent.click(await screen.findByRole("button", { name: "Togli Zuppa di prova" }));
    fail = (c) => (c.method === "POST" ? json({ detail: "x" }, 500) : null);
    await userEvent.click(await screen.findByRole("button", { name: "Rimetti" }));
    expect(await screen.findByText(/Non rimesso/)).toBeInTheDocument();
    expect(screen.getByText("Tolto")).toBeInTheDocument();
    fail = null;
    await userEvent.click(screen.getByRole("button", { name: "Riprova" }));
    await waitFor(() => expect(screen.queryByText("Tolto")).toBeNull());
    expect(bySvc(9).dishes).toHaveLength(1);
  });

  it("togliere un piatto solo proposto crea prima il servizio, poi lo toglie", async () => {
    renderWizard();
    await userEvent.click(await screen.findByRole("button", { name: "Togli Zuppa di prova" }));
    expect(await screen.findByRole("button", { name: "Rimetti" })).toBeInTheDocument();
    expect(writes().map((c) => c.method + " " + c.path.split("/").slice(-3).join("/"))[0]).toMatch(
      /POST .*apply/,
    );
    expect(bySvc(services[0].id).dishes.map((d) => d.recipe_name)).toEqual(["Arrosto di prova"]);
  });

  // ---------- cambiare piatto: una sola chiamata ----------
  it("toccando il nome si cambia piatto con un solo PATCH (non aggiunta e rimozione)", async () => {
    services = [makeService({ dishes: [makeDish(1, "Zuppa di prova", "primo", { sort: 2 })] })];
    renderWizard();
    await userEvent.click(await screen.findByRole("button", { name: /Cambia Zuppa di prova/ }));
    expect(screen.getByRole("dialog", { name: "Al posto di Zuppa di prova" })).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: /Risotto di prova/ }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(writes()).toHaveLength(1);
    expect(writes()[0]).toMatchObject({ method: "PATCH", body: { recipe: 12 } });
    expect(await screen.findByText("Risotto di prova")).toBeInTheDocument();
  });

  // ---------- S9, S18: aggiungere ----------
  it("«Aggiungi ai primi»: foglio con le ricette dei primi, come si serve preso dagli altri piatti e posizione in fondo", async () => {
    services = [
      makeService({
        dishes: [
          makeDish(1, "Zuppa di prova", "primo", { serving: "alternativa", sort: 0 }),
          makeDish(2, "Pasta di prova", "primo", { serving: "alternativa", sort: 5 }),
        ],
      }),
    ];
    renderWizard();
    await userEvent.click(await screen.findByRole("button", { name: "Aggiungi ai primi" }));
    const dlg = screen.getByRole("dialog", { name: "Aggiungi ai primi" });
    expect(within(dlg).getByRole("button", { name: "A scelta" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(within(dlg).queryByRole("button", { name: /Arrosto di prova/ })).toBeNull(); // solo la categoria
    expect(within(dlg).queryByRole("textbox")).toBeNull(); // la tastiera non si apre da sola
    await userEvent.click(within(dlg).getByRole("button", { name: /Minestra di prova/ }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(writes()[0]).toMatchObject({
      method: "POST",
      body: { course: "primo", recipe: 11, serving: "alternativa", sort: 6 },
    });
    expect(await screen.findByText("Minestra di prova")).toBeInTheDocument();
  });

  it("senza nessun piatto nel servizio il nuovo parte «per tutti»; «Tutte le ricette» allarga l'elenco", async () => {
    services = [makeService({ dishes: [] })];
    cycles = [];
    renderWizard();
    await userEvent.click(await screen.findByRole("button", { name: "Aggiungi ai secondi" }));
    const dlg = screen.getByRole("dialog", { name: "Aggiungi ai secondi" });
    expect(within(dlg).getByRole("button", { name: "Per tutti" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await userEvent.click(within(dlg).getByRole("button", { name: "Tutte le ricette" }));
    expect(within(dlg).getByRole("button", { name: /Tiramisù di prova/ })).toBeInTheDocument();
    await userEvent.click(within(dlg).getByRole("button", { name: "Buffet" }));
    await userEvent.click(within(dlg).getByRole("button", { name: /Arrosto di prova/ }));
    await waitFor(() => expect(bySvc(9).dishes).toHaveLength(1));
    expect(writes()[0].body).toMatchObject({ serving: "buffet", sort: 0 });
  });

  // ---------- passo 2 ----------
  it("passo 2 nell'indirizzo: «Condividi il PDF», «Vedi cosa ordinare», «Stampa» e il PDF si prepara una volta sola", async () => {
    services = [makeService({ dishes: [makeDish(1, "Zuppa di prova", "primo")] })];
    fetchMock.mockImplementation(
      ((impl) => async (url: string, init?: RequestInit) => {
        if (String(url).includes("formato=pdf"))
          return new Response(new Blob(["%PDF-1.4 x"]), {
            status: 200,
            headers: {
              "content-type": "application/pdf",
              "content-disposition": 'inline; filename="menu.pdf"',
            },
          });
        return impl(url, init);
      })(fetchMock.getMockImplementation()!),
    );
    renderWizard(true, `/s/1/pianifica/servizio?data=${DATE}&servizio=cena&passo=2`);
    expect(await screen.findByText("Passo 2 di 2")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Menu da stampare" })).toBeInTheDocument();
    // Il pulsante c'è subito, ma si accende quando il PDF è pronto.
    await waitFor(() =>
      expect(screen.getByRole("button", { name: /Scarica il PDF|Condividi il PDF/ })).toBeEnabled(),
    );
    expect(screen.getByRole("link", { name: /Vedi cosa ordinare/ })).toHaveAttribute(
      "href",
      `/s/1/pianifica?data=${DATE}&servizio=cena&vista=ordinare`,
    );
    await waitFor(() => expect(screen.getByRole("button", { name: "Stampa" })).toBeEnabled());
    expect(fetchMock.mock.calls.filter((c) => String(c[0]).includes("formato=pdf"))).toHaveLength(
      1,
    );
    await userEvent.click(screen.getByRole("button", { name: "Indietro" }));
    expect(await screen.findByText("Passo 1 di 2")).toBeInTheDocument();
  });

  it("passo 2 senza piatti: «Torna ai piatti» e «Stampa» spento", async () => {
    renderWizard(true, `/s/1/pianifica/servizio?data=${DATE}&servizio=cena&passo=2`);
    expect(await screen.findByText("In questo giorno non ci sono piatti.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Stampa" })).toBeDisabled();
    await userEvent.click(screen.getByRole("button", { name: "Torna ai piatti" }));
    expect(await screen.findByText("Passo 1 di 2")).toBeInTheDocument();
  });

  // ---------- coperti in coda ----------
  it("«Vedi il menu» aspetta che i coperti in coda siano salvati", async () => {
    services = [makeService({ covers: 55, dishes: [makeDish(1, "Zuppa di prova", "primo")] })];
    let release: (r: Response) => void = () => undefined;
    const base = fetchMock.getMockImplementation()!;
    fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
      if ((init?.method ?? "GET") === "PATCH")
        return new Promise<Response>((res) => {
          release = (r) => res(r);
          void base(url, init).then((r: Response) => (release = () => res(r)));
        });
      return base(url, init);
    });
    renderWizard();
    await userEvent.click(await screen.findByRole("button", { name: "Aumenta coperti cena" }));
    await userEvent.click(screen.getByRole("button", { name: "Vedi il menu" }));
    await new Promise((r: (v?: unknown) => void) => setTimeout(r, 900));
    expect(screen.getByText("Passo 1 di 2")).toBeInTheDocument(); // il salvataggio non è finito
    release(json({}));
    expect(
      await screen.findByText("Passo 2 di 2", undefined, { timeout: 3000 }),
    ).toBeInTheDocument();
    expect(services[0].covers).toBe(56);
  });

  // ---------- operatore ----------
  it("l'operatore cambia i coperti ma non i piatti né i servizi", async () => {
    services = [makeService({ covers: 55, dishes: [makeDish(1, "Zuppa di prova", "primo")] })];
    renderWizard(false);
    expect(await coversField("cena")).toHaveValue("55");
    expect(screen.getByText("Zuppa di prova")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Togli/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /Aggiungi ai/ })).toBeNull();
    expect(screen.queryByRole("button", { name: "Aggiungi" })).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Aumenta coperti cena" }));
    await waitFor(() => expect(bySvc(9).covers).toBe(56), { timeout: 3000 });
    expect(screen.getByText("Non pianificato")).toBeInTheDocument(); // il pranzo non c'è e lui non lo crea
  });

  it("un altro servizio del giorno nasce solo con «Aggiungi»", async () => {
    services = [makeService({ dishes: [makeDish(1, "Zuppa di prova", "primo")] })];
    renderWizard();
    await userEvent.click(await screen.findByRole("button", { name: "Aggiungi" }));
    await waitFor(() => expect(services).toHaveLength(2));
    expect(writes()[0].body).toMatchObject({ service_type: "pranzo", covers: 45 });
    expect(await coversField("pranzo")).toHaveValue("45");
  });
  // ---------- revisione ----------
  it("tolto l'ultimo piatto, un piatto aggiunto non fa rientrare quelli del ciclo", async () => {
    services = [makeService({ dishes: [makeDish(1, "Zuppa di prova", "primo")] })];
    renderWizard();
    await userEvent.click(await screen.findByRole("button", { name: "Togli Zuppa di prova" }));
    await screen.findByRole("button", { name: "Rimetti" });
    await userEvent.click(screen.getByRole("button", { name: "Aggiungi ai secondi" }));
    await userEvent.click(await screen.findByRole("button", { name: /Arrosto di prova/ }));
    await screen.findByRole("button", { name: /Cambia Arrosto di prova/ });
    expect(writes().some((c) => c.path.endsWith("/apply/"))).toBe(false);
    expect(services[0].dishes.map((d) => d.recipe_name)).toEqual(["Arrosto di prova"]);
  });

  it("un doppio tocco su «Togli» toglie il piatto una volta e non segnala errori", async () => {
    services = [
      makeService({
        dishes: [makeDish(1, "Zuppa di prova", "primo"), makeDish(2, "Pasta di prova", "primo")],
      }),
    ];
    const base = fetchMock.getMockImplementation()!;
    fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
      if (init?.method === "DELETE") await new Promise((r) => setTimeout(r, 150));
      return base(url, init);
    });
    renderWizard();
    await userEvent.dblClick(await screen.findByRole("button", { name: "Togli Zuppa di prova" }));
    await screen.findByRole("button", { name: "Rimetti" });
    expect(writes().filter((c) => c.method === "DELETE")).toHaveLength(1);
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("con i coperti non salvati «Vedi il menu» non parte e la riga in basso dice perché", async () => {
    services = [makeService({ covers: 55, dishes: [makeDish(1, "Zuppa di prova", "primo")] })];
    fail = (c) => (c.method === "PATCH" ? json({ detail: "Errore del server." }, 500) : null);
    renderWizard();
    await userEvent.click(await screen.findByRole("button", { name: "Aumenta coperti cena" }));
    await screen.findByText(/Non salvato: 56/, undefined, { timeout: 3000 });
    expect(await screen.findByText(/Coperti non salvati: scegli cosa fare/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Vedi il menu" })).toBeDisabled();
    fail = null;
    await userEvent.click(screen.getByRole("button", { name: "Riprova" }));
    await waitFor(() => expect(bySvc(9).covers).toBe(56));
    await waitFor(() => expect(screen.getByRole("button", { name: "Vedi il menu" })).toBeEnabled());
  });

  it("i coperti scritti per un servizio da creare restano cambiando giorno e tornando", async () => {
    renderWizard(true, `/s/1/pianifica/servizio?data=${addDays(todayISO(), 3)}&servizio=cena`);
    const cena = await coversField("cena");
    await userEvent.clear(cena);
    await userEvent.type(cena, "77");
    await userEvent.click(screen.getByRole("button", { name: "Giorno dopo" }));
    await waitFor(() => expect(screen.getByLabelText("Coperti cena")).toHaveValue("70"));
    await userEvent.click(screen.getByRole("button", { name: "Giorno prima" }));
    await waitFor(() => expect(screen.getByLabelText("Coperti cena")).toHaveValue("77"));
  });

  it("cicli non letti: lo dice con «Riprova» e non scrive «nessun piatto»; poi riparte", async () => {
    let down = true;
    const base = fetchMock.getMockImplementation()!;
    fetchMock.mockImplementation(async (url: string, init?: RequestInit) =>
      down && url.split("?")[0].endsWith("/cycles/")
        ? json({ detail: "Errore del server." }, 500)
        : base(url, init),
    );
    renderWizard();
    expect(await screen.findByText("Errore del server: riprova tra poco.")).toBeInTheDocument();
    expect(screen.queryByText("Nessun piatto in questo giorno.")).toBeNull();
    expect(screen.getByRole("button", { name: "Vedi il menu" })).toBeDisabled();
    down = false;
    await userEvent.click(screen.getByRole("button", { name: "Riprova" }));
    expect(await screen.findByText(/Dal ciclo «Ciclo di prova»/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Vedi il menu" })).toBeEnabled();
  });

  it("ricette non lette: il foglio dice l'errore con «Riprova», non «nessuna ricetta»", async () => {
    let down = true;
    const base = fetchMock.getMockImplementation()!;
    fetchMock.mockImplementation(async (url: string, init?: RequestInit) =>
      down && url.split("?")[0].endsWith("/recipes/")
        ? json({ detail: "Errore del server." }, 500)
        : base(url, init),
    );
    services = [makeService({ dishes: [makeDish(1, "Zuppa di prova", "primo")] })];
    renderWizard();
    await userEvent.click(await screen.findByRole("button", { name: "Aggiungi ai dessert" }));
    expect(await screen.findByText("Errore del server: riprova tra poco.")).toBeInTheDocument();
    expect(screen.queryByText("Nessuna ricetta in questa categoria.")).toBeNull();
    down = false;
    await userEvent.click(
      within(screen.getByRole("alert")).getByRole("button", { name: "Riprova" }),
    );
    expect(await screen.findByRole("button", { name: /Tiramisù di prova/ })).toBeInTheDocument();
  });
});

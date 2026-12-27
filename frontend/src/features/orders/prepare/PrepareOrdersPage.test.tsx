import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { StructureContext } from "../../../hooks/auth";
import { SaveProvider } from "../../../hooks/save";
import { ToastProvider } from "../../../components/Toast";
import { PrepareOrdersPage } from "./PrepareOrdersPage";
import { draftKey, freshDraft, loadDraft, saveDraft } from "./logic";
import { list } from "./fixtures";
import order from "../../../test/fixtures/order.json";

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

const previewPlan = {
  date_from: "2026-12-20",
  date_to: "2026-12-22",
  generated_at: "2026-12-17T10:00:00+01:00",
  services: [],
  suppliers: [],
  warnings: [],
  items: [
    {
      ingredient_id: 100,
      ingredient_name: "Panna",
      unit: "l",
      orderable: true,
      packs: "8",
      product: {
        id: 2,
        display_name: "Panna Caseificio (0,5 l)",
        supplier_id: 20,
        supplier_name: "Caseificio Prova",
        purchase_unit_label: "confezione",
      },
      slots: [
        {
          delivery_date: "2026-12-19",
          send_date: "2026-12-18",
          deadline_passed: true,
          packs: "8",
          estimated_cost: "11.20",
        },
      ],
    },
  ],
};

function renderWizard(canWrite = true, path = "/s/1/ordini/prepara") {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={[path]}>
        <SaveProvider>
          <ToastProvider>
            <StructureContext.Provider
              value={{
                sid: 1,
                structure: { id: 1, name: "H", is_demo: false },
                role: canWrite ? "admin" : "operatore",
                canWrite,
                isAdmin: canWrite,
              }}
            >
              <Routes>
                <Route path="/s/:sid/ordini/prepara" element={<PrepareOrdersPage />} />
                <Route path="/s/:sid/ordini" element={<p>Elenco ordini</p>} />
              </Routes>
            </StructureContext.Provider>
          </ToastProvider>
        </SaveProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe("Wizard «Prepara gli ordini»", () => {
  const fetchMock = vi.fn();
  const bodies: Record<string, unknown[]> = {};
  beforeEach(() => {
    localStorage.clear();
    for (const k of Object.keys(bodies)) delete bodies[k];
    fetchMock.mockReset();
    vi.stubGlobal("fetch", fetchMock);
    document.cookie = "csrftoken=t; path=/";
    fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
      const path = url.split("?")[0];
      if (init?.body) (bodies[path] ??= []).push(JSON.parse(String(init.body)));
      if (path.endsWith("/plan/shopping-list/")) return json(list());
      if (path.endsWith("/plan/preview/")) return json(previewPlan);
      if (path.endsWith("/plan/generate-orders/")) {
        const o = { ...structuredClone(order), id: 55, supplier_name: "Caseificio Prova" };
        return json({ orders: [o], created: 1, updated: 0 });
      }
      return json({}, 404);
    });
  });
  afterEach(() => vi.unstubAllGlobals());

  it("percorre i cinque passi: esclusione, scelta del fornitore non preferito, bozze create", async () => {
    const user = userEvent.setup();
    renderWizard();
    // 1. periodo con servizi e senza coperti
    expect(await screen.findByText(/senza coperti/)).toBeInTheDocument();
    const steps = screen.getByRole("navigation", { name: "Passi" });
    expect(within(steps).getAllByRole("listitem")[0]).toHaveAttribute("aria-current", "step");
    await user.click(screen.getByRole("button", { name: "Avanti" }));

    // 2. lista raggruppata per categoria; si esclude il burro
    expect(await screen.findByRole("heading", { name: "Cosa comprare" })).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "Dispensa" })).toBeInTheDocument();
    expect(within(steps).getAllByRole("listitem")[1]).toHaveAttribute("aria-current", "step");
    await user.click(screen.getByRole("button", { name: "Ce l'ho già / non serve: Burro" }));
    expect(screen.getByRole("button", { name: "Ripristina: Burro" })).toBeInTheDocument();
    expect(loadDraft(1)?.excluded).toEqual([101]);
    await user.click(screen.getByRole("button", { name: "Avanti" }));

    // 3. la farina non ha un fornitore: si va avanti solo dopo averlo scelto
    expect(await screen.findByRole("heading", { name: "Da chi compro" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Avanti" })).toBeDisabled();
    expect(screen.getByText(/1 voce senza fornitore/)).toBeInTheDocument();
    expect(screen.queryByText("Burro")).not.toBeInTheDocument(); // esclusa
    await user.click(screen.getByRole("button", { name: /^Farina/ }));
    await user.click(screen.getByRole("radio", { name: /Molino Prova/ }));
    expect(screen.getByRole("button", { name: "Avanti" })).toBeEnabled();
    // panna: dal fornitore non preferito
    await user.click(screen.getByRole("button", { name: /^Panna/ }));
    await user.click(screen.getByRole("radio", { name: /Caseificio Prova/ }));
    await user.click(screen.getByRole("checkbox", { name: /Ricorda queste scelte/ }));
    await user.click(screen.getByRole("button", { name: "Avanti" }));

    // 4. riepilogo per fornitore e consegna, con il termine già passato
    expect(
      await screen.findByRole("heading", { name: "Riepilogo per fornitore" }),
    ).toBeInTheDocument();
    expect(screen.getByText(/termine d'ordine è già passato/)).toBeInTheDocument();
    expect(screen.getByText(/8 × confezione/)).toBeInTheDocument();
    expect(bodies["/api/s/1/plan/preview/"].at(-1)).toMatchObject({ exclude: [101] });
    await user.click(screen.getByRole("button", { name: "Crea le bozze" }));

    // 5. fatto
    expect(await screen.findByRole("heading", { name: "Bozze pronte" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Caseificio Prova/ })).toHaveAttribute(
      "href",
      "/s/1/ordini/55",
    );
    expect(screen.getByText(/Nulla è stato inviato/)).toBeInTheDocument();
    expect(bodies["/api/s/1/plan/generate-orders/"]).toEqual([
      {
        date_from: expect.any(String),
        date_to: expect.any(String),
        choices: [
          { ingredient: 102, product: 5 },
          { ingredient: 100, product: 2 },
        ],
        exclude: [101],
        remember_choices: true,
      },
    ]);
    expect(loadDraft(1)).toBeNull(); // bozza ripulita a lavoro finito
  });

  it("scelta di gruppo per categoria e «Compro fuori»", async () => {
    const user = userEvent.setup();
    const d = {
      ...freshDraft("2026-12-17"),
      step: "fornitori" as const,
      from: "2026-12-20",
      to: "2026-12-22",
    };
    saveDraft(1, d);
    renderWizard();
    await user.click(await screen.findByRole("button", { name: "Riprendi" }));
    const dispensa = await screen.findByLabelText("Tutta la categoria Latticini da");
    await user.selectOptions(dispensa, "20"); // Caseificio ha panna e burro
    expect(loadDraft(1)?.choices).toEqual({ "100": 2, "101": 3 });
    await user.click(screen.getByRole("button", { name: /^Farina/ }));
    await user.click(screen.getByRole("radio", { name: /Compro fuori/ }));
    expect(loadDraft(1)?.outside).toEqual([102]);
    expect(screen.getByRole("button", { name: "Avanti" })).toBeEnabled();
  });

  it("offre «Riprendi» o «Ricomincia» e ricomincia dal periodo", async () => {
    const user = userEvent.setup();
    saveDraft(1, {
      ...freshDraft("2026-12-17"),
      step: "lista",
      excluded: [101],
      from: "2026-12-20",
      to: "2026-12-22",
    });
    renderWizard();
    expect(await screen.findByText(/Hai una preparazione iniziata/)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Ricomincia" }));
    expect(await screen.findByRole("heading", { name: "Per quali giorni?" })).toBeInTheDocument();
    expect(loadDraft(1)?.excluded).toEqual([]);
    expect(localStorage.getItem(draftKey(2))).toBeNull(); // per struttura
  });

  it("parte dal periodo passato da Pianifica (?dal=&al=)", async () => {
    renderWizard(true, "/s/1/ordini/prepara?dal=2027-01-04&al=2027-01-10");
    expect(((await screen.findByLabelText(/^Dal/)) as HTMLInputElement).value).toBe("2027-01-04");
    expect((screen.getByLabelText(/^Al/) as HTMLInputElement).value).toBe("2027-01-10");
  });

  it("l'operatore vede solo periodo e lista, senza azioni di modifica", async () => {
    const user = userEvent.setup();
    renderWizard(false);
    expect(await screen.findByText(/serve un ruolo con permesso di modifica/)).toBeInTheDocument();
    expect(
      within(screen.getByRole("navigation", { name: "Passi" })).getAllByRole("listitem"),
    ).toHaveLength(2);
    await user.click(await screen.findByRole("button", { name: "Avanti" }));
    expect(await screen.findByRole("heading", { name: "Cosa comprare" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Ce l'ho già/ })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Copia la lista" })).toBeInTheDocument();
  });

  it("segnala gli ingredienti non ordinabili con il link per aggiungere un prodotto", async () => {
    const user = userEvent.setup();
    fetchMock.mockImplementation(async (url: string) => {
      if (url.includes("/plan/shopping-list/"))
        return json(
          list({
            not_orderable: [
              {
                ingredient_id: 300,
                ingredient_name: "Sale fino",
                category: "Dispensa",
                unit: "kg",
                to_buy: "0.100",
                code: "no_product",
                reason: "Nessun prodotto attivo di un fornitore attivo.",
              },
            ],
          }),
        );
      return json({}, 404);
    });
    renderWizard();
    await user.click(await screen.findByRole("button", { name: "Avanti" }));
    const box = await screen.findByRole("region", { name: "Da sistemare prima di ordinare" });
    expect(within(box).getByText("Sale fino")).toBeInTheDocument();
    expect(within(box).getByRole("link", { name: "Aggiungi un prodotto" })).toHaveAttribute(
      "href",
      "/s/1/ingredienti",
    );
  });
});

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { CycleWizardPage } from "./CycleWizardPage";
import { draftKey } from "./wizardModel";
import { FakeServer, json, recipe, renderAt } from "./testKit";

const R = {
  insalata: recipe(1, "Insalata di prova", "contorno"),
  pasta: recipe(2, "Pasta di prova", "primo"),
};

describe("Nuovo ciclo guidato (passi 1 e 2)", () => {
  const fetchMock = vi.fn();
  let server: FakeServer;

  beforeEach(() => {
    localStorage.clear();
    server = new FakeServer();
    server.recipes = Object.values(R);
    fetchMock.mockReset();
    vi.stubGlobal("fetch", fetchMock);
    document.cookie = "csrftoken=t; path=/";
    server.install(fetchMock);
  });
  afterEach(() => vi.unstubAllGlobals());

  const open = (entry = "/s/1/cicli/nuovo") =>
    renderAt(<CycleWizardPage />, { route: "/s/:sid/cicli/nuovo", entry });

  /** Passo 1 compilato, poi passo 2 aperto. */
  const toCourses = async (name = "Menu di prova") => {
    await userEvent.type(await screen.findByLabelText("Nome del ciclo"), name);
    await userEvent.click(screen.getByRole("button", { name: "Avanti" }));
    await screen.findByText("Passo 2 di 4");
  };

  const createdCycles = () => server.posts(/\/cycles\/$/);

  it("passo 1: senza nome «Avanti» resta attivo e dice cosa manca; poi si apre «Portate» con i numeri di sempre", async () => {
    open();
    expect(await screen.findByText("Passo 1 di 4")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Avanti" }));
    expect(await screen.findByText("Scrivi il nome del ciclo.")).toBeInTheDocument();
    expect(screen.getByLabelText("Nome del ciclo")).toHaveFocus();
    await userEvent.type(screen.getByLabelText("Nome del ciclo"), "Menu di prova");
    await userEvent.click(screen.getByRole("button", { name: "Avanti" }));
    expect(await screen.findByText("Passo 2 di 4")).toBeInTheDocument();
    expect(screen.getByTestId("where")).toHaveTextContent("passo=2");
    expect(screen.getByText("Ogni servizio: 9 piatti da scrivere.")).toBeInTheDocument();
    expect(createdCycles()).toHaveLength(0);
  });

  it("passo 1: Invio nel nome (o il tasto «avanti» del telefono) porta al passo dopo", async () => {
    open();
    await userEvent.type(await screen.findByLabelText("Nome del ciclo"), "Menu di prova{Enter}");
    expect(await screen.findByText("Passo 2 di 4")).toBeInTheDocument();
  });

  it("la bozza resta dopo una ricarica e si riapre senza domande, con «Ricomincia» che chiede conferma", async () => {
    const first = open();
    await userEvent.type(await screen.findByLabelText("Nome del ciclo"), "Menu di prova");
    await waitFor(() => expect(localStorage.getItem(draftKey(1))).toContain("Menu di prova"));
    first.unmount();
    open();
    expect(await screen.findByDisplayValue("Menu di prova")).toBeInTheDocument();
    expect(screen.getByText(/Bozza salvata/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Ricomincia" }));
    expect(await screen.findByText(/Cancellare la bozza di «Menu di prova»/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Tieni la bozza" }));
    expect(localStorage.getItem(draftKey(1))).toContain("Menu di prova");
  });

  it("menu-7: un doppio tocco su «Crea il ciclo e compila» crea un solo ciclo, non attivo", async () => {
    let release: () => void = () => undefined;
    const gate = new Promise<void>((r) => (release = r));
    server.hook = async (c) => {
      if (c.method === "POST" && /\/cycles\/$/.test(c.path)) await gate;
      return undefined;
    };
    open();
    await toCourses();
    const create = screen.getByRole("button", { name: "Crea il ciclo e compila" });
    await userEvent.dblClick(create);
    release();
    await waitFor(() => expect(screen.getByTestId("where")).toHaveTextContent("passo=3"));
    expect(createdCycles()).toHaveLength(1);
    expect((createdCycles()[0].body as { active: boolean }).active).toBe(false);
  });

  it("menu-7: «Riprova» dell'intestazione dopo un errore di rete non lascia creare un secondo ciclo", async () => {
    let failures = 1;
    server.hook = (c) => {
      if (c.method === "POST" && /\/cycles\/$/.test(c.path) && failures-- > 0)
        return Promise.reject(new TypeError("Failed to fetch"));
      return undefined;
    };
    open();
    await toCourses();
    await userEvent.click(screen.getByRole("button", { name: "Crea il ciclo e compila" }));
    expect(await screen.findByText(/Non riesco a creare il ciclo/)).toBeInTheDocument();
    expect(screen.getByText(/Quello che hai scritto resta su questo telefono/)).toBeInTheDocument();

    // «Riprova» in alto, nello stato di salvataggio: il percorso lo sa e non offre di creare ancora
    const header = document.querySelector<HTMLButtonElement>(".save-status button");
    expect(header).not.toBeNull();
    await userEvent.click(header as HTMLButtonElement);
    // il ciclo c'è, ma i piatti uguali e la partecipazione vanno ancora salvati: non «Continua» (li salterebbe)
    expect(await screen.findByRole("button", { name: "Salva e continua" })).toBeInTheDocument();
    expect(screen.queryByText(/Non riesco a creare il ciclo/)).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Salva e continua" }));
    await waitFor(() => expect(screen.getByTestId("where")).toHaveTextContent("passo=3"));
    expect(createdCycles()).toHaveLength(2); // uno fallito, uno riuscito
    expect(server.cycles).toHaveLength(1);
  });

  it("menu-7: se la risposta si perde ma il ciclo c'è, «Riprova» lo ritrova invece di crearne un altro", async () => {
    let lost = true;
    server.hook = (c) => {
      if (c.method === "POST" && /\/cycles\/$/.test(c.path) && lost) {
        lost = false;
        // il server lo ha creato, la risposta non arriva
        server.cycles.push({
          id: 77,
          name: "Menu di prova",
          kind: "settimanale",
          length_days: 7,
          start_date: String((c.body as { start_date: string }).start_date),
          notes: "",
          active: false,
          row_version: 1,
          dishes: [],
          courses: [],
        });
        return Promise.reject(new TypeError("Failed to fetch"));
      }
      return undefined;
    };
    open();
    await toCourses();
    await userEvent.click(screen.getByRole("button", { name: "Crea il ciclo e compila" }));
    await screen.findByText(/Non riesco a creare il ciclo/);
    // «Riprova» del percorso (il pulsante grande in basso, non quello piccolo in alto)
    const retry = screen
      .getAllByRole("button", { name: "Riprova" })
      .find((b) => b.classList.contains("btn-primary"));
    await userEvent.click(retry as HTMLElement);
    await waitFor(() => expect(screen.getByTestId("where")).toHaveTextContent("ciclo=77"));
    expect(createdCycles()).toHaveLength(1);
    expect(server.cycles).toHaveLength(1);
  });

  it("riprende un ciclo lasciato a metà dall'elenco («?ciclo=») senza ricrearlo", async () => {
    server.cycles = [
      {
        id: 8,
        name: "Ciclo a metà",
        kind: "settimanale",
        length_days: 7,
        start_date: "2026-12-28",
        notes: "",
        active: false,
        row_version: 1,
        dishes: [],
        courses: [],
      },
    ];
    open("/s/1/cicli/nuovo?ciclo=8&passo=3");
    expect(await screen.findByText(/Giorno 1 · lunedì/)).toBeInTheDocument();
    expect(screen.getByText("Passo 3 di 4")).toBeInTheDocument();
    expect(createdCycles()).toHaveLength(0);
  });

  it("menu-12: una percentuale con più di 2 decimali si rifiuta subito, nella finestra del piatto", async () => {
    open();
    await toCourses();
    await userEvent.click(screen.getByRole("button", { name: "+ Aggiungi" }));
    const sheet = await screen.findByRole("dialog");
    await userEvent.type(within(sheet).getByLabelText("Piatto"), "insal");
    await userEvent.click(await within(sheet).findByRole("button", { name: /Insalata di prova/ }));
    await userEvent.type(within(sheet).getByLabelText(/Quanti ospiti lo prendono/), "33,333");
    await userEvent.click(within(sheet).getByRole("button", { name: "Aggiungi a tutti i giorni" }));
    expect(
      await within(sheet).findByText("Scrivi un numero da 0 a 100, al massimo con 2 decimali."),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("list", { name: "Piatti uguali tutti i giorni" }),
    ).not.toBeInTheDocument();
  });

  it("menu-12: se solo la partecipazione non si salva, il messaggio non dice che i piatti sono persi", async () => {
    server.hook = (c) =>
      c.method === "PUT" && /\/courses\/$/.test(c.path)
        ? json({ detail: "Controlla i dati inseriti." }, 400)
        : undefined;
    open();
    await toCourses();
    await userEvent.click(screen.getByRole("button", { name: "+ Aggiungi" }));
    const sheet = await screen.findByRole("dialog");
    await userEvent.type(within(sheet).getByLabelText("Piatto"), "insal");
    await userEvent.click(await within(sheet).findByRole("button", { name: /Insalata di prova/ }));
    await userEvent.type(within(sheet).getByLabelText(/Quanti ospiti lo prendono/), "60");
    await userEvent.click(within(sheet).getByRole("button", { name: "Aggiungi a tutti i giorni" }));
    await userEvent.click(await screen.findByRole("button", { name: "Crea il ciclo e compila" }));
    expect(await screen.findByText(/non riesco a salvare la partecipazione/)).toBeInTheDocument();
    expect(screen.queryByText(/i piatti non sono stati salvati/)).not.toBeInTheDocument();
    // il ciclo e i piatti uguali tutti i giorni ci sono; «Riprova» non crea un altro ciclo
    expect(server.cycles).toHaveLength(1);
    expect(server.cycles[0].dishes.length).toBe(14);
  });

  it("se i piatti uguali tutti i giorni non si salvano dopo la creazione, «Riprova» li salva: nessun secondo ciclo, nessun piatto perso", async () => {
    let fail = true;
    server.hook = (c) =>
      fail && /dishes\/bulk\/$/.test(c.path) ? json({ detail: "Errore di prova" }, 500) : undefined;
    open();
    await toCourses();
    await userEvent.click(screen.getByRole("button", { name: "+ Aggiungi" }));
    const sheet = await screen.findByRole("dialog");
    await userEvent.type(within(sheet).getByLabelText("Piatto"), "insal");
    await userEvent.click(await within(sheet).findByRole("button", { name: /Insalata di prova/ }));
    await userEvent.click(within(sheet).getByRole("button", { name: "Aggiungi a tutti i giorni" }));
    await userEvent.click(await screen.findByRole("button", { name: "Crea il ciclo e compila" }));
    expect(
      await screen.findByText(/non riesco a salvare i piatti uguali tutti i giorni/),
    ).toBeInTheDocument();
    // l'elenco dei piatti resta visibile e il pulsante non è «Continua» (che li salterebbe)
    expect(screen.getByRole("list", { name: "Piatti uguali tutti i giorni" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Continua" })).not.toBeInTheDocument();
    // la pagina non crede che il ciclo sia sparito solo perché l'elenco in memoria è vecchio
    await new Promise((r) => setTimeout(r, 50));
    fail = false;
    await userEvent.click(screen.getAllByRole("button", { name: "Riprova" }).at(-1) as HTMLElement);
    await waitFor(() => expect(screen.getByTestId("where")).toHaveTextContent("passo=3"));
    expect(server.cycles).toHaveLength(1);
    expect(server.cycles[0].dishes).toHaveLength(14);
  });

  it("togliere l'ultimo piatto uguale di una portata toglie anche la sua percentuale (nessun blocco invisibile)", async () => {
    open();
    await toCourses();
    await userEvent.click(screen.getByRole("button", { name: "+ Aggiungi" }));
    const sheet = await screen.findByRole("dialog");
    await userEvent.type(within(sheet).getByLabelText("Piatto"), "insal");
    await userEvent.click(await within(sheet).findByRole("button", { name: /Insalata di prova/ }));
    await userEvent.type(within(sheet).getByLabelText(/Quanti ospiti lo prendono/), "150");
    await userEvent.click(within(sheet).getByRole("button", { name: "Aggiungi a tutti i giorni" }));
    // 150 non è valido: la finestra resta aperta con l'errore, nulla è stato aggiunto
    expect(await within(sheet).findByText(/da 0 a 100/)).toBeInTheDocument();
    await userEvent.clear(within(sheet).getByLabelText(/Quanti ospiti lo prendono/));
    await userEvent.type(within(sheet).getByLabelText(/Quanti ospiti lo prendono/), "60");
    await userEvent.click(within(sheet).getByRole("button", { name: "Aggiungi a tutti i giorni" }));
    await userEvent.click(await screen.findByRole("button", { name: "Togli Insalata di prova" }));
    // senza il piatto non resta nessuna percentuale da correggere: si può creare il ciclo
    await userEvent.click(screen.getByRole("button", { name: "Crea il ciclo e compila" }));
    await waitFor(() => expect(screen.getByTestId("where")).toHaveTextContent("passo=3"));
    expect(
      server.posts(/\/courses\//).length + server.calls.filter((c) => c.method === "PUT").length,
    ).toBe(0);
  });
});

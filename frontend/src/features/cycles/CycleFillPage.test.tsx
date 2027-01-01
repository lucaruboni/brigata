import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { MenuCycle } from "../../api/types";
import { CycleFillPage } from "./CycleFillPage";
import { cycleLocalKey } from "./wizardModel";
import { FakeServer, dish, recipe, renderAt } from "./testKit";

const R = {
  pasta: recipe(1, "Pasta di prova", "primo"),
  risotto: recipe(2, "Risotto di prova", "primo"),
  zuppa: recipe(3, "Zuppa di prova", "primo"),
  minestra: recipe(4, "Minestra di prova", "primo"),
  arrosto: recipe(5, "Arrosto di prova", "secondo"),
};

function makeCycle(over: Partial<MenuCycle> = {}): MenuCycle {
  return {
    id: 5,
    name: "Ciclo di prova",
    kind: "settimanale",
    length_days: 7,
    start_date: "2026-12-28",
    notes: "",
    active: true,
    row_version: 1,
    // giorno 1 e giorno 5: un primo a cena
    dishes: [dish(1, 1, "cena", "primo", R.risotto), dish(2, 5, "cena", "primo", R.zuppa)],
    courses: [],
    ...over,
  };
}

describe("Compila velocemente (pagina dei giorni)", () => {
  const fetchMock = vi.fn();
  let server: FakeServer;

  beforeEach(() => {
    localStorage.clear();
    server = new FakeServer();
    server.recipes = Object.values(R);
    server.cycles = [makeCycle()];
    fetchMock.mockReset();
    vi.stubGlobal("fetch", fetchMock);
    document.cookie = "csrftoken=t; path=/";
    server.install(fetchMock);
  });
  afterEach(() => vi.unstubAllGlobals());

  const open = (entry = "/s/1/cicli/5/compila") =>
    renderAt(<CycleFillPage />, { route: "/s/:sid/cicli/:id/compila", entry });

  const typeInto = async (label: RegExp, text: string) => {
    const box = await screen.findByRole("combobox", { name: label });
    await userEvent.click(box);
    await userEvent.type(box, text);
    return box;
  };

  it("si apre sul primo giorno da finire, con i giorni scritti qui e il giorno nell'indirizzo", async () => {
    open();
    expect(await screen.findByText(/Giorno 1 · lunedì/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Avanti: giorno 2" })).toBeInTheDocument();
    await waitFor(() => expect(screen.getByTestId("where")).toHaveTextContent("giorno=1"));
  });

  it("il giorno nell'indirizzo riapre quel giorno, con il piatto già scritto", async () => {
    open("/s/1/cicli/5/compila?giorno=5");
    expect(await screen.findByText(/Giorno 5 · venerdì/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Cambia .*Zuppa di prova/ })).toBeInTheDocument();
  });

  it("menu-1: un aggiornamento in sottofondo non fa sembrare modificato un giorno non toccato né cancella il lavoro altrui", async () => {
    const { client } = open();
    await screen.findByText(/Giorno 1 · lunedì/);
    expect(screen.getByRole("button", { name: "Avanti: giorno 2" })).toBeInTheDocument();

    // un collega aggiunge un piatto al giorno 5 e la lista dei cicli si ricarica
    server.cycles[0].dishes.push({ ...dish(9, 5, "cena", "primo", R.minestra), sort: 1 });
    await act(async () => {
      await client.invalidateQueries({ queryKey: ["s", 1, "cycles"] });
    });
    // nessun «Salva»: nulla è stato toccato qui
    expect(screen.getByRole("button", { name: "Avanti: giorno 2" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Salva e vai/ })).not.toBeInTheDocument();

    // si scrive un piatto al giorno 1 e si va avanti: si salva SOLO il giorno 1
    await typeInto(/Primo 1 · Pranzo giorno 1/, "Pasta");
    await userEvent.keyboard("{Enter}");
    await userEvent.click(await screen.findByRole("button", { name: "Salva e vai al giorno 2" }));
    await waitFor(() => expect(server.posts(/bulk\/$/)).toHaveLength(1));
    const body = server.posts(/bulk\/$/)[0].body as {
      replace: { day_index: number; service_type: string }[];
      dishes: { recipe: number }[];
    };
    expect(body.replace).toEqual([{ day_index: 1, service_type: "pranzo" }]);
    expect(body.dishes.map((d) => d.recipe)).toEqual([R.pasta.id]);
    // il piatto del collega è ancora sul server
    expect(server.cycles[0].dishes.some((d) => d.recipe === R.minestra.id)).toBe(true);
  });

  it("menu-1: se il server cambia sotto un giorno modificato qui, chiede quale versione tenere", async () => {
    const { client } = open();
    await screen.findByText(/Giorno 1 · lunedì/);
    await typeInto(/Primo 1 · Pranzo giorno 1/, "Pasta");
    await userEvent.keyboard("{Enter}");
    // il giorno 1 viene cambiato anche altrove (pranzo)
    server.cycles[0].dishes.push(dish(9, 1, "pranzo", "primo", R.zuppa));
    await act(async () => {
      await client.invalidateQueries({ queryKey: ["s", 1, "cycles"] });
    });
    expect(
      await screen.findByText("Il giorno 1 è stato cambiato anche da un altro dispositivo."),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Tieni la mia versione" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Usa l'altra" })).toBeInTheDocument();
    // senza una scelta non si salva nulla
    expect(server.posts(/bulk\/$/)).toHaveLength(0);
  });

  it("due dispositivi: prima di salvare si rilegge il ciclo, così un giorno cambiato altrove non si sovrascrive", async () => {
    open();
    await screen.findByText(/Giorno 1 · lunedì/);
    await typeInto(/Primo 1 · Pranzo giorno 1/, "Pasta");
    await userEvent.keyboard("{Enter}");
    // l'altro dispositivo scrive il pranzo del giorno 1: qui nessun aggiornamento è ancora arrivato
    server.cycles[0].dishes.push(dish(9, 1, "pranzo", "primo", R.zuppa));
    await userEvent.tab(); // lascia il campo: la barra in basso torna
    await userEvent.click(await screen.findByRole("button", { name: /Salva e vai al giorno 2/ }));
    expect(
      await screen.findByText("Il giorno 1 è stato cambiato anche da un altro dispositivo."),
    ).toBeInTheDocument();
    // il giorno dell'altro dispositivo non è stato cancellato
    expect(server.posts(/bulk\/$/)).toHaveLength(0);
    expect(server.cycles[0].dishes.some((d) => d.recipe_name === "Zuppa di prova")).toBe(true);
    // la mia versione resta qui, sul telefono
    expect(localStorage.getItem(cycleLocalKey(1, 5))).toContain("Pasta di prova");
    // scelta «Tieni la mia versione»: il messaggio di prima sparisce e il giorno si salva
    await userEvent.click(screen.getByRole("button", { name: "Vai al giorno 1" }));
    await userEvent.click(await screen.findByRole("button", { name: "Tieni la mia versione" }));
    expect(screen.queryByText(/Non riesco a salvare i giorni/)).not.toBeInTheDocument();
    await userEvent.click(await screen.findByRole("button", { name: /Salva e vai al giorno 2/ }));
    await waitFor(() => expect(server.posts(/bulk\/$/)).toHaveLength(1));
    expect(server.cycles[0].dishes.some((d) => d.recipe_name === "Pasta di prova")).toBe(true);
  });

  it("menu-9: quello che si scrive resta su questo telefono, avvisa se si chiude e si ritrova dopo una ricarica", async () => {
    const view = open();
    await typeInto(/Primo 1 · Pranzo giorno 1/, "Pasta");
    await userEvent.keyboard("{Enter}");
    expect(await screen.findByText("Modifiche non salvate")).toBeInTheDocument();
    const stored = JSON.parse(localStorage.getItem(cycleLocalKey(1, 5)) ?? "null");
    expect(JSON.stringify(stored)).toContain("Pasta di prova");
    // chiudere o ricaricare la scheda chiede conferma
    const leave = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(leave);
    expect(leave.defaultPrevented).toBe(true);

    // ricarica: la pagina riparte da zero e ritrova il lavoro senza chiedere nulla
    view.unmount();
    open();
    expect(
      await screen.findByRole("button", { name: /Cambia .*Pasta di prova/ }),
    ).toBeInTheDocument();
  });

  it("menu-10: il testo scritto ma non scelto resta nella sua casella e non passa al giorno dopo", async () => {
    open();
    await typeInto(/Primo 1 · Pranzo giorno 1/, "Gnocchi di zucca");
    await userEvent.click(screen.getByRole("button", { name: "Giorno 2" }));
    expect(await screen.findByText(/Giorno 2 · martedì/)).toBeInTheDocument();
    const box = screen.getByRole("combobox", { name: /Primo 1 · Pranzo giorno 2/ });
    expect(box).toHaveValue("");
    // al giorno 1 il nome c'è, segnato come nuovo
    await userEvent.click(screen.getByRole("button", { name: "Giorno 1" }));
    const row = await screen.findByRole("button", { name: /Cambia .*Gnocchi di zucca/ });
    expect(within(row).getByText("nuovo")).toBeInTheDocument();
    expect(screen.getByText(/1 piatto nuovo non ancora salvato/)).toBeInTheDocument();
  });

  it("menu-2: aggiungere un piatto a una portata divisa in parti uguali non lo lascia a 0 porzioni", async () => {
    server.cycles = [
      makeCycle({
        dishes: [
          dish(1, 1, "cena", "primo", R.risotto, { share_percent: "50.00" }),
          dish(2, 1, "cena", "primo", R.zuppa, { share_percent: "50.00", sort: 1 }),
        ],
      }),
    ];
    open();
    await screen.findByText(/Giorno 1 · lunedì/);
    await userEvent.click(screen.getByRole("button", { name: "Aggiungi una casella: Primi Cena" }));
    await typeInto(/Primo 3 · Cena giorno 1/, "Minestra");
    await userEvent.keyboard("{Enter}");
    await userEvent.click(await screen.findByRole("button", { name: "Salva e vai al giorno 2" }));
    await waitFor(() => expect(server.posts(/bulk\/$/)).toHaveLength(1));
    const sent = (
      server.posts(/bulk\/$/)[0].body as { dishes: { recipe: number; share_percent: string }[] }
    ).dishes;
    expect(sent.map((d) => [d.recipe, d.share_percent])).toEqual([
      [R.risotto.id, "34"],
      [R.zuppa.id, "33"],
      [R.minestra.id, "33"],
    ]);
  });

  it("C6: un giorno a metà non è «completo»: le caselle vuote restano e si contano", async () => {
    server.cycles = [
      makeCycle({
        dishes: [
          // pranzo con 3 primi in due giorni, il giorno 2 con uno solo
          dish(1, 1, "pranzo", "primo", R.risotto),
          dish(2, 1, "pranzo", "primo", R.zuppa, { sort: 1 }),
          dish(3, 1, "pranzo", "primo", R.pasta, { sort: 2 }),
          dish(4, 2, "pranzo", "primo", R.pasta),
        ],
      }),
    ];
    open("/s/1/cicli/5/compila?giorno=2");
    expect(await screen.findByText(/Giorno 2 · martedì/)).toBeInTheDocument();
    expect(screen.queryByText("completo")).not.toBeInTheDocument();
    expect(screen.getByRole("combobox", { name: /Primo 2 · Pranzo giorno 2/ })).toBeInTheDocument();
    expect(screen.getByRole("combobox", { name: /Primo 3 · Pranzo giorno 2/ })).toBeInTheDocument();
  });

  it("C4: «Copia da…» riempie solo le caselle vuote, e «Annulla» resta nella riga", async () => {
    server.cycles = [
      makeCycle({
        dishes: [dish(1, 1, "pranzo", "primo", R.risotto), dish(2, 2, "pranzo", "primo", R.pasta)],
      }),
    ];
    open("/s/1/cicli/5/compila?giorno=2");
    await screen.findByText(/Giorno 2 · martedì/);
    await userEvent.click(screen.getByRole("button", { name: "Copia da…" }));
    await userEvent.click(
      await screen.findByRole("button", { name: /Giorno 1 · lunedì · 1 piatto/ }),
    );
    // il piatto già scritto non è stato sostituito; il copiato è in una casella vuota
    expect(screen.getByRole("button", { name: /Cambia .*Pasta di prova/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Cambia .*Risotto di prova/ })).toBeInTheDocument();
    expect(screen.getByText("Copiati 1 piatto dal giorno 1")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Annulla" }));
    expect(
      screen.queryByRole("button", { name: /Cambia .*Risotto di prova/ }),
    ).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Cambia .*Pasta di prova/ })).toBeInTheDocument();
  });

  it("C22: incollare più righe riempie le caselle seguenti, collega i nomi uguali e segna gli altri come nuovi", async () => {
    open();
    const box = await screen.findByRole("combobox", { name: /Primo 1 · Pranzo giorno 1/ });
    await userEvent.click(box);
    await userEvent.paste("risotto di prova\nLasagne al forno\n- Pasta di prova");
    expect(await screen.findByText("Incollati 3 piatti")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /Cambia .*Pranzo giorno 1: Risotto di prova/ }),
    ).toBeInTheDocument();
    const nuovo = screen.getByRole("button", {
      name: /Cambia .*Pranzo giorno 1: Lasagne al forno/,
    });
    expect(within(nuovo).getByText("nuovo")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /Cambia .*Pranzo giorno 1: Pasta di prova/ }),
    ).toBeInTheDocument();
  });
});

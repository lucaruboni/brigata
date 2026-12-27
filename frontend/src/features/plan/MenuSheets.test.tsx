/// <reference types="node" />
import { describe, expect, it } from "vitest";
import { render, screen, within } from "@testing-library/react";
import { MenuSheets, UnsupportedChars, dayPages } from "./MenuSheets";
import { readFileSync } from "node:fs";
import type { DailyMenu, MenuDay, MenuService } from "../../api/types";

const svc = (type: "pranzo" | "cena", label: string, names: string[]): MenuService => ({
  service_type: type,
  label,
  buffet: [],
  courses: [
    { course: "primo", label: "Primo", dishes: names.map((name) => ({ name, marks: "" })) },
  ],
  alternatives: [],
});
const day = (layout: MenuDay["layout"]): MenuDay => ({
  date: "2026-12-17",
  date_long: "Giovedì 17 dicembre 2026",
  layout,
  services: [
    svc("pranzo", "Pranzo", ["Zuppa di prova"]),
    svc("cena", "Cena", ["Arrosto di prova"]),
  ],
});
const menu = (d: MenuDay, extra: Partial<DailyMenu> = {}): DailyMenu => ({
  title: "Menu della sera",
  alternatives_title: "Alternative",
  buffet_title: "Al buffet",
  footer: "Coperto incluso",
  date_from: d.date,
  date_to: d.date,
  days: [d],
  ...extra,
});

describe("pagine del menu (la regola la decide il server, una sola per PDF e stampa)", () => {
  it("split «day»: pranzo e cena sulla stessa pagina; split «service»: una pagina per servizio", () => {
    expect(dayPages(day({ split: "day", font_pt: 13 }))).toHaveLength(1);
    expect(dayPages(day({ split: "service", font_pt: 12 }))).toHaveLength(2);
    expect(dayPages(day(undefined))).toHaveLength(1);
  });

  it("ogni pagina ripete titolo, data e testo in fondo, e porta il corpo scelto dal server", () => {
    const { container } = render(
      <MenuSheets menu={menu(day({ split: "service", font_pt: 12.5 }))} />,
    );
    const article = screen.getByRole("article", { name: "Giovedì 17 dicembre 2026" });
    expect(within(article).getAllByRole("heading", { name: "Menu della sera" })).toHaveLength(2);
    expect(within(article).getAllByText("Coperto incluso")).toHaveLength(2);
    expect(within(article).getAllByText("Giovedì 17 dicembre 2026")).toHaveLength(2);
    const papers = container.querySelectorAll<HTMLElement>(".mn-paper");
    expect(papers).toHaveLength(2);
    expect(papers[0].style.getPropertyValue("--mn-size")).toBe("12.5");
    expect(within(papers[0]).getByText("Zuppa di prova")).toBeInTheDocument();
    expect(within(papers[0]).queryByText("Arrosto di prova")).toBeNull();
  });

  it("avvisa dei caratteri che il PDF non stampa come scritti", () => {
    render(<UnsupportedChars menu={menu(day(undefined), { unsupported_chars: ["🌱", "ő"] })} />);
    expect(screen.getByRole("status")).toHaveTextContent("🌱 ő");
  });
  it("niente avviso se tutto si stampa", () => {
    const { container } = render(
      <UnsupportedChars menu={menu(day(undefined), { unsupported_chars: [] })} />,
    );
    expect(container).toBeEmptyDOMElement();
  });
});

describe("stile del percorso (regressioni di impaginazione)", () => {
  const css = readFileSync("src/styles/wizard-servizio.css", "utf8");
  const rule = (sel: string) =>
    css.slice(css.indexOf(`${sel} {`), css.indexOf("}", css.indexOf(`${sel} {`)));
  it("il nome del piatto si restringe, il pulsante «Togli» no: 48 x 48 su ogni riga (S8)", () => {
    expect(rule(".sv-name")).toMatch(/flex: 1 1 0/);
    expect(rule(".sv-name")).toMatch(/min-width: 0/);
    expect(rule(".sv-row .sv-togli")).toMatch(/flex: none/);
    expect(rule(".sv-row .sv-togli")).toMatch(/width: 48px/);
    expect(rule(".sv-row .sv-togli")).toMatch(/height: 48px/);
  });
  it("la stampa usa una pagina A4 con margini di 15 mm e un'interruzione dopo ogni pagina del menu (S6)", () => {
    expect(css).toMatch(/@page menu \{\s*size: A4;\s*margin: 15mm;/);
    expect(css).toMatch(/break-after: page/);
  });
});

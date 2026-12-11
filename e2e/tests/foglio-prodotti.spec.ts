import { expect, test } from "@playwright/test";
import { Api, registerViaUi } from "./helpers";

/**
 * Passo 4 del wizard: il foglio unico è la scelta proposta per prima. Si scarica il modello, lo si
 * compila (qui simulato) e lo si carica: anteprima per fornitore, poi importazione con fornitori nuovi.
 */
test("wizard: modello scaricabile, foglio da stampare e import di più fornitori", async ({ page }) => {
  await registerViaUi(page);
  await page.getByRole("button", { name: "Crea la tua cucina" }).click();
  await page.getByLabel("Nome della struttura").fill("Hotel Foglio");
  await page.getByRole("button", { name: "Crea e continua" }).click();
  await expect(page.getByRole("heading", { name: "Configura la tua cucina" })).toBeVisible();
  const sid = Number(new URL(page.url()).pathname.split("/")[2]);
  await page.getByRole("button", { name: "Scelgo il rapido" }).click();
  const next = page.getByRole("button", { name: "Avanti", exact: true });
  await page.getByLabel("Cena: coperti").fill("40");
  await next.click();
  await expect(page.getByRole("heading", { name: "Tipo di menu", exact: true })).toBeVisible();
  await next.click();
  await expect(page.getByRole("heading", { name: "Fornitori", exact: true })).toBeVisible();
  await next.click(); // nessun fornitore: li creerà il foglio

  await expect(page.getByRole("heading", { name: "Ingredienti e prodotti", exact: true })).toBeVisible();
  await expect(page.getByRole("tab", { name: "Foglio" })).toHaveAttribute("aria-selected", "true");
  await expect(page.getByText("Per ogni riga bastano")).toBeVisible();

  // modello per Excel: intestazioni dell'import
  const download = page.waitForEvent("download");
  await page.getByRole("link", { name: "Scarica il modello Excel" }).click();
  const file = await download;
  expect(file.suggestedFilename()).toBe("brigata-modello-prodotti.csv");
  const fs = await import("node:fs");
  const header = fs.readFileSync((await file.path())!, "utf-8").replace(/^﻿/, "").split(/\r?\n/)[0];
  expect(header).toContain("fornitore;ingrediente;nome commerciale;contenuto;unità");

  // foglio da stampare: è un PDF vero
  const href = await page.getByRole("link", { name: "Foglio da stampare" }).getAttribute("href");
  expect(href).toContain("tipo=pdf");
  const api = new Api(page);
  const pdf = await page.request.get(href!);
  expect(pdf.headers()["content-type"]).toBe("application/pdf");
  expect((await pdf.body()).subarray(0, 5).toString()).toBe("%PDF-");

  // il foglio compilato: due fornitori nuovi, una riga sbagliata
  const compiled =
    "﻿" +
    header +
    "\r\n" +
    "Ortofrutta Bianchi;Pomodori;Pomodoro ramato;5;kg;cassa;;;;;;\r\n" +
    "Ortofrutta Bianchi;Basilico;;100;g;mazzo;;;;;;\r\n" +
    "Caseificio Valle;Mozzarella fior di latte;Fiordilatte 1 kg;1;kg;busta;6;;;;;\r\n" +
    "Caseificio Valle;Panna da cucina;;uno;l;brick;;;;;;\r\n";
  await page.getByLabel("File CSV compilato").setInputFiles({
    name: "prodotti.csv",
    mimeType: "text/csv",
    buffer: Buffer.from(compiled, "utf-8"),
  });
  const preview = page.getByRole("region", { name: "Anteprima dell'importazione" });
  await expect(preview).toContainText("Ortofrutta Bianchi");
  await expect(preview).toContainText("Caseificio Valle");
  await expect(preview).toContainText("2 fornitori nuovi");
  await expect(preview).toContainText("Riga 5");
  expect((await api.get(`/api/s/${sid}/suppliers/`)).length).toBe(0); // anteprima: nulla salvato
  await preview.getByRole("button", { name: "Importa 3 prodotti" }).click();
  await expect(page.getByText("Importati 3 prodotti")).toBeVisible();
  const suppliers = await api.get(`/api/s/${sid}/suppliers/`);
  expect(suppliers.map((s: { name: string }) => s.name).sort()).toEqual(["Caseificio Valle", "Ortofrutta Bianchi"]);
  expect((await api.get(`/api/s/${sid}/products/`)).length).toBe(3);
});

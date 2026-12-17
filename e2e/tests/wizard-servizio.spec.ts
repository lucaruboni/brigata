import { expect, test } from "@playwright/test";
import { Api, isoDate } from "./helpers";

/**
 * Percorso guidato «Pianifica il servizio» fino al menu da stampare (anteprima e PDF).
 * Dati tutti fittizi.
 */

async function seed(api: Api, sid: number) {
  const base = `/api/s/${sid}`;
  const ing = await api.post(`${base}/ingredients/`, { name: "Ingrediente di prova" });
  const recipe = (name: string, category: string, extra: object = {}) =>
    api.post(`${base}/recipes/`, {
      name,
      category,
      reference_portions: "1",
      lines: [{ ingredient: ing.id, quantity: "100", unit: "g", basis: "netto", sort: 0 }],
      ...extra,
    });
  const primo = await recipe("Zuppa di prova", "primo", { menu_marks: "V" });
  const secondo = await recipe("Arrosto di prova", "secondo", { menu_marks: "*" });
  await recipe("Dolce di prova", "dessert");
  const cycle = await api.post(`${base}/cycles/`, {
    name: "Ciclo di prova",
    kind: "giornaliero",
    length_days: 1,
    start_date: isoDate(0),
  });
  for (const [r, course] of [
    [primo, "primo"],
    [secondo, "secondo"],
  ] as const) {
    await api.post(`${base}/cycles/${cycle.id}/dishes/`, {
      day_index: 1,
      service_type: "cena",
      course,
      recipe: r.id,
      serving: "tutti",
    });
  }
  await api.patch(`${base}/settings/`, {
    menu_title: "Menu della sera",
    menu_footer: "Coperto incluso",
    row_version: (await api.get(`${base}/settings/`)).row_version,
  });
  return { base };
}

test("dal ciclo: percorso guidato, riepilogo, menu da stampare e PDF", async ({ page }) => {
  const api = new Api(page);
  const { sid } = await api.registerAndCreateStructure("Hotel Wizard Ciclo");
  const { base } = await seed(api, sid);
  const date = isoDate(3);

  await page.goto(`/s/${sid}/pianifica?data=${date}&servizio=cena`);
  await page.getByRole("link", { name: "Pianifica il servizio" }).click();
  await expect(page.getByText(/Passo 1 di 4/)).toBeVisible();
  await page.getByLabel("Coperti previsti").fill("40");
  await page.getByRole("button", { name: "Avanti" }).click();

  await expect(page.getByText(/Passo 2 di 4/)).toBeVisible();
  await expect(page.getByText(/cade nel giorno 1 del ciclo/)).toBeVisible();
  await page.getByRole("button", { name: "Avanti" }).click();

  // il ciclo compila tutto: si arriva al riepilogo
  await expect(page.getByText(/Passo 4 di 4/)).toBeVisible();
  const summary = page.getByRole("region", { name: "Riepilogo" });
  await expect(summary.getByText("Zuppa di prova")).toBeVisible();
  await expect(summary.getByText("Arrosto di prova")).toBeVisible();
  await expect(summary.getByText(/40/)).toBeVisible();
  const services = await api.get(`${base}/services/?date_from=${date}&date_to=${date}`);
  expect(services).toHaveLength(1);
  expect(services[0].covers).toBe(40);

  await page.getByRole("link", { name: "Stampa il menu del giorno" }).click();
  const sheet = page.getByRole("article");
  await expect(sheet.getByRole("heading", { name: "Menu della sera" })).toBeVisible();
  await expect(sheet.getByText(/Zuppa di prova\s+V/)).toBeVisible();
  await expect(sheet.getByText(/Arrosto di prova\s+\*/)).toBeVisible();
  await expect(sheet.getByText("Coperto incluso")).toBeVisible();
  await expect(page.getByRole("button", { name: "Stampa", exact: true })).toBeEnabled();

  const downloadPromise = page.waitForEvent("download");
  await page.getByRole("button", { name: "Scarica PDF" }).click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toMatch(/^menu-del-giorno-\d{8}-\d{8}\.pdf$/);
  const path = await download.path();
  const fs = await import("node:fs");
  expect(fs.readFileSync(path).subarray(0, 4).toString()).toBe("%PDF");
});

test("da zero: aggiungo un piatto per portata e arrivo al riepilogo", async ({ page }) => {
  const api = new Api(page);
  const { sid } = await api.registerAndCreateStructure("Hotel Wizard Zero");
  await seed(api, sid);
  const date = isoDate(4);

  await page.goto(`/s/${sid}/pianifica/servizio?data=${date}&servizio=pranzo`);
  await page.getByRole("button", { name: "Avanti" }).click();
  await page.getByLabel(/Parto da zero/).check();
  await page.getByRole("button", { name: "Avanti" }).click();

  await expect(page.getByText(/Passo 3 di 4/)).toBeVisible();
  await page.getByLabel("Portata").selectOption("dessert");
  await page.getByLabel("Piatto da aggiungere").fill("Dolce");
  await page.getByRole("option", { name: /Dolce di prova/ }).click();
  await expect(page.getByRole("group", { name: "Dessert" }).getByText("Dolce di prova")).toBeVisible();

  await page.getByRole("button", { name: "Al riepilogo" }).click();
  await expect(page.getByText(/Passo 4 di 4/)).toBeVisible();
  await expect(page.getByRole("link", { name: "Vedi cosa ordinare" })).toBeVisible();
  await page.getByRole("link", { name: "Stampa il menu del giorno" }).click();
  await expect(page.getByRole("article").getByText("Dolce di prova")).toBeVisible();
});

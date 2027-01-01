import { expect, test } from "@playwright/test";
import { Api, openPlanView, openSupplier, seedFilettoWorld } from "./helpers";

/**
 * Riepilogo «Da ordinare»: da «Da ordinare» si apre un unico PDF a tabella (per fornitore, senza
 * prezzi) da guardare, stampare o scaricare. È distinto dai PDF degli ordini e non crea ordini.
 */
test("fabbisogni: niente costi, riepilogo PDF «Da ordinare» da vedere, stampare e scaricare", async ({ page }) => {
  const api = new Api(page);
  const { sid } = await api.registerAndCreateStructure("Hotel Riepilogo");
  const world = await seedFilettoWorld(api, sid, { days: 4, covers: 40 });

  await page.goto(`/s/${sid}/pianifica?data=${world.date}&periodo=giorno`);
  await expect(page.getByRole("navigation", { name: "Giorno" })).toBeVisible();
  await openPlanView(page, "Da ordinare");
  const needs = page.getByRole("region", { name: "Da ordinare" });
  await openSupplier(page, /Fornitore Seed/);
  await expect(needs.getByText("Filetto di manzo", { exact: true })).toBeVisible();
  // il costo stimato non c'è più: solo quantità e confezioni
  await expect(needs.getByText(/Costo stimato|€/)).toHaveCount(0);

  await needs.getByRole("link", { name: /Riepilogo da ordinare/ }).click();
  await expect(page).toHaveURL(new RegExp(`/s/${sid}/pianifica/riepilogo\\?da=${world.date}&a=${world.date}`));
  await expect(page.getByRole("heading", { name: "Da ordinare" })).toBeVisible();

  // il PDF vero è disegnato (non un foglio bianco)
  const sheet = page.locator("canvas.pdf-page").first();
  await expect(sheet).toBeVisible();
  await expect
    .poll(() =>
      sheet.evaluate((c: HTMLCanvasElement) => {
        const d = c.getContext("2d")!.getImageData(0, 0, c.width, c.height).data;
        let dark = 0;
        for (let i = 0; i < d.length; i += 16) if (d[i] < 128) dark++;
        return dark;
      }),
    )
    .toBeGreaterThan(200);

  // nitido: il canvas ha almeno il doppio dei pixel della larghezza mostrata (non un foglio stirato)
  const density = () =>
    sheet.evaluate((c: HTMLCanvasElement) => c.width / c.getBoundingClientRect().width);
  await expect.poll(density).toBeGreaterThanOrEqual(1.95);
  const shownWidth = await sheet.evaluate((c) => c.getBoundingClientRect().width);
  const scrollerWidth = await page.locator(".pdf-scroll").evaluate((e) => e.clientWidth);
  expect(shownWidth).toBeGreaterThan(Math.min(scrollerWidth, 860) * 0.95);

  // «Ingrandisci» raddoppia il foglio (scorrevole) e resta nitido; «Adatta» torna alla larghezza
  await page.getByRole("button", { name: "Ingrandisci" }).click();
  await expect
    .poll(() => page.locator("canvas.pdf-page").first().evaluate((c) => c.getBoundingClientRect().width))
    .toBeGreaterThan(shownWidth * 1.9);
  await expect
    .poll(() =>
      page.locator("canvas.pdf-page").first().evaluate((c: HTMLCanvasElement) => c.width / c.getBoundingClientRect().width),
    )
    .toBeGreaterThanOrEqual(1.95);
  await page.getByRole("button", { name: "Adatta" }).click();
  await expect
    .poll(() => page.locator("canvas.pdf-page").first().evaluate((c) => c.getBoundingClientRect().width))
    .toBeLessThan(shownWidth * 1.1);

  const actions = page.locator(".pdf-actions");
  // «Stampa» apre il PDF nel visualizzatore del browser (con la stampa)
  const printed = page.context().waitForEvent("request", (r) => r.url().includes(`/api/s/${sid}/plan/pdf/`));
  await actions.getByRole("button", { name: "Stampa" }).click();
  expect((await printed).url()).toContain(`date_from=${world.date}`);

  const download = page.waitForEvent("download");
  await actions.getByRole("button", { name: "Scarica", exact: true }).click();
  expect((await download).suggestedFilename()).toMatch(/^da-ordinare-.*\.pdf$/);

  // è un riepilogo: nessun ordine creato
  expect(await api.get(`/api/s/${sid}/orders/`)).toEqual([]);

  // si torna a «Da ordinare» dello stesso giorno
  await page.getByRole("link", { name: "Da ordinare" }).first().click();
  await expect(page).toHaveURL(new RegExp(`vista=ordinare.*data=${world.date}|data=${world.date}.*vista=ordinare`));
});

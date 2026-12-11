import { expect, test } from "@playwright/test";
import { Api, seedFilettoWorld } from "./helpers";

/**
 * «Invia al fornitore»: il PDF dell'ordine (senza prezzi) viene scaricato dal backend reale e
 * condiviso a mano. Su desktop non c'è la condivisione di file: il PDF viene scaricato.
 * Nessun invio automatico: l'ordine resta «confermato» finché lo chef non lo segna come inviato.
 */
test("invio PDF: conferma, scarica il PDF vero e propone (senza imporre) «Inviato»", async ({ page }) => {
  const api = new Api(page);
  const { sid } = await api.registerAndCreateStructure("Hotel Invio");
  const world = await seedFilettoWorld(api, sid, { days: 5, covers: 40 });
  const gen = await api.post(`/api/s/${sid}/plan/generate-orders/`, { date_from: world.date, date_to: world.date });
  const orderId = gen.orders[0].id as number;

  await page.goto(`/s/${sid}/ordini`);
  const card = page.locator(".order-group", { has: page.getByRole("heading", { name: world.supplier.name }) });
  await expect(card).toContainText("Bozza");

  // bozza: prima la conferma, poi la condivisione del PDF
  await card.getByRole("button", { name: /Conferma e invia/ }).click();
  const dlg = page.getByRole("dialog", { name: "Confermare e inviare?" });
  await expect(dlg).toContainText("Brigata non invia nulla da sola");
  await dlg.getByRole("button", { name: "Conferma", exact: true }).click();
  const ok = page.getByRole("dialog", { name: "Ordine confermato" });
  const download = page.waitForEvent("download");
  await ok.getByRole("button", { name: /Invia al fornitore/ }).click();
  const file = await download;
  expect(file.suggestedFilename()).toMatch(/^ordine-.*\.pdf$/);
  const path = await file.path();
  const fs = await import("node:fs");
  const bytes = fs.readFileSync(path!);
  expect(bytes.subarray(0, 5).toString()).toBe("%PDF-");

  // il PDF è stato condiviso: si propone, senza imporlo, di segnare l'ordine come inviato
  const ask = page.getByRole("dialog", { name: "Hai inviato l'ordine?" });
  await expect(ask).toBeVisible();
  await ask.getByRole("button", { name: "Non ora" }).click();
  expect((await api.get(`/api/s/${sid}/orders/${orderId}/`)).status).toBe("confermato");

  // ... e solo se l'utente lo sceglie, l'ordine diventa «inviato»
  await page.goto(`/s/${sid}/ordini/${orderId}`);
  const download2 = page.waitForEvent("download");
  await page.getByRole("button", { name: /Invia al fornitore/ }).first().click();
  await download2;
  await page.getByRole("dialog", { name: "Hai inviato l'ordine?" }).getByRole("button", { name: "Segna come inviato" }).click();
  await page.getByRole("dialog", { name: "Registrare l'invio" }).getByRole("button", { name: "Registra invio" }).click();
  await expect.poll(async () => (await api.get(`/api/s/${sid}/orders/${orderId}/`)).status).toBe("inviato");
});

test("PDF cumulativo: «Tutti i PDF del periodo» scarica un solo PDF", async ({ page }) => {
  const api = new Api(page);
  const { sid } = await api.registerAndCreateStructure("Hotel Cumulativo");
  const world = await seedFilettoWorld(api, sid, { days: 5, covers: 40 });
  await api.post(`/api/s/${sid}/plan/generate-orders/`, { date_from: world.date, date_to: world.date });
  await page.goto(`/s/${sid}/ordini`);
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Tutti i PDF del periodo" }).click();
  const file = await download;
  expect(file.suggestedFilename()).toMatch(/\.pdf$/);
});

test("anteprima PDF: pagina dedicata con il PDF disegnato, scarica e invio dopo la conferma", async ({ page }) => {
  const api = new Api(page);
  const { sid } = await api.registerAndCreateStructure("Hotel Anteprima");
  const world = await seedFilettoWorld(api, sid, { days: 5, covers: 40 });
  const gen = await api.post(`/api/s/${sid}/plan/generate-orders/`, { date_from: world.date, date_to: world.date });
  const orderId = gen.orders[0].id as number;

  await page.goto(`/s/${sid}/ordini`);
  const card = page.locator(".order-group", { has: page.getByRole("heading", { name: world.supplier.name }) });
  await card.getByRole("link", { name: /Anteprima PDF/ }).first().click();
  await expect(page).toHaveURL(new RegExp(`/s/${sid}/ordini/${orderId}/pdf$`));
  await expect(page.getByText("È una bozza")).toBeVisible();

  // il PDF vero è disegnato sul canvas (non è un foglio bianco)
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

  const actions = page.locator(".pdf-actions");
  const download = page.waitForEvent("download");
  await actions.getByRole("button", { name: "Scarica", exact: true }).click();
  expect((await download).suggestedFilename()).toMatch(/\.pdf$/);

  // dalla bozza: conferma, l'anteprima si aggiorna (niente più BOZZA) e il PDF si può inviare
  await actions.getByRole("button", { name: /Conferma e invia/ }).click();
  await page.getByRole("dialog", { name: "Confermare e inviare?" }).getByRole("button", { name: "Conferma", exact: true }).click();
  await page.getByRole("dialog", { name: "Ordine confermato" }).getByRole("button", { name: "Chiudi" }).last().click();
  await expect(page.getByText("È una bozza")).toHaveCount(0);
  const sent = page.waitForEvent("download");
  await actions.getByRole("button", { name: /Invia al fornitore/ }).click();
  await sent;
  await expect(page.getByRole("dialog", { name: "Hai inviato l'ordine?" })).toBeVisible();
  expect((await api.get(`/api/s/${sid}/orders/${orderId}/`)).status).toBe("confermato");
});

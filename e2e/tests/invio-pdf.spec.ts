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

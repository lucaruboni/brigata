import { expect, test } from "@playwright/test";
import { Api, fakeWhatsApp, seedFilettoWorld } from "./helpers";

/**
 * «Conferma e invia»: messaggio WhatsApp già scritto nella chat del fornitore e PDF dell'ordine (senza prezzi)
 * dal backend reale. Su desktop non c'è la condivisione di file: il PDF viene scaricato.
 * Nessun invio automatico: l'ordine resta «confermato» finché lo chef non risponde «Sì, inviato».
 */
test("invio: numero chiesto una volta, WhatsApp già scritto, PDF vero, «Inviato» solo dopo il sì", async ({
  page,
  context,
}) => {
  const opened = await fakeWhatsApp(context);
  const api = new Api(page);
  const { sid } = await api.registerAndCreateStructure("Hotel Invio");
  const world = await seedFilettoWorld(api, sid, { days: 5, covers: 40 });
  const gen = await api.post(`/api/s/${sid}/plan/generate-orders/`, { date_from: world.date, date_to: world.date });
  const orderId = gen.orders[0].id as number;
  const status = async () => (await api.get(`/api/s/${sid}/orders/${orderId}/`)).status as string;

  await page.goto(`/s/${sid}/ordini`);
  const card = page.locator(".ord-row", { hasText: world.supplier.name });
  await expect(card).toContainText("Bozza");
  await card.getByRole("button", { name: /Conferma e invia/ }).click();
  const sheet = page.getByRole("dialog", { name: world.supplier.name });

  // il numero manca: si scrive qui e resta nella scheda del fornitore
  await sheet.getByLabel(`Numero WhatsApp di ${world.supplier.name}`).fill("333 0000001");
  await sheet.getByRole("button", { name: "Salva il numero" }).click();
  await expect(sheet.getByRole("link", { name: "Apri WhatsApp" })).toBeVisible();
  await expect(sheet.getByText("Si apre la chat di +39 333 0000001")).toBeVisible();
  const saved = (await api.get(`/api/s/${sid}/suppliers/`)).find((s: { id: number }) => s.id === world.supplier.id);
  expect(saved.whatsapp).toBe("333 0000001");

  // il PDF è quello vero
  const download = page.waitForEvent("download");
  await sheet.getByRole("button", { name: "Scarica il PDF" }).click();
  const file = await download;
  expect(file.suggestedFilename()).toMatch(/^ordine-.*\.pdf$/);
  const fs = await import("node:fs");
  expect(fs.readFileSync((await file.path())!).subarray(0, 5).toString()).toBe("%PDF-");
  await sheet.getByRole("button", { name: "Non ancora" }).click();

  // WhatsApp si apre nella chat giusta con l'ordine già scritto, senza prezzi
  const popup = context.waitForEvent("page");
  await sheet.getByRole("link", { name: "Apri WhatsApp" }).click();
  await (await popup).close();
  expect(opened[0].pathname).toBe("/393330000001");
  const text = opened[0].searchParams.get("text") ?? "";
  expect(text).toContain("ordine da Hotel Invio");
  expect(text).toMatch(/\*Consegna [a-zì]+ \d{2}\/\d{2}\/\d{4}\*/);
  expect(text).not.toContain("€");
  expect(await status()).toBe("confermato"); // aprire WhatsApp non vuol dire aver inviato

  // la domanda sopravvive a una ricarica (il telefono può scaricare la pagina mentre si è in WhatsApp)
  await expect(sheet.getByText(/Hai inviato l'ordine/)).toBeVisible();
  await page.reload();
  await card.getByRole("button", { name: /Invia al fornitore/ }).click();
  await sheet.getByRole("button", { name: "Sì, inviato" }).click();
  await expect(sheet).toHaveCount(0);
  await expect.poll(status).toBe("inviato");
  await expect(card).toContainText(/Inviato/);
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
  const card = page.locator(".ord-row", { hasText: world.supplier.name });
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
  const send = page.getByRole("dialog", { name: world.supplier.name });
  const sent = page.waitForEvent("download");
  await send.getByRole("button", { name: "Scarica il PDF" }).click();
  await sent;
  await expect(send.getByText(/Hai inviato l'ordine/)).toBeVisible();
  await send.getByRole("button", { name: "Chiudi" }).click();
  await expect(page.getByText("È una bozza")).toHaveCount(0);
  await expect(actions.getByRole("button", { name: /Invia al fornitore/ })).toBeVisible();
  expect((await api.get(`/api/s/${sid}/orders/${orderId}/`)).status).toBe("confermato");
});

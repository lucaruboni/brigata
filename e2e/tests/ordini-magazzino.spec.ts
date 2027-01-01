import { expect, test } from "@playwright/test";
import { Api, isoDate, seedFilettoWorld } from "./helpers";

/**
 * Ordini e Magazzino: quantità con − / + nelle righe della bozza (salvate sul server) e pagina
 * Magazzino in vista tabella (ordinamento, conteggio compatto, vista ricordata).
 */
test("bozza: − e + cambiano la quantità, che resta salvata dopo il ricaricamento", async ({ page }) => {
  const api = new Api(page);
  const { sid } = await api.registerAndCreateStructure("Hotel Quantita");
  const world = await seedFilettoWorld(api, sid, { days: 5, covers: 40 });
  const gen = await api.post(`/api/s/${sid}/plan/generate-orders/`, { date_from: world.date, date_to: world.date });
  const orderId = gen.orders[0].id as number;
  const lineOf = async () => {
    const o = await api.get(`/api/s/${sid}/orders/${orderId}/`);
    return o.lines.find((l: { description: string }) => /Filetto/.test(l.description)) as { packs: string };
  };
  const start = Number((await lineOf()).packs);

  await page.goto(`/s/${sid}/ordini/${orderId}`);
  // date e note in testata, sopra le righe; nessun blocco «Dati della bozza»
  const head = page.getByRole("form", { name: "Date e note della bozza" });
  await expect(head.getByLabel("Consegna")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Dati della bozza" })).toHaveCount(0);
  const lines = page.getByRole("region", { name: "Righe da ordinare" });
  const headBox = (await head.boundingBox())!;
  const linesBox = (await lines.boundingBox())!;
  expect(headBox.y).toBeLessThan(linesBox.y);
  expect(linesBox.y).toBeLessThan(page.viewportSize()!.height * 0.5); // le righe si vedono subito, senza scorrere

  const input = lines.getByLabel(/Confezioni di .*Filetto/);
  await expect(input).toHaveValue(String(start));
  const plus = lines.getByRole("button", { name: /Aumenta .*Filetto/ });
  const minus = lines.getByRole("button", { name: /Diminuisci .*Filetto/ });
  for (const b of [plus, minus]) {
    const box = (await b.boundingBox())!;
    expect(box.width).toBeGreaterThanOrEqual(44);
    expect(box.height).toBeGreaterThanOrEqual(44);
  }
  await plus.click();
  await plus.click();
  await minus.click();
  await expect(input).toHaveValue(String(start + 1));
  await expect.poll(async () => Number((await lineOf()).packs)).toBe(start + 1);

  await page.reload();
  await expect(lines.getByLabel(/Confezioni di .*Filetto/)).toHaveValue(String(start + 1));

  // a mano si può ancora scrivere il numero; a 0 la riga resta (con «Togli» esplicito)
  const typed = lines.getByLabel(/Confezioni di .*Filetto/);
  await typed.fill("0");
  await typed.blur();
  await expect.poll(async () => Number((await lineOf()).packs)).toBe(0);
  await expect(lines.getByText(/Quantità 0: la riga non verrà ordinata/)).toBeVisible();
  await expect(lines.getByRole("button", { name: /Diminuisci .*Filetto/ })).toBeDisabled();
  expect((await api.get(`/api/s/${sid}/orders/${orderId}/`)).lines.length).toBeGreaterThan(1);
});

test("bozza: accanto alla riga compaiono scorta e ultimo ordine", async ({ page }) => {
  const api = new Api(page);
  const { sid } = await api.registerAndCreateStructure("Hotel Contesto");
  const world = await seedFilettoWorld(api, sid, { days: 6, covers: 40 });
  const base = `/api/s/${sid}`;
  const gen = await api.post(`${base}/plan/generate-orders/`, { date_from: world.date, date_to: world.date });
  const orderId = gen.orders[0].id as number;
  await api.post(`${base}/stock-counts/`, { ingredient: world.filetto.ing.id, quantity: "3", unit: "kg" });
  // ordine precedente confermato con lo stesso prodotto
  const prev = await api.post(`${base}/orders/`, { supplier: world.supplier.id, delivery_date: isoDate(2) });
  await api.post(`${base}/orders/${prev.id}/lines/`, { product: world.filetto.prod.id, packs: "4" });
  const fresh = await api.get(`${base}/orders/${prev.id}/`);
  await api.post(`${base}/orders/${prev.id}/transition/`, { to: "confermato", row_version: fresh.row_version });

  await page.goto(`/s/${sid}/ordini/${orderId}`);
  const lines = page.getByRole("region", { name: "Righe da ordinare" });
  const ctx = lines.getByLabel("Contesto della riga").filter({ hasText: /Scorta 3 kg/ });
  await expect(ctx).toContainText(/Ultimo 4 conf\. il \d{2}\/\d{2}/);
  await expect(ctx).toContainText("4 sett.: 4 conf. in 1 ordine");
  await expect(ctx).toContainText("In arrivo 4 conf.");
  // l'altra riga (panna) non è mai stata contata: scorta sconosciuta
  await expect(lines.getByText("Scorta sconosciuta").first()).toBeVisible();
});

test("magazzino: tabella ordinabile, conteggio aggiornato, vista ricordata, vecchio indirizzo", async ({ page }) => {
  const api = new Api(page);
  const { sid } = await api.registerAndCreateStructure("Hotel Magazzino");
  const base = `/api/s/${sid}`;
  const make = async (name: string, qty: string | null) => {
    const ing = await api.post(`${base}/ingredients/`, { name });
    if (qty !== null) await api.post(`${base}/stock-counts/`, { ingredient: ing.id, quantity: qty, unit: "kg" });
    return ing;
  };
  await make("Aglio", "5");
  const basilico = await make("Basilico", "1");
  await make("Cipolle", "3");
  await make("Dragoncello", null);

  // il vecchio indirizzo «scorte» porta alla nuova pagina
  await page.goto(`/s/${sid}/scorte`);
  await expect(page).toHaveURL(new RegExp(`/s/${sid}/magazzino$`));
  await expect(page.getByRole("heading", { level: 1, name: "Magazzino" })).toBeVisible();

  await page.getByRole("radio", { name: "Tabella" }).click();
  const table = page.getByRole("table");
  await expect(table).toBeVisible();
  const names = () => table.getByRole("rowheader").evaluateAll((els) => els.map((e) => (e.textContent ?? "").trim()));
  await expect.poll(names).toEqual(["Aglio", "Basilico", "Cipolle", "Dragoncello"]);
  await expect(page.getByLabel("Scorta di Dragoncello")).toHaveAttribute("placeholder", "sconosciuta");

  // ordina per scorta: dalla più bassa; le sconosciute in fondo
  const scorta = table.getByRole("columnheader", { name: /Scorta/ });
  await scorta.getByRole("button").click();
  await expect(scorta).toHaveAttribute("aria-sort", "ascending");
  await expect.poll(names).toEqual(["Basilico", "Cipolle", "Aglio", "Dragoncello"]);

  // aggiorna un conteggio: scritto a mano e con +
  const field = page.getByLabel("Scorta di Basilico");
  await field.fill("9");
  await field.press("Enter");
  const latest = async () =>
    ((await api.get(`${base}/stock-counts/latest/`)) as { ingredient: number; quantity: string }[]).find(
      (c) => c.ingredient === basilico.id,
    )!;
  await expect.poll(async () => Number((await latest()).quantity)).toBe(9);
  await page.getByRole("button", { name: "Aumenta Basilico" }).click();
  await expect(field).toHaveValue("10");
  await expect.poll(async () => Number((await latest()).quantity)).toBe(10);

  // la vista scelta si ricorda dopo il ricaricamento
  await page.reload();
  await expect(page.getByRole("table")).toBeVisible();
  await expect(page.getByLabel("Scorta di Basilico")).toHaveValue("10");
  await page.getByRole("radio", { name: "Lista" }).click();
  await expect(page.getByRole("table")).toHaveCount(0);
  await expect(page.getByLabel("Quantità contata di Aglio")).toBeVisible();
});

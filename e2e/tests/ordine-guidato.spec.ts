import { expect, test } from "@playwright/test";
import { Api, fakeWhatsApp, isoDate } from "./helpers";

/**
 * Percorso «Prepara gli ordini» in quattro passi: giorni, cosa comprare, da chi, controlla e invia. Due fornitori
 * fittizi con lo stesso ingrediente: si prende il meno caro con un tocco, si toglie una voce, si corregge una
 * quantità con «+» e si manda il messaggio WhatsApp già scritto.
 */
test("prepara gli ordini: dal periodo a WhatsApp, con il meno caro, una voce tolta e una quantità corretta", async ({
  page,
  context,
}) => {
  const opened = await fakeWhatsApp(context);
  const api = new Api(page);
  const { sid } = await api.registerAndCreateStructure("Hotel Ordine Guidato");
  const base = `/api/s/${sid}`;
  const date = isoDate(5);

  const latteria = await api.post(`${base}/suppliers/`, {
    name: "Latteria Prova",
    delivery_weekdays: [],
    order_lead_days: 0,
  });
  const caseificio = await api.post(`${base}/suppliers/`, {
    name: "Caseificio Prova",
    delivery_weekdays: [],
    order_lead_days: 0,
    whatsapp: "333 0000002",
  });
  const ingredient = (name: string) =>
    api.post(`${base}/ingredients/`, { name });
  const product = (
    supplier: { id: number },
    ing: { id: number },
    name: string,
    size: string,
    unit: string,
    price: string,
  ) =>
    api.post(`${base}/products/`, {
      supplier: supplier.id,
      ingredient: ing.id,
      name,
      pack_size: size,
      pack_unit: unit,
      price,
    });

  const panna = await ingredient("Panna da cucina");
  const farina = await ingredient("Farina tipo 00");
  const burro = await ingredient("Burro");
  const pannaLat = await product(
    latteria,
    panna,
    "Panna Latteria",
    "1",
    "l",
    "3.00",
  );
  await product(caseificio, panna, "Panna Caseificio", "0.5", "l", "1.40");
  await product(latteria, farina, "Farina 5 kg", "5", "kg", "6.00");
  await product(caseificio, burro, "Burro 250 g", "250", "g", "2.50");
  await api.patch(`${base}/ingredients/${panna.id}/`, {
    preferred_product: pannaLat.id,
  });

  const recipe = await api.post(`${base}/recipes/`, {
    name: "Torta Prova",
    category: "dessert",
    reference_portions: "1",
    quantities_approximate: false,
    lines: [
      {
        ingredient: panna.id,
        quantity: "100",
        unit: "ml",
        basis: "netto",
        sort: 0,
      },
      {
        ingredient: farina.id,
        quantity: "200",
        unit: "g",
        basis: "netto",
        sort: 1,
      },
      {
        ingredient: burro.id,
        quantity: "50",
        unit: "g",
        basis: "netto",
        sort: 2,
      },
    ],
  });
  const service = await api.post(`${base}/services/`, {
    date,
    service_type: "cena",
    covers: 40,
    planning_mode: "stima",
    margin_percent: "0",
  });
  await api.post(`${base}/services/${service.id}/dishes/`, {
    course: "dessert",
    recipe: recipe.id,
    serving: "tutti",
  });

  // dalla pagina Ordini, azione principale
  await page.goto(`/s/${sid}/ordini`);
  await page.getByRole("link", { name: "Prepara gli ordini" }).first().click();
  await expect(
    page.getByRole("heading", { name: "Per quali giorni?" }),
  ).toBeVisible();

  // 1. giorni
  await page.getByRole("button", { name: /Altri giorni/ }).click();
  await page.getByLabel("Dal", { exact: true }).fill(date);
  await page.getByLabel("Al", { exact: true }).fill(date);
  await page.getByRole("button", { name: "Avanti" }).click();

  // 2. cosa comprare, senza fornitori: il burro c'è già
  await expect(page.getByRole("heading", { name: "Cosa comprare" })).toBeVisible();
  const lista = page.getByRole("region", { name: "Senza categoria" });
  await expect(lista.getByText("Panna da cucina")).toBeVisible();
  await expect(lista.getByText("Farina tipo 00")).toBeVisible();
  await expect(page.getByText("Latteria Prova")).toHaveCount(0);
  await page.getByRole("button", { name: "Non serve: Burro" }).click();
  await expect(page.getByRole("button", { name: "Rimetti: Burro" })).toBeVisible();
  await expect(page.getByText("2 da comprare, 1 tolta.")).toBeVisible();
  await page.getByRole("button", { name: "Avanti" }).click();

  // 3. da chi: la panna passa al Caseificio (meno caro, non preferito) con un tocco
  await expect(page.getByRole("heading", { name: "Da chi compro" })).toBeVisible();
  const pannaRow = page.getByRole("button", { name: /^Panna da cucina/ });
  await expect(pannaRow).toContainText("Latteria Prova");
  await page.getByRole("button", { name: "Prendi Panna da cucina da Caseificio Prova" }).click();
  await expect(pannaRow).toContainText("Caseificio Prova");
  const generated = page.waitForResponse(
    (r) => r.url().includes("/plan/generate-orders/") && r.request().method() === "POST",
  );
  await page.getByRole("button", { name: "Avanti" }).click();
  expect((await generated).ok()).toBeTruthy();

  // 4. bozze vere, un fornitore per volta
  await expect(page.getByRole("heading", { name: "Controlla e invia" })).toBeVisible();
  await expect(page.getByText("0 di 2 inviati")).toBeVisible();
  const orders: {
    id: number;
    supplier_name: string;
    status: string;
    lines: { description: string; packs: string }[];
  }[] = await api.get(`${base}/orders/`);
  const lines = (name: string) =>
    orders.find((o) => o.supplier_name === name)?.lines.map((l) => l.description) ?? [];
  expect(orders).toHaveLength(2);
  expect(orders.every((o) => o.status === "bozza")).toBeTruthy();
  expect(lines("Caseificio Prova")).toEqual(["Panna Caseificio"]);
  expect(lines("Latteria Prova")).toEqual(["Farina 5 kg"]);

  const blocco = page.getByRole("region", { name: "Caseificio Prova" });
  await expect(blocco.getByLabel("Confezioni di Panna Caseificio")).toHaveValue("8");
  // «+» e subito «Conferma e invia»: la quantità sullo schermo è quella che parte
  await blocco.getByRole("button", { name: "Aumenta Panna Caseificio" }).click();
  await page.getByRole("button", { name: "Conferma e invia" }).click();
  const sheet = page.getByRole("dialog", { name: "Caseificio Prova" });
  const popup = context.waitForEvent("page");
  await sheet.getByRole("link", { name: "Apri WhatsApp" }).click();
  await (await popup).close();
  expect(opened[0].pathname).toBe("/393330000002");
  expect(opened[0].searchParams.get("text")).toContain("Panna Caseificio: 9 × confezione");
  await sheet.getByRole("button", { name: "Sì, inviato" }).click();
  await expect(page.getByText("1 di 2 inviati")).toBeVisible();

  // si apre da solo il prossimo; chi non ha il numero lo dice
  const altro = page.getByRole("region", { name: "Latteria Prova" });
  await expect(altro.getByText("Farina 5 kg", { exact: true })).toBeVisible();
  await expect(altro).toBeInViewport();
  await expect(altro.getByText("Manca il numero WhatsApp")).toBeVisible();
  const after: typeof orders = await api.get(`${base}/orders/`);
  expect(Object.fromEntries(after.map((o) => [o.supplier_name, o.status]))).toEqual({
    "Caseificio Prova": "inviato",
    "Latteria Prova": "bozza",
  });
  // «indietro» del telefono chiude il foglio e resta sul passo 4
  await page.getByRole("button", { name: "Conferma e invia" }).click();
  await expect(page.getByRole("dialog", { name: "Latteria Prova" })).toBeVisible();
  await page.goBack();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Controlla e invia" })).toBeVisible();
  await expect(page).toHaveURL(/passo=4/);
  // senza «Ricorda queste scelte» il preferito non cambia
  const ing = await api.get(`${base}/ingredients/${panna.id}/`);
  expect(ing.preferred_product).toBe(pannaLat.id);
});

test("prepara gli ordini: «Ricorda queste scelte» cambia il preferito e la bozza si riprende", async ({
  page,
}) => {
  const api = new Api(page);
  const { sid } = await api.registerAndCreateStructure("Hotel Ricorda Scelte");
  const base = `/api/s/${sid}`;
  const date = isoDate(4);
  const a = await api.post(`${base}/suppliers/`, {
    name: "Fornitore Uno",
    delivery_weekdays: [],
    order_lead_days: 0,
  });
  const b = await api.post(`${base}/suppliers/`, {
    name: "Fornitore Due",
    delivery_weekdays: [],
    order_lead_days: 0,
  });
  const ing = await api.post(`${base}/ingredients/`, {
    name: "Olio extravergine",
  });
  const p1 = await api.post(`${base}/products/`, {
    supplier: a.id,
    ingredient: ing.id,
    name: "Olio Uno",
    pack_size: "1",
    pack_unit: "l",
    price: "8",
  });
  const p2 = await api.post(`${base}/products/`, {
    supplier: b.id,
    ingredient: ing.id,
    name: "Olio Due",
    pack_size: "1",
    pack_unit: "l",
    price: "7",
  });
  await api.patch(`${base}/ingredients/${ing.id}/`, {
    preferred_product: p1.id,
  });
  const recipe = await api.post(`${base}/recipes/`, {
    name: "Insalata Prova",
    category: "contorno",
    reference_portions: "1",
    quantities_approximate: false,
    lines: [
      {
        ingredient: ing.id,
        quantity: "20",
        unit: "ml",
        basis: "netto",
        sort: 0,
      },
    ],
  });
  const service = await api.post(`${base}/services/`, {
    date,
    service_type: "pranzo",
    covers: 50,
    planning_mode: "stima",
    margin_percent: "0",
  });
  await api.post(`${base}/services/${service.id}/dishes/`, {
    course: "contorno",
    recipe: recipe.id,
    serving: "tutti",
  });

  await page.goto(`/s/${sid}/ordini/prepara`);
  await page.getByRole("button", { name: /Altri giorni/ }).click();
  await page.getByLabel("Dal", { exact: true }).fill(date);
  await page.getByLabel("Al", { exact: true }).fill(date);
  await page.getByRole("button", { name: "Avanti" }).click();
  await expect(page.getByRole("heading", { name: "Cosa comprare" })).toBeVisible();
  await page.getByRole("button", { name: "Avanti" }).click();
  await page.getByRole("button", { name: "Prendi Olio extravergine da Fornitore Due" }).click();

  // si esce a metà e si riprende dal punto lasciato, con la scelta fatta
  await page.goto(`/s/${sid}/ordini`);
  await page.getByRole("link", { name: "Prepara gli ordini" }).first().click();
  await expect(page.getByRole("heading", { name: "Hai ordini a metà" })).toBeVisible();
  await page.getByRole("button", { name: /Riprendi/ }).click();
  await expect(page.getByRole("heading", { name: "Da chi compro" })).toBeVisible();
  await expect(page.getByRole("button", { name: /^Olio extravergine/ })).toContainText("Fornitore Due");
  await page.getByRole("checkbox", { name: /Ricorda queste scelte/ }).check();
  await page.getByRole("button", { name: "Avanti" }).click();
  await expect(page.getByRole("region", { name: "Fornitore Due" })).toBeVisible();
  await expect
    .poll(async () => (await api.get(`${base}/ingredients/${ing.id}/`)).preferred_product)
    .toBe(p2.id);

  // «Togli» mette a zero e «Rimetti» ridà la quantità
  const qty = page.getByLabel("Confezioni di Olio Due");
  await expect(qty).toHaveValue("1");
  await page.getByRole("button", { name: "Togli: Olio Due" }).click();
  await expect(qty).toHaveValue("0");
  await page.getByRole("button", { name: "Rimetti: Olio Due" }).click();
  await expect(qty).toHaveValue("1");

  // uscendo le bozze restano in Ordini
  await page.getByRole("button", { name: "Ordini", exact: true }).or(page.getByRole("link", { name: "Ordini", exact: true })).first().click();
  await expect(page.locator(".ord-row", { hasText: "Fornitore Due" })).toBeVisible();
});

import { expect, test } from "@playwright/test";
import { Api, isoDate } from "./helpers";

/**
 * Wizard «Prepara gli ordini»: due fornitori fittizi con lo stesso ingrediente. Si sceglie il fornitore non
 * preferito per una voce, se ne esclude un'altra, e le bozze nascono presso i fornitori giusti.
 */
test("prepara gli ordini: fornitore non preferito per una voce, un'altra esclusa, bozze ai fornitori giusti", async ({
  page,
}) => {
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

  // 1. periodo
  await page.getByLabel("Dal", { exact: true }).fill(date);
  await page.getByLabel("Al", { exact: true }).fill(date);
  await expect(page.getByText("1 servizio nel periodo")).toBeVisible();
  await page.getByRole("button", { name: "Avanti" }).click();

  // 2. lista senza fornitori: si esclude il burro
  await expect(
    page.getByRole("heading", { name: "Cosa comprare" }),
  ).toBeVisible();
  const lista = page.getByRole("region", { name: "Senza categoria" });
  await expect(lista.getByText("Panna da cucina")).toBeVisible();
  await expect(lista.getByText("Farina tipo 00")).toBeVisible();
  await expect(lista.getByText("Burro", { exact: true })).toBeVisible();
  await expect(page.getByText("Latteria Prova")).toHaveCount(0); // niente fornitori nella lista
  await page
    .getByRole("button", { name: "Ce l'ho già / non serve: Burro" })
    .click();
  await expect(
    page.getByRole("button", { name: "Ripristina: Burro" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Avanti" }).click();

  // 3. da chi: la panna passa dal Caseificio (non preferito)
  await expect(
    page.getByRole("heading", { name: "Da chi compro" }),
  ).toBeVisible();
  await page.getByRole("button", { name: /^Panna da cucina/ }).click();
  await page.getByRole("radio", { name: /Caseificio Prova/ }).click();
  await expect(
    page.getByRole("button", { name: /^Panna da cucina/ }),
  ).toContainText("Caseificio Prova");
  await page.getByRole("button", { name: "Avanti" }).click();

  // 4. riepilogo: Caseificio per la panna, Latteria per la farina, niente burro
  await expect(
    page.getByRole("heading", { name: "Riepilogo per fornitore" }),
  ).toBeVisible();
  const caseificioBlock = page.getByRole("region", {
    name: /^Caseificio Prova, consegna/,
  });
  await expect(caseificioBlock).toContainText("Panna Caseificio");
  await expect(caseificioBlock).toContainText("8 × confezione");
  await expect(
    page.getByRole("region", { name: /^Latteria Prova, consegna/ }),
  ).toContainText("Farina 5 kg");
  await expect(page.getByText("Burro 250 g")).toHaveCount(0);
  const generated = page.waitForResponse(
    (r) =>
      r.url().includes("/plan/generate-orders/") &&
      r.request().method() === "POST",
  );
  await page.getByRole("button", { name: "Crea le bozze" }).click();
  expect((await generated).ok()).toBeTruthy();

  // 5. fatto
  await expect(
    page.getByRole("heading", { name: "Bozze pronte" }),
  ).toBeVisible();
  await expect(
    page.getByText(/Nulla è stato inviato ai fornitori/),
  ).toBeVisible();
  await expect(
    page.getByRole("link", { name: /Caseificio Prova/ }),
  ).toBeVisible();
  await expect(
    page.getByRole("link", { name: /Latteria Prova/ }),
  ).toBeVisible();

  // bozze presso i fornitori giusti
  const orders: {
    supplier_name: string;
    status: string;
    lines: { description: string; packs: string }[];
  }[] = await api.get(`${base}/orders/`);
  const lines = (name: string) =>
    orders
      .find((o) => o.supplier_name === name)
      ?.lines.map((l) => l.description) ?? [];
  expect(orders).toHaveLength(2);
  expect(orders.every((o) => o.status === "bozza")).toBeTruthy();
  expect(lines("Caseificio Prova")).toEqual(["Panna Caseificio"]);
  expect(lines("Latteria Prova")).toEqual(["Farina 5 kg"]);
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
  await page.getByLabel("Dal", { exact: true }).fill(date);
  await page.getByLabel("Al", { exact: true }).fill(date);
  await page.getByRole("button", { name: "Avanti" }).click();
  await expect(
    page.getByRole("heading", { name: "Cosa comprare" }),
  ).toBeVisible();

  // si esce a metà e si riprende dalla bozza salvata
  await page.goto(`/s/${sid}/ordini`);
  await page.getByRole("link", { name: "Prepara gli ordini" }).first().click();
  await expect(page.getByText(/Hai una preparazione iniziata/)).toBeVisible();
  await page.getByRole("button", { name: "Riprendi" }).click();
  await expect(
    page.getByRole("heading", { name: "Cosa comprare" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Avanti" }).click();

  await page.getByRole("button", { name: /^Olio extravergine/ }).click();
  await page.getByRole("radio", { name: /Fornitore Due/ }).click();
  await page.getByRole("checkbox", { name: /Ricorda queste scelte/ }).check();
  await page.getByRole("button", { name: "Avanti" }).click();
  const generated = page.waitForResponse(
    (r) =>
      r.url().includes("/plan/generate-orders/") &&
      r.request().method() === "POST",
  );
  await page.getByRole("button", { name: "Crea le bozze" }).click();
  expect((await generated).ok()).toBeTruthy();
  await expect(
    page.getByRole("heading", { name: "Bozze pronte" }),
  ).toBeVisible();

  await expect
    .poll(
      async () =>
        (await api.get(`${base}/ingredients/${ing.id}/`)).preferred_product,
    )
    .toBe(p2.id);
  // la bozza è stata consumata: aprendo di nuovo il wizard si riparte dal periodo
  await page.goto(`/s/${sid}/ordini/prepara`);
  await expect(
    page.getByRole("heading", { name: "Per quali giorni?" }),
  ).toBeVisible();
});

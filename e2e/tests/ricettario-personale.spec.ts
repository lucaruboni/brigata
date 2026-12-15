import { expect, test } from "@playwright/test";
import { Api } from "./helpers";

/** Ricettario personale dello chef: creazione, navigazione ridotta, «Porta in un albergo» con anteprima e conflitto. */
test("ricettario personale: crealo, aggiungi una ricetta con base, portala in un albergo con conflitto; i fornitori restano all'albergo", async ({
  page,
}) => {
  const api = new Api(page);
  const { sid: hotel } = await api.registerAndCreateStructure("Hotel Alba");

  // l'albergo ha già un fornitore con un prodotto, un ingrediente «Farina» e una crostata con lo stesso nome
  const supplier = await api.post(`/api/s/${hotel}/suppliers/`, { name: "Molino Rossi", delivery_weekdays: [], order_lead_days: 0 });
  const hotelFlour = await api.post(`/api/s/${hotel}/ingredients/`, { name: "Farina" });
  await api.post(`/api/s/${hotel}/products/`, {
    supplier: supplier.id,
    ingredient: hotelFlour.id,
    name: "Farina 1 kg",
    pack_size: "1",
    pack_unit: "kg",
    price: "1.20",
  });
  await api.post(`/api/s/${hotel}/recipes/`, {
    name: "Crostata alla confettura",
    category: "dessert",
    reference_portions: "6",
    quantities_approximate: true,
    lines: [{ ingredient: hotelFlour.id, quantity: "100", unit: "g", basis: "netto", sort: 0 }],
  });

  // ---- crea il ricettario personale dal selettore ----
  await page.goto(`/s/${hotel}/pianifica`);
  await page.getByLabel("Struttura").selectOption("mio");
  await expect(page).toHaveURL(/\/mio-ricettario/);
  await expect(page.getByText(/ti seguono da un albergo all'altro/)).toBeVisible();
  await page.getByRole("button", { name: "Crea il mio ricettario" }).click();
  await expect(page).toHaveURL(/\/s\/\d+\/ricette/);
  const personal = Number(/\/s\/(\d+)\//.exec(page.url())![1]);
  expect(personal).not.toBe(hotel);

  // navigazione ridotta: solo Ricette, Ingredienti, Menu ciclici
  const nav = page.getByRole("navigation", { name: "Navigazione principale" });
  for (const name of ["Ricette", "Ingredienti", "Menu ciclici"]) await expect(nav.getByRole("link", { name })).toBeVisible();
  for (const name of ["Pianifica", "Ordini", "Fornitori", "Magazzino"])
    await expect(nav.getByRole("link", { name, exact: true })).toHaveCount(0);

  // le API dell'albergo non esistono nel ricettario personale
  for (const path of ["suppliers", "products", "orders", "stock-counts", "services/?date_from=2027-01-01&date_to=2027-01-31"]) {
    const res = await page.request.get(`/api/s/${personal}/${path.includes("?") ? path : path + "/"}`);
    expect(res.status(), path).toBe(404);
  }
  await page.goto(`/s/${personal}/fornitori`);
  await expect(page).toHaveURL(new RegExp(`/s/${personal}/ricette`));

  // ---- una base e una ricetta che la usa (ingredienti del ricettario personale) ----
  const flour = await api.post(`/api/s/${personal}/ingredients/`, { name: "Farina" });
  const butter = await api.post(`/api/s/${personal}/ingredients/`, { name: "Burro" });
  await page.goto(`/s/${personal}/ricette/nuova`);
  await page.getByLabel("Nome del piatto").fill("Pasta frolla");
  await page.getByLabel("Categoria").selectOption({ label: "Dessert" });
  await page.getByLabel("Porzioni di riferimento").fill("1");
  await page.getByLabel("Preparazione di base").check();
  for (const [n, name, qty] of [[1, "Farina", "500"], [2, "Burro", "250"]] as const) {
    if (n > 1) await page.getByRole("button", { name: "+ Aggiungi ingrediente" }).click();
    await page.getByRole("combobox", { name: `Ingrediente riga ${n}` }).fill(name);
    await page.getByRole("option", { name, exact: true }).click();
    await page.getByLabel("Quantità").nth(n - 1).fill(qty);
    await page.getByRole("combobox", { name: "Unità", exact: true }).nth(n - 1).selectOption("g");
  }
  await page.getByRole("button", { name: "Crea ricetta" }).click();
  await expect(page.getByRole("heading", { name: "Pasta frolla", exact: true })).toBeVisible();

  const base = (await api.get(`/api/s/${personal}/recipes/`)).find((r: { name: string }) => r.name === "Pasta frolla");
  await api.post(`/api/s/${personal}/recipes/`, {
    name: "Crostata alla confettura",
    category: "dessert",
    reference_portions: "8",
    quantities_approximate: false,
    lines: [
      { sub_recipe: base.id, quantity: "400", unit: "g", basis: "netto", sort: 0 },
      { ingredient: flour.id, quantity: "20", unit: "g", basis: "netto", sort: 1 },
    ],
  });
  void butter;

  // Ingredienti: niente prodotti né fornitori nel ricettario personale
  await page.goto(`/s/${personal}/ingredienti`);
  await page.getByRole("button", { name: /Farina/ }).first().click();
  await expect(page.getByRole("heading", { name: "Farina", exact: true })).toBeVisible();
  await expect(page.getByText("Prodotti acquistabili")).toHaveCount(0);

  // ---- «Porta in un albergo»: selezione, albergo, anteprima con conflitto ----
  await page.goto(`/s/${personal}/ricette?vista=tutte`);
  await page.getByRole("button", { name: "Seleziona", exact: true }).click();
  await page.getByRole("button", { name: /Seleziona tutte \(2\)/ }).click();
  await expect(page.getByText("2 ricette selezionate")).toBeVisible();
  await page.getByRole("button", { name: "Porta in un albergo" }).click();
  const choose = page.getByRole("dialog");
  await expect(choose.getByLabel("In quale albergo?")).toHaveValue(String(hotel));
  await choose.getByRole("button", { name: "Continua" }).click();

  const preview = page.getByRole("dialog");
  await expect(preview.getByRole("list", { name: "Ricette da copiare" })).toBeVisible();
  const conflictSelect = preview.getByRole("combobox", { name: /Crostata alla confettura/ });
  await expect(conflictSelect).toHaveValue("copia");
  await expect(preview.getByText("Crostata alla confettura (copia)")).toBeVisible();
  await expect(preview.getByText(/1 ingrediente riconosciuto/)).toBeVisible(); // Farina, già dell'albergo
  await expect(preview.getByText(/1 da creare/)).toBeVisible(); // Burro
  // si può cambiare scelta e tornare alla copia: l'anteprima si ricalcola
  await conflictSelect.selectOption("nuova_versione");
  await expect(preview.getByText("Crostata alla confettura (copia)")).toHaveCount(0);
  await conflictSelect.selectOption("copia");
  await expect(preview.getByText("Crostata alla confettura (copia)")).toBeVisible();
  // nulla è stato scritto finché non si conferma
  expect((await api.get(`/api/s/${hotel}/recipes/`)).length).toBe(1);

  await preview.getByRole("button", { name: "Copia", exact: true }).click();
  await expect(preview.getByRole("status")).toContainText("Hotel Alba");
  await expect(preview.getByRole("link", { name: /Pasta frolla/ })).toBeVisible();

  // ---- verifica nell'albergo ----
  const hotelRecipes: { name: string; is_base: boolean }[] = await api.get(`/api/s/${hotel}/recipes/`);
  expect(hotelRecipes.map((r) => r.name).sort()).toEqual(
    ["Crostata alla confettura", "Crostata alla confettura (copia)", "Pasta frolla"].sort(),
  );
  expect(hotelRecipes.find((r) => r.name === "Pasta frolla")!.is_base).toBe(true);
  const hotelIngredients: { name: string }[] = await api.get(`/api/s/${hotel}/ingredients/`);
  expect(hotelIngredients.map((i) => i.name).sort()).toEqual(["Burro", "Farina"]);
  expect((await api.get(`/api/s/${hotel}/suppliers/`)).length).toBe(1);
  expect((await api.get(`/api/s/${hotel}/products/`)).length).toBe(1);
  expect((await api.get(`/api/s/${personal}/recipes/`)).length).toBe(2); // il ricettario personale è intatto

  // il link del riepilogo porta alla ricetta nell'albergo
  await preview.getByRole("link", { name: /Crostata alla confettura \(copia\)/ }).click();
  await expect(page).toHaveURL(new RegExp(`/s/${hotel}/ricette/\\d+`));
  await expect(page.getByRole("heading", { name: "Crostata alla confettura (copia)" })).toBeVisible();
  await expect(page.getByText("Pasta frolla").first()).toBeVisible();
});

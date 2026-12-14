import { expect, test } from "@playwright/test";
import { Api, isoDate, openPlanView } from "./helpers";

/**
 * Buffet (docs/calcolo-fabbisogni.md §1-bis): un piatto a buffet è sempre stimato, anche nel servizio a
 * «Scelta anticipata»; la modalità «Solo buffet» calcola tutti i piatti come buffet.
 */

async function seedBuffetWorld(api: Api, sid: number) {
  const base = `/api/s/${sid}`;
  const supplier = await api.post(`${base}/suppliers/`, {
    name: "Fornitore Buffet",
    delivery_weekdays: [],
    order_lead_days: 0,
  });
  const make = async (name: string, recipeName: string, grams: string, category: string) => {
    const ing = await api.post(`${base}/ingredients/`, { name });
    await api.post(`${base}/products/`, {
      supplier: supplier.id,
      ingredient: ing.id,
      name: `${name} 1 kg`,
      pack_size: "1",
      pack_unit: "kg",
      price: "2.00",
    });
    return api.post(`${base}/recipes/`, {
      name: recipeName,
      category,
      reference_portions: "1",
      lines: [{ ingredient: ing.id, quantity: grams, unit: "g", basis: "netto", sort: 0 }],
    });
  };
  const arrosto = await make("Lonza di maiale", "Arrosto di lonza", "100", "secondo");
  const pesce = await make("Filetto di branzino", "Branzino al forno", "100", "secondo");
  const patate = await make("Patate gialle", "Patate al forno", "200", "contorno");
  return { supplier, arrosto, pesce, patate };
}

async function openIngredient(page: import("@playwright/test").Page, ingredient: string) {
  await openPlanView(page, "Da ordinare");
  const panel = page.getByRole("region", { name: "Da ordinare" });
  const head = panel.getByRole("button", { name: /Fornitore Buffet/ });
  if ((await head.getAttribute("aria-expanded")) !== "true") await head.click();
  const row = panel.locator("li.need-item").filter({ has: page.getByText(ingredient, { exact: true }) });
  return { panel, row };
}

test("scelta anticipata con alternative e un piatto a buffet: il buffet è stimato e il «Perché» mostra la formula", async ({
  page,
}) => {
  const api = new Api(page);
  const { sid } = await api.registerAndCreateStructure("Hotel Buffet Anticipato");
  const w = await seedBuffetWorld(api, sid);
  const date = isoDate(4);
  const service = await api.post(`/api/s/${sid}/services/`, {
    date,
    service_type: "cena",
    covers: 80,
    planning_mode: "confermato",
    margin_percent: "5",
  });
  const dish = (body: object) => api.post(`/api/s/${sid}/services/${service.id}/dishes/`, body);
  await dish({ course: "secondo", recipe: w.arrosto.id, serving: "alternativa", confirmed_portions: 50 });
  await dish({ course: "secondo", recipe: w.pesce.id, serving: "alternativa", confirmed_portions: 30 });
  await dish({ course: "contorno", recipe: w.patate.id, serving: "buffet", share_percent: "50" });

  await page.goto(`/s/${sid}/pianifica?data=${date}&servizio=cena&periodo=giorno`);
  const menu = page.getByRole("region", { name: "Menu del giorno" });
  // la riga del buffet è etichettata e non chiede quantità confermate
  const row = menu.getByRole("button", { name: /Patate al forno/ });
  await expect(row).toContainText("Buffet · quota 50%");
  await row.click();
  await expect(menu.getByLabel("Quota ospiti")).toHaveValue("50");
  await expect(menu.getByText(/ripartita fra i piatti a buffet/)).toBeVisible();
  await expect(menu.getByLabel("Porzioni confermate")).toHaveCount(0);
  await expect(menu.getByText("Buffet: 80 partecipanti × 50% = 40 porzioni, + margine 5% = 42")).toBeVisible();
  // le alternative continuano a usare le quantità confermate
  await menu.getByRole("button", { name: /Arrosto di lonza/ }).click();
  await expect(menu.getByLabel("Porzioni confermate").first()).toHaveValue("50");

  // Da ordinare: 42 porzioni × 200 g = 8,4 kg -> 9 confezioni; alternative 53 × 100 g = 5,3 kg
  const { row: patate } = await openIngredient(page, "Patate gialle");
  await expect(patate).toContainText("Da acquistare 8,4 kg = 9 confezioni");
  await patate.locator("button.need-row-head").click();
  await expect(patate.getByText("Buffet: 80 partecipanti × 50% = 40 porzioni, + margine 5% = 42")).toBeVisible();
  const { row: lonza } = await openIngredient(page, "Lonza di maiale");
  await expect(lonza).toContainText("Da acquistare 5,3 kg = 6 confezioni");
});

test("solo buffet: tutti i piatti calcolati a buffet, in Pianifica resta solo la quota", async ({ page }) => {
  const api = new Api(page);
  const { sid } = await api.registerAndCreateStructure("Hotel Solo Buffet");
  const w = await seedBuffetWorld(api, sid);
  const date = isoDate(4);
  const service = await api.post(`/api/s/${sid}/services/`, {
    date,
    service_type: "cena",
    covers: 100,
    planning_mode: "stima",
    margin_percent: "10",
  });
  const dish = (body: object) => api.post(`/api/s/${sid}/services/${service.id}/dishes/`, body);
  // Valori «da prima» che con il solo buffet non devono contare: alternativa con quantità confermata.
  await dish({ course: "secondo", recipe: w.arrosto.id, serving: "alternativa", share_percent: "60", confirmed_portions: 90 });
  await dish({ course: "secondo", recipe: w.pesce.id, serving: "alternativa", share_percent: "40" });
  await dish({ course: "contorno", recipe: w.patate.id, serving: "tutti" });

  await page.goto(`/s/${sid}/pianifica?data=${date}&servizio=cena&periodo=giorno`);
  const menu = page.getByRole("region", { name: "Menu del giorno" });
  await menu.getByRole("button", { name: /Calcolo e note/ }).click();
  await menu.getByLabel("Modalità").selectOption({ label: "Solo buffet" });
  await expect(menu.getByText(/Tutti i piatti sono a buffet/)).toBeVisible();
  await menu.getByRole("button", { name: "Salva servizio" }).click();
  await expect(menu.getByRole("button", { name: /Patate al forno/ })).toContainText("Buffet");

  // dopo il salvataggio ogni piatto mostra solo la quota
  await menu.getByRole("button", { name: /Arrosto di lonza/ }).click();
  await expect(menu.getByLabel("Quota ospiti")).toHaveValue("60");
  await expect(menu.getByLabel("Servizio del piatto")).toHaveCount(0);
  await expect(menu.getByLabel("Porzioni confermate")).toHaveCount(0);
  await expect(menu.getByText("Buffet: 100 partecipanti × 60% = 60 porzioni, + margine 10% = 66")).toBeVisible();
  // il piatto senza quota usa la ripartizione predefinita (1 su 1 nella portata contorno = 100%) e lo segnala
  await expect(menu.getByText(/quota buffet non indicata/)).toBeVisible();

  // 66 × 100 g = 6,6 kg -> 7 confezioni; contorno: 100 × 100% = 100 + 10% = 110 × 200 g = 22 kg
  const { row: lonza } = await openIngredient(page, "Lonza di maiale");
  await expect(lonza).toContainText("Da acquistare 6,6 kg = 7 confezioni");
  const { row: patate } = await openIngredient(page, "Patate gialle");
  await expect(patate).toContainText("Da acquistare 22 kg = 22 confezioni");
});

test("opzioni buffet: minimo in esposizione, quota proposta dagli avanzi e scheda Produzione buffet", async ({
  page,
}) => {
  const api = new Api(page);
  const { sid } = await api.registerAndCreateStructure("Hotel Buffet Opzioni");
  const w = await seedBuffetWorld(api, sid);
  const base = `/api/s/${sid}`;

  // le opzioni si accendono dalle Impostazioni (sezione Buffet): qui si verifica la sezione, poi si usa l'API
  await page.goto(`/s/${sid}/impostazioni`);
  const group = page.getByRole("group", { name: "Buffet" });
  await expect(group.getByRole("checkbox")).toHaveCount(4);
  await group.getByRole("checkbox", { name: /Minimo in esposizione/ }).check();
  await group.getByRole("checkbox", { name: /Avanzi e quota proposta/ }).check();
  await group.getByRole("checkbox", { name: /Banchi e teglie/ }).check();
  await page.getByRole("button", { name: "Salva impostazioni" }).click();
  await expect(page.getByRole("button", { name: "Salva impostazioni" })).toBeDisabled();
  const settings = await api.get(`${base}/settings/`);
  expect([settings.buffet_min_display, settings.buffet_learn_leftovers, settings.buffet_trays]).toEqual([
    true,
    true,
    true,
  ]);
  expect(settings.buffet_grams_per_head).toBe(false);

  await api.patch(`${base}/recipes/${w.patate.id}/`, { portions_per_tray: 15, tray_label: "GN 1/1" });

  // tre servizi passati: 100 partecipanti, quota 50% → 50 porzioni; avanzi 10, 20, 30 → quota proposta 30%
  for (const [i, left] of [[3, "10"], [2, "20"], [1, "30"]] as const) {
    const past = await api.post(`${base}/services/`, {
      date: isoDate(-i),
      service_type: "cena",
      covers: 100,
      planning_mode: "stima",
    });
    const d = await api.post(`${base}/services/${past.id}/dishes/`, {
      course: "contorno",
      recipe: w.patate.id,
      serving: "buffet",
      share_percent: "50",
    });
    await api.patch(`${base}/services/${past.id}/dishes/${d.id}/`, { leftover_portions: left });
  }

  const date = isoDate(4);
  const service = await api.post(`${base}/services/`, {
    date,
    service_type: "cena",
    covers: 80,
    planning_mode: "stima",
    margin_percent: "5",
  });
  await api.post(`${base}/services/${service.id}/dishes/`, {
    course: "contorno",
    recipe: w.patate.id,
    serving: "buffet",
    share_percent: "10",
    min_portions: 30,
    station: "Banco caldo",
  });

  await page.goto(`/s/${sid}/pianifica?data=${date}&servizio=cena&periodo=giorno`);
  const menu = page.getByRole("region", { name: "Menu del giorno" });
  await menu.getByRole("button", { name: /Patate al forno/ }).click();
  // 80 × 10% = 8, +5% = 9: il minimo (30) prevale
  await expect(menu.getByLabel("Minimo in esposizione")).toHaveValue("30");
  await expect(menu.getByLabel("Banco")).toHaveValue("Banco caldo");
  await expect(menu.getByText(/minimo in esposizione 30 → 30/)).toBeVisible();
  // il servizio è in futuro: gli avanzi non si registrano
  await expect(menu.getByLabel("Porzioni avanzate")).toHaveCount(0);
  // la quota proposta è solo un suggerimento: «Usa» la mette nel campo, il salvataggio resta a chi la conferma
  await expect(menu.getByText(/Proposta:/)).toContainText("30%");
  await expect(menu.getByText(/Proposta:/)).toContainText("media di 3 servizi");
  await menu.getByRole("button", { name: "Usa" }).click();
  await expect(menu.getByLabel("Quota ospiti")).toHaveValue("30");
  expect((await api.get(`${base}/services/?date_from=${date}&date_to=${date}`))[0].dishes[0].share_percent).toBe("10.00");
  await menu.getByRole("button", { name: "Salva piatto" }).click();
  await expect(menu.getByRole("button", { name: "Salva piatto" })).toHaveCount(0);

  // 80 × 30% = 24, +5% = 26: ancora sotto il minimo → 30 porzioni × 200 g = 6 kg
  const { row } = await openIngredient(page, "Patate gialle");
  await expect(row).toContainText("Da acquistare 6 kg = 6 confezioni");

  // scheda Produzione buffet: banco, porzioni, teglie (30 / 15 = 2) e peso
  await page.goto(`/s/${sid}/pianifica?data=${date}&servizio=cena&periodo=giorno`);
  await page.getByRole("link", { name: "Produzione buffet" }).click();
  await expect(page).toHaveURL(/pianifica\/buffet\?data=/);
  const station = page.getByRole("group", { name: "Banco caldo" });
  const dishRow = station.getByRole("row", { name: /Patate al forno/ });
  await expect(dishRow).toContainText("30");
  await expect(dishRow).toContainText("2 GN 1/1");
  await expect(dishRow).toContainText("6 kg");
  const pdf = await page.request.get(`${base}/plan/buffet-sheet/pdf/?date=${date}`);
  expect(pdf.ok()).toBeTruthy();
  expect(pdf.headers()["content-type"]).toContain("application/pdf");

  // a servizio concluso gli avanzi si registrano dal piatto
  await page.goto(`/s/${sid}/pianifica?data=${isoDate(-1)}&servizio=cena&periodo=giorno`);
  const past = page.getByRole("region", { name: "Menu del giorno" });
  await past.getByRole("button", { name: /Patate al forno/ }).click();
  await expect(past.getByLabel("Porzioni avanzate")).toHaveValue("30");
  await past.getByLabel("Porzioni avanzate").fill("25");
  await past.getByRole("button", { name: "Salva piatto" }).click();
  await expect(past.getByRole("button", { name: "Salva piatto" })).toHaveCount(0);
  const saved = await api.get(`${base}/services/?date_from=${isoDate(-1)}&date_to=${isoDate(-1)}`);
  expect(saved[0].dishes[0].leftover_portions).toBe("25.00");
});

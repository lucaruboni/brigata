import { expect, test } from "@playwright/test";
import { Api, isoDate } from "./helpers";

/**
 * Percorso guidato «Pianifica il servizio» in due passi: «Coperti e piatti» e «Menu da stampare».
 * Dati tutti fittizi.
 */

async function seed(api: Api, sid: number, usualCovers = 40) {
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
  const dolce = await recipe("Dolce di prova", "dessert");
  const altroDolce = await recipe("Torta di prova", "dessert");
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
  const settings = await api.get(`${base}/settings/`);
  await api.patch(`${base}/settings/`, {
    menu_title: "Menu della sera",
    menu_footer: "Coperto incluso",
    usual_covers: { pranzo: 25, cena: usualCovers },
    row_version: settings.row_version,
  });
  return { base, dolce, altroDolce, cycle };
}

const dayServices = (api: Api, base: string, date: string) =>
  api.get(`${base}/services/?date_from=${date}&date_to=${date}`);

test("dal ciclo: dalla scheda ai coperti e ai piatti proposti, poi il menu da stampare e il PDF", async ({
  page,
}) => {
  const api = new Api(page);
  const { sid } = await api.registerAndCreateStructure("Hotel Wizard Ciclo");
  const { base } = await seed(api, sid);
  const date = isoDate(3);

  await page.goto(`/s/${sid}/pianifica?data=${date}&servizio=cena`);
  await expect(page.getByRole("button", { name: "Crea il servizio" })).toHaveCount(0);
  await page.getByRole("link", { name: "Pianifica il servizio" }).click();

  await expect(page.getByText("Passo 1 di 2")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Coperti e piatti" })).toBeVisible();
  // i coperti abituali sono già nella riga; i piatti del ciclo sono proposti, ma nulla esiste ancora
  const covers = page.getByRole("textbox", { name: "Coperti cena" });
  await expect(covers).toHaveValue("40");
  await expect(page.getByText("40 abituali · si salva quando prosegui")).toBeVisible();
  await expect(page.getByText("Zuppa di prova")).toBeVisible();
  await expect(page.getByText("Arrosto di prova")).toBeVisible();
  expect(await dayServices(api, base, date)).toHaveLength(0);

  await page.getByRole("button", { name: "Aumenta coperti cena" }).click();
  await page.getByRole("button", { name: "Aumenta coperti cena" }).click();
  await expect(covers).toHaveValue("42");
  await page.getByRole("button", { name: "Vedi il menu" }).click();

  await expect(page).toHaveURL(/passo=2/);
  await expect(page.getByText("Passo 2 di 2")).toBeVisible();
  const sheet = page.getByRole("article");
  await expect(sheet.getByRole("heading", { name: "Menu della sera" })).toBeVisible();
  await expect(sheet.getByText(/Zuppa di prova\s+V/)).toBeVisible();
  await expect(sheet.getByText(/Arrosto di prova\s+\*/)).toBeVisible();
  await expect(sheet.getByText("Coperto incluso")).toBeVisible();
  const services = await dayServices(api, base, date);
  expect(services).toHaveLength(1);
  expect(services[0].covers).toBe(42);
  expect(services[0].dishes).toHaveLength(2);

  // il PDF si scarica (in Chromium senza condivisione di file l'etichetta è «Scarica il PDF»)
  const downloadPromise = page.waitForEvent("download");
  await page.getByRole("button", { name: /^(Scarica|Condividi) il PDF$/ }).click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toMatch(/\.pdf$/);
  const path = await download.path();
  const fs = await import("node:fs");
  expect(fs.readFileSync(path).subarray(0, 4).toString()).toBe("%PDF");
  await expect(page.getByRole("button", { name: "Stampa", exact: true })).toBeEnabled();

  // «Indietro» del telefono = «Indietro»: si torna ai piatti con i coperti salvati
  await page.goBack();
  await expect(page.getByText("Passo 1 di 2")).toBeVisible();
  await expect(page.getByRole("textbox", { name: "Coperti cena" })).toHaveValue("42");

  // «Vedi cosa ordinare» porta a Pianifica, Da ordinare
  await page.getByRole("button", { name: "Vedi il menu" }).click();
  await page.getByRole("link", { name: "Vedi cosa ordinare" }).click();
  await expect(page).toHaveURL(/vista=ordinare/);
});

test("servizio esistente: coperti salvati da soli, togli e rimetti, aggiungi e cambia un piatto", async ({
  page,
}) => {
  const api = new Api(page);
  const { sid } = await api.registerAndCreateStructure("Hotel Wizard Piatti");
  const { base, dolce } = await seed(api, sid);
  const date = isoDate(5);
  // il ciclo di un giorno ha già riempito la cena: è il caso comune
  const cycles = await api.get(`${base}/cycles/`);
  await api.post(`${base}/cycles/${cycles[0].id}/apply/`, {
    date_from: date,
    date_to: date,
    overwrite: "skip",
  });
  const before = await dayServices(api, base, date);
  expect(before[0].dishes).toHaveLength(2);

  await page.goto(`/s/${sid}/pianifica?data=${date}&servizio=cena`);
  await page.getByRole("link", { name: "Pianifica il servizio" }).click();
  await expect(page.getByText("Passo 1 di 2")).toBeVisible();

  // coperti: salvataggio da solo, con lo stato vero sotto la riga
  const covers = page.getByRole("textbox", { name: "Coperti cena" });
  await covers.fill("85");
  await expect(page.getByText("Modifiche non salvate")).toBeVisible();
  await covers.press("Enter");
  await expect(page.getByText("Salvato", { exact: true })).toBeVisible();
  await expect.poll(async () => (await dayServices(api, base, date))[0].covers).toBe(85);

  // togli e rimetti: la riga resta al suo posto, barrata
  await page.getByRole("button", { name: "Togli Zuppa di prova" }).click();
  await expect(page.getByText("Tolto", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Rimetti" })).toBeFocused();
  await expect.poll(async () => (await dayServices(api, base, date))[0].dishes.length).toBe(1);
  await page.getByRole("button", { name: "Rimetti" }).click();
  await expect(page.getByText("Tolto", { exact: true })).toHaveCount(0);
  await expect.poll(async () => (await dayServices(api, base, date))[0].dishes.length).toBe(2);

  // aggiungi ai dessert: un tocco sulla ricetta aggiunge e chiude
  await page.getByRole("button", { name: "Aggiungi ai dessert" }).click();
  await page.getByRole("button", { name: /Dolce di prova/ }).click();
  await expect(page.getByRole("button", { name: /Cambia Dolce di prova/ })).toBeVisible();
  expect((await dayServices(api, base, date))[0].dishes).toHaveLength(3);

  // cambia: i piatti restano tre, quello nuovo prende il posto del vecchio
  await page.getByRole("button", { name: /Cambia Dolce di prova/ }).click();
  await page.getByRole("button", { name: /Torta di prova/ }).click();
  await expect(page.getByRole("button", { name: /Cambia Torta di prova/ })).toBeVisible();
  await expect(page.getByRole("button", { name: /Cambia Dolce di prova/ })).toHaveCount(0);
  const after = (await dayServices(api, base, date))[0];
  expect(after.dishes).toHaveLength(3);
  expect(after.dishes.some((d: { recipe: number }) => d.recipe === dolce.id)).toBe(false);
  expect(after.covers).toBe(85);
});

test("servizio creato senza piatti: il ciclo lo riempie e conserva i coperti", async ({ page }) => {
  const api = new Api(page);
  const { sid } = await api.registerAndCreateStructure("Hotel Wizard Vuoto");
  const { base } = await seed(api, sid);
  const date = isoDate(4);
  await api.post(`${base}/services/`, { date, service_type: "cena", covers: 61 });

  await page.goto(`/s/${sid}/pianifica/servizio?data=${date}&servizio=cena`);
  await expect(page.getByRole("textbox", { name: "Coperti cena" })).toHaveValue("61");
  await expect(page.getByText(/Dal ciclo «Ciclo di prova», giorno 1/)).toBeVisible();
  await page.getByRole("button", { name: "Vedi il menu" }).click();
  await expect(page.getByText("Passo 2 di 2")).toBeVisible();
  await expect(page.getByRole("article").getByText("Zuppa di prova")).toBeVisible();
  const services = await dayServices(api, base, date);
  expect(services).toHaveLength(1);
  expect(services[0].covers).toBe(61);
  expect(services[0].dishes).toHaveLength(2);
});

test("senza ciclo: sei portate vuote, un piatto aggiunto crea il servizio con i coperti abituali", async ({
  page,
}) => {
  const api = new Api(page);
  const { sid } = await api.registerAndCreateStructure("Hotel Wizard Zero");
  const { base } = await seed(api, sid);
  const date = isoDate(6);

  await page.goto(`/s/${sid}/pianifica/servizio?data=${date}&servizio=pranzo`);
  await expect(page.getByText("Passo 1 di 2")).toBeVisible();
  await expect(page.getByRole("textbox", { name: "Coperti pranzo" })).toHaveValue("25");
  // niente piatti: non si può andare avanti, e lo dice
  await expect(page.getByText("Nessun piatto in questo giorno.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Vedi il menu" })).toBeDisabled();

  await page.getByRole("button", { name: "Aggiungi ai dessert" }).click();
  await page.getByRole("button", { name: /Dolce di prova/ }).click();
  await expect(page.getByRole("button", { name: /Cambia Dolce di prova/ })).toBeVisible();
  const services = await dayServices(api, base, date);
  expect(services).toHaveLength(1);
  expect(services[0].service_type).toBe("pranzo");
  expect(services[0].covers).toBe(25);

  await page.getByRole("button", { name: "Vedi il menu" }).click();
  await expect(page.getByRole("article").getByText("Dolce di prova")).toBeVisible();
});

test("stampa: con 21 piatti e una nota di 4 righe un servizio sta su una pagina, due servizi su due", async ({
  page,
}) => {
  test.setTimeout(120_000);
  const api = new Api(page);
  const { sid } = await api.registerAndCreateStructure("Hotel Wizard Stampa");
  const base = `/api/s/${sid}`;
  const ing = await api.post(`${base}/ingredients/`, { name: "Ingrediente di prova" });
  const cycle = await api.post(`${base}/cycles/`, {
    name: "Ciclo di prova",
    kind: "giornaliero",
    length_days: 1,
    start_date: isoDate(0),
  });
  const course: [string, number][] = [
    ["antipasto", 3],
    ["primo", 4],
    ["secondo", 5],
    ["contorno", 4],
    ["dessert", 5],
  ];
  for (const [c, n] of course) {
    for (let i = 1; i <= n; i++) {
      const r = await api.post(`${base}/recipes/`, {
        name: `${c} numero ${i} con un nome lungo di prova`,
        category: c,
        reference_portions: "1",
        lines: [{ ingredient: ing.id, quantity: "100", unit: "g", basis: "netto", sort: 0 }],
      });
      for (const service_type of ["pranzo", "cena"])
        await api.post(`${base}/cycles/${cycle.id}/dishes/`, {
          day_index: 1,
          service_type,
          course: c,
          recipe: r.id,
          serving: "tutti",
        });
    }
  }
  const settings = await api.get(`${base}/settings/`);
  await api.patch(`${base}/settings/`, {
    menu_title: "Menu",
    menu_footer:
      "Gentile ospite, per allergie o intolleranze rivolgersi al personale di sala prima di ordinare.\nCoperto incluso\nV = vegetariano\nPrezzi in euro",
    row_version: settings.row_version,
  });
  const both = isoDate(3);
  const one = isoDate(4);
  for (const d of [both, one])
    await api.post(`${base}/cycles/${cycle.id}/apply/`, {
      date_from: d,
      date_to: d,
      overwrite: "skip",
    });
  // un solo servizio: tolgo il pranzo del secondo giorno
  const day = await dayServices(api, base, one);
  const lunch = day.find((s: { service_type: string }) => s.service_type === "pranzo");
  const cookie = (await page.context().cookies()).find((c) => c.name === "csrftoken");
  const del = await page.request.delete(`${base}/services/${lunch.id}/`, {
    headers: { "X-CSRFToken": cookie?.value ?? "" },
  });
  expect(del.ok()).toBeTruthy();

  const pages = async (date: string) => {
    await page.goto(`/s/${sid}/pianifica/servizio?data=${date}&servizio=cena&passo=2`);
    await expect(page.getByRole("article")).toBeVisible();
    const pdf = await page.pdf({ preferCSSPageSize: true });
    return (pdf.toString("latin1").match(/\/Type\s*\/Page(?![a-z])/g) ?? []).length;
  };
  expect(await pages(one)).toBe(1);
  expect(await pages(both)).toBe(2);
});

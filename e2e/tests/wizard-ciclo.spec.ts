import { expect, test } from "@playwright/test";
import { Api, isoDate } from "./helpers";

/**
 * Wizard «Nuovo ciclo guidato»: ciclo di 7 giorni con pranzo e cena, un piatto fisso e due giorni
 * compilati da tastiera; poi si applica a un periodo e si controlla in Pianifica.
 * Tutti i nomi sono fittizi.
 */
test("wizard ciclo: crea un ciclo di 7 giorni, lo applica e lo ritrova in Pianifica", async ({ page }) => {
  const api = new Api(page);
  const { sid } = await api.registerAndCreateStructure("Hotel Wizard Ciclo");
  const base = `/api/s/${sid}`;
  const recipe = (name: string, category: string) =>
    api.post(`${base}/recipes/`, { name, category, reference_portions: "1", quantities_approximate: true, lines: [] });
  await recipe("Pasta di prova", "primo");
  await recipe("Zuppa di prova", "primo");
  await recipe("Arrosto di prova", "secondo");
  await recipe("Pesce di prova", "secondo");
  await recipe("Insalata di prova", "contorno");

  await page.goto(`/s/${sid}/cicli`);
  await page.getByRole("button", { name: "Nuovo ciclo guidato" }).click();

  // ---- passo 1: nome, durata, data, servizi ----
  await expect(page.getByText("Passo 1 di 5").first()).toBeAttached();
  const steps = page.getByRole("navigation", { name: "Passi del wizard" });
  await expect(steps.locator('li[aria-current="step"]')).toHaveCount(1);
  await page.getByLabel("Nome del ciclo").fill("Ciclo E2E");
  await expect(page.getByRole("radio", { name: "7 giorni" })).toBeChecked();
  const start = isoDate(0);
  await page.getByLabel("Data di partenza (giorno 1 del ciclo)").fill(start);
  await expect(page.getByText(/Il giorno 1 è /)).toBeVisible();
  await expect(page.getByLabel("Pranzo")).toBeChecked();
  await expect(page.getByLabel("Cena")).toBeChecked();
  await page.getByRole("button", { name: "Avanti" }).click();

  // ---- passo 2: schema (1 primo e 1 secondo per servizio) ----
  await expect(steps.locator('li[aria-current="step"]')).toContainText("Schema delle portate");
  await page.getByLabel("Quanti antipasti a scelta").fill("0");
  await page.getByLabel("Quanti primi a scelta").fill("1");
  await page.getByLabel("Quanti secondi a scelta").fill("1");
  await page.getByLabel("Quanti contorni a scelta").fill("0");
  await expect(page.getByText("Ogni servizio avrà 2 caselle da compilare.")).toBeVisible();
  await page.getByRole("button", { name: "Avanti" }).click();

  // ---- passo 3: un piatto fisso a buffet in tutti i servizi, con partecipazione ----
  await page.getByLabel("Portata del piatto fisso").selectOption({ label: "Contorno" });
  await page.getByLabel("Tipo di servizio", { exact: true }).selectOption({ label: "Buffet" });
  await page.getByRole("combobox", { name: "Aggiungi un piatto fisso" }).fill("Insalata");
  await page.getByRole("option", { name: /Insalata di prova/ }).click();
  await expect(page.getByRole("list", { name: "Piatti fissi" })).toContainText("Insalata di prova");
  await page.getByLabel("Partecipazione «Contorni» (%)").fill("60");
  await page.getByRole("button", { name: "Avanti" }).click();

  // ---- passo 4: giorno 1 da tastiera, giorno 2 copiato dal precedente ----
  await expect(page.getByRole("heading", { name: "Giorno 1 di 7" })).toBeVisible();
  await page.getByRole("combobox", { name: /Primo 1 · Pranzo giorno 1/ }).fill("Pasta");
  await page.keyboard.press("Enter");
  // il fuoco passa da solo alla casella successiva: secondo del pranzo
  await page.keyboard.type("Arrosto");
  await page.keyboard.press("Enter");
  await page.keyboard.type("Zuppa");
  await page.keyboard.press("Enter");
  await page.keyboard.type("Pesce");
  await page.keyboard.press("Enter");
  await expect(page.getByText("completo")).toBeVisible();
  await expect(page.getByLabel("Giorno 1: 4 caselle su 4 compilate")).toBeVisible();

  await page.getByRole("button", { name: "Giorno 2 →" }).click();
  await expect(page.getByRole("heading", { name: "Giorno 2 di 7" })).toBeVisible();
  await page.getByRole("button", { name: "Copia dal giorno precedente" }).click();
  await expect(page.getByText("Pasta di prova")).toBeVisible();
  await page.getByRole("button", { name: "Cambia Primo 1 · Pranzo giorno 2" }).click();
  await page.getByRole("combobox", { name: /Primo 1 · Pranzo giorno 2/ }).fill("Zuppa");
  await page.keyboard.press("Enter");
  await expect(page.getByLabel("Giorno 2: 4 caselle su 4 compilate")).toBeVisible();
  await page.getByRole("button", { name: "Avanti" }).click();

  // ---- passo 5: riepilogo con avvisi per i giorni vuoti, poi creazione ----
  await expect(page.getByRole("heading", { name: /Ciclo E2E · 7 giorni · 22 piatti/ })).toBeVisible();
  await expect(page.getByText("20 caselle sono ancora vuote")).toBeVisible();
  await page.getByRole("button", { name: "Crea il ciclo" }).click();
  await expect(page).toHaveURL(new RegExp(`/s/${sid}/cicli/\\d+$`));
  await expect(page.getByRole("heading", { name: "Ciclo E2E" })).toBeVisible();

  const cycles = await api.get(`${base}/cycles/`);
  const cycle = cycles.find((c: { name: string }) => c.name === "Ciclo E2E");
  expect(cycle.length_days).toBe(7);
  expect(cycle.dishes).toHaveLength(22);
  expect(cycle.courses.filter((c: { course: string }) => c.course === "contorno")).toHaveLength(14);
  const buffet = cycle.dishes.filter((d: { serving: string }) => d.serving === "buffet");
  expect(buffet).toHaveLength(14);

  // la bozza è stata cancellata a salvataggio avvenuto
  await page.goto(`/s/${sid}/cicli/nuovo`);
  await expect(page.getByRole("group", { name: "Bozza trovata" })).toHaveCount(0);

  // ---- applica a un periodo ----
  await page.goto(`/s/${sid}/cicli/${cycle.id}`);
  await page.getByRole("button", { name: "Applica a un periodo" }).click();
  const dialog = page.getByRole("dialog", { name: "Applica il ciclo a un periodo" });
  await dialog.getByLabel("Dal giorno").fill(start);
  await dialog.getByLabel("Al giorno", { exact: true }).fill(isoDate(6));
  await dialog.getByLabel("Colazione").uncheck();
  await dialog.getByRole("button", { name: "Applica" }).click();
  await expect(dialog.getByText("Creati 14 servizi")).toBeVisible();
  await dialog.getByRole("button", { name: "Chiudi", exact: true }).last().click();

  // ---- Pianifica: il giorno 2 ha la zuppa a cena e il buffet ----
  await page.goto(`/s/${sid}/pianifica?data=${isoDate(1)}&servizio=cena&periodo=giorno`);
  await expect(page.getByText("Zuppa di prova").first()).toBeVisible();
  await expect(page.getByText("Insalata di prova").first()).toBeVisible();
});

test("wizard ciclo: la bozza si riprende dopo un ricaricamento", async ({ page }) => {
  const api = new Api(page);
  const { sid } = await api.registerAndCreateStructure("Hotel Bozza Ciclo");
  await page.goto(`/s/${sid}/cicli/nuovo`);
  await page.getByLabel("Nome del ciclo").fill("Ciclo in bozza");
  await page.reload();
  await expect(page.getByRole("group", { name: "Bozza trovata" })).toContainText("Ciclo in bozza");
  await page.getByRole("button", { name: "Riprendi la bozza" }).click();
  await expect(page.getByLabel("Nome del ciclo")).toHaveValue("Ciclo in bozza");
  await page.reload();
  await page.getByRole("button", { name: "Ricomincia" }).click();
  await expect(page.getByLabel("Nome del ciclo")).toHaveValue("");
});

test("compila velocemente: modifica un giorno di un ciclo esistente senza toccare gli altri", async ({ page }) => {
  const api = new Api(page);
  const { sid } = await api.registerAndCreateStructure("Hotel Compila Ciclo");
  const base = `/api/s/${sid}`;
  const mk = (name: string, category: string) =>
    api.post(`${base}/recipes/`, { name, category, reference_portions: "1", lines: [] });
  const vecchio = await mk("Piatto vecchio", "primo");
  await mk("Piatto nuovo", "primo");
  const cycle = await api.post(`${base}/cycles/`, { name: "Ciclo esistente", kind: "settimanale", start_date: isoDate(0) });
  await api.post(`${base}/cycles/${cycle.id}/dishes/bulk/`, {
    dishes: [1, 2].map((d) => ({ day_index: d, service_type: "cena", course: "primo", recipe: vecchio.id })),
  });
  await page.goto(`/s/${sid}/cicli/${cycle.id}`);
  await page.getByRole("button", { name: "Compila velocemente" }).click();
  await expect(page.getByRole("heading", { name: "Giorno 1 di 7" })).toBeVisible();
  await page.getByRole("button", { name: /Cambia Primo 1 · Cena giorno 1/ }).click();
  await page.getByRole("combobox", { name: /Primo 1 · Cena giorno 1/ }).fill("nuovo");
  await page.keyboard.press("Enter");
  await page.getByRole("button", { name: "Salva 1 servizio modificato" }).click();
  await expect(page).toHaveURL(new RegExp(`/cicli/${cycle.id}$`));
  await expect
    .poll(async () => {
      const c = (await api.get(`${base}/cycles/${cycle.id}/`)) as { dishes: { day_index: number; recipe_name: string }[] };
      return c.dishes.map((d) => `${d.day_index}:${d.recipe_name}`).sort();
    })
    .toEqual(["1:Piatto nuovo", "2:Piatto vecchio"]);
});

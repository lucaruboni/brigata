import { expect, test, type Page } from "@playwright/test";
import { Api, isoDate } from "./helpers";

/**
 * Percorso «Nuovo ciclo guidato» in 4 passi (Nome e durata, Portate, Giorni, Controllo) e «Compila velocemente»,
 * che usa la stessa pagina dei giorni. Tutti i nomi sono fittizi.
 */

type CycleOut = {
  id: number;
  name: string;
  active: boolean;
  length_days: number;
  dishes: { day_index: number; service_type: string; course: string; recipe_name: string; serving: string }[];
  courses: { course: string }[];
};

/** Sul telefono la tastiera nasconde la barra in basso: prima di toccare «Avanti» si lascia il campo. */
const leaveField = (page: Page) => page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur?.());

async function seedRecipes(api: Api, base: string) {
  const recipe = (name: string, category: string) =>
    api.post(`${base}/recipes/`, { name, category, reference_portions: "1", quantities_approximate: true, lines: [] });
  await recipe("Pasta di prova", "primo");
  await recipe("Zuppa di prova", "primo");
  await recipe("Arrosto di prova", "secondo");
  await recipe("Pesce di prova", "secondo");
  await recipe("Insalata di prova", "contorno");
}

const cyclesOf = async (api: Api, base: string) => (await api.get(`${base}/cycles/`)) as CycleOut[];

test("wizard ciclo: 4 passi, piatto nuovo creato alla fine, ciclo attivo solo con «Fine», poi applicato e visto in Pianifica", async ({
  page,
}) => {
  const api = new Api(page);
  const { sid } = await api.registerAndCreateStructure("Hotel Wizard Ciclo");
  const base = `/api/s/${sid}`;
  await seedRecipes(api, base);

  await page.goto(`/s/${sid}/cicli`);
  await page.getByRole("button", { name: "Nuovo ciclo guidato" }).click();

  // ---- passo 1: «Avanti» non è mai spento: dice cosa manca e porta il cursore lì ----
  await expect(page.getByText("Passo 1 di 4").first()).toBeAttached();
  await page.getByRole("button", { name: "Avanti" }).click();
  await expect(page.getByText("Scrivi il nome del ciclo.")).toBeVisible();
  await expect(page.getByLabel("Nome del ciclo")).toBeFocused();
  await page.getByLabel("Nome del ciclo").fill("Ciclo E2E");
  await expect(page.getByRole("radio", { name: "7" })).toBeChecked();
  const start = isoDate(0);
  await page.getByLabel("Il giorno 1 è").fill(start);
  await expect(page.getByRole("switch", { name: "Pranzo" })).toBeChecked();
  await expect(page.getByRole("switch", { name: "Cena" })).toBeChecked();
  await page.getByRole("button", { name: "Avanti" }).click();

  // ---- passo 2: portate (1 primo e 1 secondo per servizio) e un piatto uguale tutti i giorni ----
  await expect(page).toHaveURL(/passo=2/);
  await expect(page.getByRole("heading", { name: "Portate" })).toBeVisible();
  const lower = async (what: string, times: number) => {
    for (let i = 0; i < times; i++) await page.getByRole("button", { name: `Diminuisci ${what}` }).click();
  };
  await lower("Antipasti", 2);
  await lower("Primi", 2);
  await lower("Secondi", 2);
  await lower("Contorni", 1);
  await expect(page.getByText("Ogni servizio: 2 piatti da scrivere.")).toBeVisible();
  await expect(page.getByText("Nessuno. Per esempio le insalate del buffet.")).toBeVisible();
  await page.getByRole("button", { name: "+ Aggiungi" }).click();
  const sheet = page.getByRole("dialog", { name: "Piatto uguale tutti i giorni" });
  await sheet.getByLabel("Piatto", { exact: true }).fill("insalata");
  await sheet.getByRole("button", { name: /Insalata di prova/ }).click();
  await sheet.getByLabel("Tipo di servizio").selectOption({ label: "Buffet" });
  await sheet.getByLabel(/Quanti ospiti lo prendono/).fill("60");
  await sheet.getByRole("button", { name: "Aggiungi a tutti i giorni" }).click();
  await expect(page.getByRole("list", { name: "Piatti uguali tutti i giorni" })).toContainText("Insalata di prova");

  // ---- il ciclo nasce qui, non attivo, e il percorso passa ai giorni ----
  await page.getByRole("button", { name: "Crea il ciclo e compila" }).click();
  await expect(page).toHaveURL(/passo=3/);
  await expect(page).toHaveURL(/giorno=1/);
  await expect(page.getByText("Passo 3 di 4").first()).toBeAttached();
  const cycle = (await cyclesOf(api, base)).find((c) => c.name === "Ciclo E2E") as CycleOut;
  expect(cycle.active).toBe(false);
  expect(cycle.dishes.filter((d) => d.serving === "buffet")).toHaveLength(14);
  expect(cycle.courses.filter((c) => c.course === "contorno")).toHaveLength(14);

  // ---- giorno 1 da tastiera: Invio passa alla casella dopo; un nome sconosciuto resta «nuovo» ----
  await expect(page.getByText(/Giorno 1 ·/).first()).toBeVisible();
  await page.getByRole("combobox", { name: /Primo 1 · Pranzo giorno 1/ }).fill("Pasta");
  await page.keyboard.press("Enter");
  await page.keyboard.type("Arrosto");
  await page.keyboard.press("Enter");
  await page.keyboard.type("Gnocchi di zucca");
  await page.keyboard.press("Enter");
  await page.keyboard.type("Pesce");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("button", { name: /Cambia .*Cena giorno 1: Gnocchi di zucca/ })).toContainText("nuovo");
  await expect(page.getByText("completo")).toBeVisible();

  // ---- giorno 2: copia dal giorno 1, solo nelle caselle vuote ----
  await leaveField(page);
  await page.getByRole("button", { name: /Avanti: giorno 2/ }).click();
  await expect(page).toHaveURL(/giorno=2/);
  await page.getByRole("button", { name: "Copia da…" }).click();
  await page.getByRole("button", { name: /Giorno 1 ·.*4 piatti/ }).click();
  await expect(page.getByText("Copiati 4 piatti dal giorno 1")).toBeVisible();
  await expect(page.getByRole("button", { name: "Annulla" })).toBeVisible();
  // il giorno 1 è già sul server (si salva a ogni cambio di giorno), tranne il nome nuovo
  await expect
    .poll(async () => {
      const c = (await cyclesOf(api, base)).find((x) => x.id === cycle.id) as CycleOut;
      return c.dishes
        .filter((d) => d.serving !== "buffet")
        .map((d) => `${d.day_index}:${d.service_type}:${d.recipe_name}`)
        .sort();
    })
    .toEqual(["1:cena:Pesce di prova", "1:pranzo:Arrosto di prova", "1:pranzo:Pasta di prova"]);

  // ---- gli altri giorni vuoti non bloccano: si arriva al controllo ----
  for (let d = 3; d <= 7; d++) {
    await leaveField(page);
    await page.getByRole("button", { name: new RegExp(`Avanti: giorno ${d}`) }).click();
    await expect(page).toHaveURL(new RegExp(`giorno=${d}`));
  }
  await leaveField(page);
  await page.getByRole("button", { name: "Avanti: controllo" }).click();
  await expect(page).toHaveURL(/passo=4/);
  await expect(page.getByRole("heading", { name: "Controllo" })).toBeVisible();
  await expect(page.getByText(/8 piatti scritti, 20 ancora vuoti/)).toBeVisible();
  await expect(page.getByRole("heading", { name: "Piatti nuovi (1)" })).toBeVisible();
  await expect(page.getByText("Giorno 1 cena, giorno 2 cena")).toBeVisible();

  // ---- «Crea 1 ricetta e finisci»: la ricetta nasce una volta, il ciclo diventa attivo ----
  await page.getByRole("button", { name: "Crea 1 ricetta e finisci" }).click();
  await expect(page).toHaveURL(new RegExp(`/s/${sid}/cicli/${cycle.id}$`));
  await expect(page.getByRole("heading", { name: "Ciclo E2E" })).toBeVisible();
  const done = (await cyclesOf(api, base)).find((c) => c.id === cycle.id) as CycleOut;
  expect(done.active).toBe(true);
  expect(done.dishes.filter((d) => d.serving !== "buffet")).toHaveLength(8);
  expect(done.dishes.filter((d) => d.recipe_name === "Gnocchi di zucca")).toHaveLength(2);
  const recipes = (await api.get(`${base}/recipes/`)) as { name: string }[];
  expect(recipes.filter((r) => r.name === "Gnocchi di zucca")).toHaveLength(1);

  // la bozza è stata cancellata a ciclo finito
  await page.goto(`/s/${sid}/cicli/nuovo`);
  await expect(page.getByText(/Bozza salvata/)).toHaveCount(0);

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

  // ---- Pianifica: il giorno 2 ha il pesce a cena e il buffet ----
  await page.goto(`/s/${sid}/pianifica?data=${isoDate(1)}&servizio=cena&periodo=giorno`);
  await expect(page.getByText("Pesce di prova").first()).toBeVisible();
  await expect(page.getByText("Insalata di prova").first()).toBeVisible();
});

test("wizard ciclo: la bozza si riapre da sola dopo una ricarica e «Ricomincia» chiede conferma", async ({ page }) => {
  const api = new Api(page);
  const { sid } = await api.registerAndCreateStructure("Hotel Bozza Ciclo");
  await page.goto(`/s/${sid}/cicli/nuovo`);
  await page.getByLabel("Nome del ciclo").fill("Ciclo in bozza");
  await page.reload();
  await expect(page.getByLabel("Nome del ciclo")).toHaveValue("Ciclo in bozza");
  await expect(page.getByText(/Bozza salvata/)).toBeVisible();
  await page.getByRole("button", { name: "Ricomincia" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("Cancellare la bozza di «Ciclo in bozza»");
  await dialog.getByRole("button", { name: "Tieni la bozza" }).click();
  await expect(page.getByLabel("Nome del ciclo")).toHaveValue("Ciclo in bozza");
  await page.getByRole("button", { name: "Ricomincia" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Cancella la bozza" }).click();
  await expect(page.getByLabel("Nome del ciclo")).toHaveValue("");
});

test("wizard ciclo: un ciclo lasciato a metà si riconosce nell'elenco e si riprende dai giorni, senza perdere ciò che era scritto", async ({
  page,
}) => {
  const api = new Api(page);
  const { sid } = await api.registerAndCreateStructure("Hotel Ciclo A Meta");
  const base = `/api/s/${sid}`;
  await seedRecipes(api, base);

  await page.goto(`/s/${sid}/cicli/nuovo`);
  await page.getByLabel("Nome del ciclo").fill("Ciclo a metà");
  await page.keyboard.press("Enter"); // sul telefono la tastiera nasconde «Avanti»: Invio prosegue
  await expect(page).toHaveURL(/passo=2/);
  await page.getByRole("button", { name: "Crea il ciclo e compila" }).click();
  await expect(page).toHaveURL(/passo=3/);
  await page.getByRole("combobox", { name: /Primo 1 · Pranzo giorno 1/ }).fill("Pasta");
  await page.keyboard.press("Enter");
  await leaveField(page);

  // si esce dal percorso: il ciclo è nell'elenco come «da finire» e non è tra quelli attivi
  await page.goto(`/s/${sid}/cicli`);
  const item = page.getByRole("listitem").filter({ hasText: "Ciclo a metà" });
  await expect(item.getByText("da finire")).toBeVisible();
  await item.getByRole("link", { name: "Continua a compilare" }).click();
  await expect(page).toHaveURL(/passo=3/);
  await expect(page.getByRole("button", { name: /Cambia .*Pasta di prova/ })).toBeVisible();

  // una ricarica lascia il giorno dove era
  await page.getByRole("button", { name: /Avanti: giorno 2/ }).click();
  await expect(page).toHaveURL(/giorno=2/);
  await page.reload();
  await expect(page).toHaveURL(/giorno=2/);
  await expect(page.getByText(/Giorno 2 ·/).first()).toBeVisible();

  // «Fine» (dal controllo) attiva il ciclo
  const cycles = await cyclesOf(api, base);
  expect(cycles).toHaveLength(1);
  expect(cycles[0].active).toBe(false);
  await page.goto(`/s/${sid}/cicli/nuovo?ciclo=${cycles[0].id}&passo=4`);
  await page.getByRole("button", { name: "Fine" }).click();
  await expect(page).toHaveURL(new RegExp(`/cicli/${cycles[0].id}$`));
  await expect.poll(async () => (await cyclesOf(api, base))[0].active).toBe(true);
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
  await expect(page).toHaveURL(/giorno=1/);
  await expect(page.getByText(/Giorno 1 ·/).first()).toBeVisible();
  await page.getByRole("button", { name: /Cambia Primo 1 · Cena giorno 1/ }).click();
  await page.getByRole("combobox", { name: /Primo 1 · Cena giorno 1/ }).fill("nuovo");
  await page.keyboard.press("Enter");
  await leaveField(page);
  // c'è qualcosa da salvare: il pulsante lo dice
  await expect(page.getByRole("button", { name: "Salva e vai al giorno 2" })).toBeVisible();
  // «Tutti i giorni» (il centro della barra del giorno) permette di salvare e finire
  await page.locator(".wzc-daybtn").click();
  await page.getByRole("button", { name: "Salva e finisci" }).click();
  await expect(page).toHaveURL(new RegExp(`/cicli/${cycle.id}$`));
  await expect
    .poll(async () => {
      const c = (await api.get(`${base}/cycles/${cycle.id}/`)) as CycleOut;
      return c.dishes.map((d) => `${d.day_index}:${d.recipe_name}`).sort();
    })
    .toEqual(["1:Piatto nuovo", "2:Piatto vecchio"]);
});

test("compila velocemente: un giorno scritto altrove nel frattempo non si sovrascrive (due dispositivi)", async ({ page }) => {
  const api = new Api(page);
  const { sid } = await api.registerAndCreateStructure("Hotel Due Dispositivi");
  const base = `/api/s/${sid}`;
  const mk = (name: string, category: string) =>
    api.post(`${base}/recipes/`, { name, category, reference_portions: "1", lines: [] });
  await mk("Pasta di prova", "primo");
  const altrui = await mk("Zuppa di altri", "primo");
  const cycle = await api.post(`${base}/cycles/`, { name: "Ciclo condiviso", kind: "settimanale", start_date: isoDate(0) });
  await page.goto(`/s/${sid}/cicli/${cycle.id}/compila`);
  await page.getByRole("combobox", { name: /Primo 1 · Pranzo giorno 1/ }).fill("Pasta");
  await page.keyboard.press("Enter");
  await leaveField(page);
  // l'altro dispositivo scrive lo stesso pranzo; qui la pagina non ha ancora riletto nulla
  await api.post(`${base}/cycles/${cycle.id}/dishes/bulk/`, {
    dishes: [{ day_index: 1, service_type: "pranzo", course: "primo", recipe: altrui.id }],
    replace: [{ day_index: 1, service_type: "pranzo" }],
  });
  await page.getByRole("button", { name: "Salva e vai al giorno 2" }).click();
  await expect(page.getByText("Il giorno 1 è stato cambiato anche da un altro dispositivo.")).toBeVisible();
  const serverDishes = async () =>
    ((await api.get(`${base}/cycles/${cycle.id}/`)) as CycleOut).dishes.map((d) => `${d.day_index}:${d.recipe_name}`);
  expect(await serverDishes()).toEqual(["1:Zuppa di altri"]);
  // «Usa l'altra»: si vede il giorno com'è sul server
  await page.getByRole("button", { name: "Vai al giorno 1" }).click();
  await page.getByRole("button", { name: "Usa l'altra" }).click();
  await expect(page.getByRole("button", { name: /Cambia .*Zuppa di altri/ })).toBeVisible();
  expect(await serverDishes()).toEqual(["1:Zuppa di altri"]);
});

import { expect, test } from "@playwright/test";
import { Api, openPlanView, openSupplier, seedFilettoWorld } from "./helpers";

/**
 * Caso L: persistenza ed errori di rete.
 *  - ricaricando la pagina si ritrovano i dati salvati (dal server);
 *  - con la rete interrotta un salvataggio NON mostra "Salvato" ma un errore, e i dati restano nel campo;
 *  - lo stato della connessione è visibile.
 */
async function setup(page: import("@playwright/test").Page) {
  const api = new Api(page);
  const { sid } = await api.registerAndCreateStructure("Hotel Rete");
  const world = await seedFilettoWorld(api, sid, { days: 10, covers: 40 });
  await page.goto(`/s/${sid}/pianifica?data=${world.date}&servizio=cena`);
  const covers = page.getByLabel("Coperti", { exact: true });
  await expect(covers).toHaveValue("40");
  return { api, sid, world, covers };
}

const saveBtn = (page: import("@playwright/test").Page) => page.getByRole("button", { name: "Salva servizio" });
const saveStatus = (page: import("@playwright/test").Page) => page.locator(".save-status");

test("L: i dati salvati sopravvivono al ricaricamento della pagina", async ({ page }) => {
  const { covers } = await setup(page);
  await covers.fill("55");
  await expect(page.getByText("Modifiche non salvate").first()).toBeVisible();
  await saveBtn(page).click();
  await expect(saveStatus(page)).toContainText(/Salvato alle \d{2}[:.]\d{2}/);

  await page.reload();
  await expect(page.getByLabel("Coperti", { exact: true })).toHaveValue("55");
  await openPlanView(page, "Da ordinare");
  await openSupplier(page, /Fornitore Seed/);
  // 55 coperti, margine 10%: ceil(60,5) = 61 porzioni -> 6,1 kg di filetto
  await expect(page.getByRole("region", { name: "Da ordinare" })).toContainText("6,1 kg");
});

test("L: rete assente (offline) -> errore, non 'Salvato'; i dati restano nel campo; poi si riprova", async ({ page, context }) => {
  const { covers, api, sid, world } = await setup(page);
  // le richieste ancora in volo quando si va offline possono concludersi dopo l'evento "offline":
  // la UI le conta come "richiesta riuscita" e torna "Online" (vedi report). Si aspetta la quiete di rete.
  await page.waitForLoadState("networkidle");
  await context.setOffline(true);
  await expect.poll(() => page.evaluate(() => navigator.onLine)).toBe(false);
  await expect(page.getByText("Sei offline.")).toBeVisible();
  await expect(page.getByRole("status", { name: "Offline" })).toBeVisible();

  await covers.fill("77");
  await saveBtn(page).click();
  await expect(saveStatus(page)).toContainText("Errore: non salvato");
  await expect(saveStatus(page)).not.toContainText("Salvato alle");
  await expect(page.getByText(/Salvato alle/)).toHaveCount(0);
  await expect(covers).toHaveValue("77"); // il dato inserito resta nel modulo
  await expect(page.getByText("Modifiche non salvate").first()).toBeVisible();

  // il server non ha ricevuto nulla (si legge con una richiesta fuori dal browser offline)
  await context.setOffline(false);
  const before = await api.get(`/api/s/${sid}/services/${world.service.id}/`);
  expect(before.covers).toBe(40);

  // torna la rete: Riprova salva davvero
  await expect(page.getByText("Sei offline.")).toBeHidden();
  await page.getByRole("button", { name: "Riprova" }).click();
  // il server ha davvero salvato...
  await expect
    .poll(async () => (await api.get(`/api/s/${sid}/services/${world.service.id}/`)).covers)
    .toBe(77);
  // ... e la UI deve dirlo (BUG noto: dopo "Riprova" resta "Modifiche non salvate" e un nuovo salvataggio dà 409)
  await expect(saveStatus(page)).toContainText("Salvato alle");
  await expect(page.getByRole("status", { name: "Online" })).toBeVisible();
  await expect(saveBtn(page)).toBeDisabled(); // nessuna modifica pendente
  await expect(covers).toHaveValue("77");
});

test("L: richieste API interrotte -> 'Server non raggiungibile', nessun falso 'Salvato'", async ({ page }) => {
  const { covers } = await setup(page);
  await page.route("**/api/**", (route) => route.abort("failed"));
  await covers.fill("66");
  await saveBtn(page).click();
  await expect(saveStatus(page)).toContainText("Errore: non salvato");
  await expect(page.getByText(/Salvato alle/)).toHaveCount(0);
  await expect(covers).toHaveValue("66");
  await expect(page.getByRole("status", { name: "Server non raggiungibile" })).toBeVisible();
  await expect(page.getByText("Il server non risponde.")).toBeVisible();
  // il messaggio d'errore spiega cosa fare e che i dati sono ancora nel modulo
  await expect(page.getByText(/dati che hai inserito sono ancora qui/).first()).toBeAttached();

  await page.unroute("**/api/**");
  await saveBtn(page).click();
  await expect(saveStatus(page)).toContainText("Salvato alle");
  await expect(page.getByRole("status", { name: "Online" })).toBeVisible();
});

test("L: errore 500 del server -> errore visibile, nessun 'Salvato', dati nel campo", async ({ page }) => {
  const { covers } = await setup(page);
  await page.route("**/api/s/*/services/*/", (route) => {
    if (route.request().method() === "PATCH") {
      return route.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ detail: "boom" }) });
    }
    return route.continue();
  });
  await covers.fill("88");
  await saveBtn(page).click();
  await expect(saveStatus(page)).toContainText("Errore: non salvato");
  await expect(page.getByText(/Salvato alle/)).toHaveCount(0);
  await expect(covers).toHaveValue("88");
  await expect(page.getByText(/Errore del server/).first()).toBeVisible();
});

test("L: errore di validazione 400 (coperti non validi) -> messaggio, nessun 'Salvato'", async ({ page }) => {
  const { covers, api, sid, world } = await setup(page);
  await page.route("**/api/s/*/services/*/", (route) => {
    if (route.request().method() === "PATCH") {
      return route.fulfill({ status: 400, contentType: "application/json", body: JSON.stringify({ covers: ["Valore non valido."] }) });
    }
    return route.continue();
  });
  await covers.fill("12");
  await saveBtn(page).click();
  await expect(page.getByRole("form", { name: "Impostazioni del servizio" }).getByText("Valore non valido.")).toBeVisible();
  await expect(saveStatus(page)).not.toContainText("Salvato alle");
  expect((await api.get(`/api/s/${sid}/services/${world.service.id}/`)).covers).toBe(40);
});

test("L: conflitto 409 (modificato da un altro) -> avviso e possibilità di ricaricare, nessun falso 'Salvato'", async ({ page }) => {
  const { covers, api, sid, world } = await setup(page);
  // un altro utente/scheda modifica lo stesso servizio nel frattempo
  await api.patch(`/api/s/${sid}/services/${world.service.id}/`, { covers: 99 });
  await covers.fill("50");
  await saveBtn(page).click();
  await expect(page.getByText(/modificat[oi] da un altr/i).first()).toBeVisible();
  await expect(saveStatus(page)).not.toContainText("Salvato alle");
  await page.getByRole("button", { name: "Ricarica" }).click({ force: true });
  await expect(page.getByLabel("Coperti", { exact: true })).toHaveValue("99");
});

test("L: i dati di una ricetta salvata si ritrovano dopo il ricaricamento (pagina Ricette)", async ({ page }) => {
  const { sid } = await setup(page);
  await page.goto(`/s/${sid}/ricette`);
  await expect(page.getByText("Filetto al pepe verde")).toBeVisible();
  await page.reload();
  await expect(page.getByText("Filetto al pepe verde")).toBeVisible();
});

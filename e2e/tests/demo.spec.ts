import { expect, test } from "@playwright/test";
import { Api, isoDate, openPlanView, registerViaUi } from "./helpers";

/** US-03: ambiente demo separato, etichettato, con dati fittizi e senza effetti sui dati reali. */
test("demo: etichettata, utilizzabile fino alla bozza d'ordine e separata dalla struttura reale", async ({ page }) => {
  await registerViaUi(page);
  await page.getByRole("button", { name: "Prova con dati dimostrativi" }).click();
  await expect(page).toHaveURL(/\/s\/\d+\/pianifica/);
  const demoSid = Number(new URL(page.url()).pathname.split("/")[2]);

  // intestazione: etichetta DEMO ben visibile
  await expect(page.getByText("DEMO — dati fittizi")).toBeVisible();

  // fabbisogni dei prossimi 14 giorni: la demo contiene menu, quindi ingredienti da acquistare
  await openPlanView(page, "Fabbisogni");
  const needs = page.getByRole("region", { name: "Fabbisogni" });
  await needs.getByLabel("Periodo").selectOption("14");
  await expect(needs.getByRole("listitem").first()).toBeVisible();
  expect(await needs.getByRole("listitem").filter({ hasText: "Da acquistare" }).count()).toBeGreaterThan(0);

  // genera le bozze nella demo
  await openPlanView(page, "Ordini");
  await page.getByRole("button", { name: "Genera bozze d'ordine" }).click();
  await expect(page).toHaveURL(/\/ordini/);
  await expect(page.getByText(/Bozze generate: \d+ nuove/)).toBeVisible();
  await expect(page.getByRole("link", { name: /Ordine n\./ }).first()).toBeVisible();

  // fornitori della demo: dati fittizi presenti
  await page.getByRole("navigation", { name: "Navigazione principale" }).getByRole("link", { name: "Fornitori" }).click();
  await expect(page).toHaveURL(/\/fornitori/);
  await expect(page.getByText("DEMO — dati fittizi")).toBeVisible();

  // crea una struttura reale dalla stessa utenza
  await page.getByLabel("Struttura").selectOption("nuova").catch(async () => {
    await page.goto("/nuova");
  });
  await page.getByRole("button", { name: "Crea la tua cucina" }).click();
  await page.getByLabel("Nome della struttura").fill("Hotel Reale");
  await page.getByRole("button", { name: "Crea e continua" }).click();
  await expect(page.getByRole("heading", { name: "Configura la tua cucina" })).toBeVisible();
  const realSid = Number(new URL(page.url()).pathname.split("/")[2]);
  expect(realSid).not.toBe(demoSid);
  await expect(page.getByText("DEMO — dati fittizi")).toHaveCount(0);

  // la struttura reale è vuota: nessun fornitore, nessun ordine; la demo ha i suoi dati
  const api = new Api(page);
  expect(await api.get(`/api/s/${realSid}/suppliers/`)).toEqual([]);
  expect(await api.get(`/api/s/${realSid}/orders/`)).toEqual([]);
  expect((await api.get(`/api/s/${demoSid}/suppliers/`)).length).toBeGreaterThan(0);
  expect((await api.get(`/api/s/${demoSid}/orders/`)).length).toBeGreaterThan(0);

  // il selettore struttura distingue la demo
  await expect(page.getByLabel("Struttura").locator("option", { hasText: "(DEMO)" })).toHaveCount(1);
  const me = await api.get("/api/auth/me/");
  expect(me.memberships.map((m: { structure: { is_demo: boolean } }) => m.structure.is_demo).sort()).toEqual([false, true]);
  void isoDate;
});

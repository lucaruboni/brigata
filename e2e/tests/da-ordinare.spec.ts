import { expect, test } from "@playwright/test";
import { Api, openPlanView, seedFilettoWorld } from "./helpers";

/**
 * Pianifica ha una sola vista «Da ordinare» (prima Fabbisogni + Ordini): un'anteprima per fornitore
 * (consegna, termine, prodotti, bozza) che si apre sugli ingredienti e sull'azione dell'ordine.
 */
test("da ordinare: anteprima per fornitore, si apre sugli ingredienti e sull'azione della consegna", async ({ page }) => {
  const api = new Api(page);
  const { sid } = await api.registerAndCreateStructure("Hotel Da Ordinare");
  const world = await seedFilettoWorld(api, sid, { days: 4, covers: 40 });

  await page.goto(`/s/${sid}/pianifica?data=${world.date}&servizio=cena&periodo=giorno`);
  await expect(page.getByRole("navigation", { name: "Giorno" })).toBeVisible();
  await openPlanView(page, "Da ordinare");
  const panel = page.getByRole("region", { name: "Da ordinare" });
  await expect(panel.getByRole("group", { name: "Totali" })).toContainText("Da ordinare");
  await expect(panel.getByRole("group", { name: "Totali" })).toContainText("Fornitori");

  // riga del fornitore chiusa: quanti prodotti, consegna e termine
  const head = panel.getByRole("button", { name: /Fornitore Seed/ });
  await expect(head).toHaveAttribute("aria-expanded", "false");
  await expect(head).toContainText(/\d+ prodott/);
  await expect(head).toContainText("Consegna");
  await expect(head).toContainText("ordina entro");
  await expect(panel.getByText("Filetto di manzo", { exact: true })).toHaveCount(0);

  // aperta (da tastiera): consegna con azione e ingredienti con «Perché»
  await head.focus();
  await page.keyboard.press("Enter");
  await expect(head).toHaveAttribute("aria-expanded", "true");
  await expect(panel.getByRole("button", { name: /Crea ordine — consegna/ })).toBeVisible();
  const filetto = panel.locator("li.need-item").filter({ has: page.getByText("Filetto di manzo", { exact: true }) });
  await expect(filetto).toContainText("Da acquistare 4,4 kg = 5 confezioni");
  await filetto.locator("button.need-row-head").click();
  await expect(filetto.getByText("Perché questa quantità?")).toBeVisible();
  expect(new URL(page.url()).searchParams.get("aperti")).toBe(String(world.supplier.id));

  // «Genera bozze d'ordine» crea le bozze (non invia nulla) e porta agli ordini
  await panel.getByRole("button", { name: "Genera bozze d'ordine" }).click();
  await expect(page).toHaveURL(new RegExp(`/s/${sid}/ordini`));
  await expect(page.getByText("Bozze generate: 1 nuove, 0 aggiornate.")).toBeVisible();

  // di nuovo in Pianifica: la riga del fornitore mostra la bozza e la consegna offre l'azione sull'ordine
  await page.goto(`/s/${sid}/pianifica?data=${world.date}&servizio=cena&periodo=giorno&vista=ordinare`);
  const again = page.getByRole("region", { name: "Da ordinare" });
  await expect(again.getByRole("link", { name: /Bozza.*n\. \d+/ })).toBeVisible();
  await again.getByRole("button", { name: /Fornitore Seed/ }).click();
  await expect(again.getByRole("button", { name: /Crea ordine — consegna/ })).toHaveCount(0);
});

test("da ordinare: i vecchi link vista=fabbisogni e vista=ordini aprono la vista unica", async ({ page }) => {
  const api = new Api(page);
  const { sid } = await api.registerAndCreateStructure("Hotel Vecchi Link");
  const world = await seedFilettoWorld(api, sid, { days: 4, covers: 40 });
  for (const old of ["fabbisogni", "ordini"]) {
    await page.goto(`/s/${sid}/pianifica?data=${world.date}&servizio=cena&periodo=giorno&vista=${old}`);
    await expect(page.getByRole("region", { name: "Da ordinare" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Genera bozze d'ordine" })).toBeVisible();
  }
});

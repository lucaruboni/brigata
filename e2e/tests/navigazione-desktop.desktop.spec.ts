import { expect, test } from "@playwright/test";
import { Api, openSupplier, seedFilettoWorld } from "./helpers";

test("desktop: menu e «Da ordinare» sono visibili insieme (nessuna scheda in basso)", async ({ page }) => {
  const api = new Api(page);
  const { sid } = await api.registerAndCreateStructure("Hotel Desktop");
  const world = await seedFilettoWorld(api, sid, { days: 12 });
  await page.goto(`/s/${sid}/pianifica?data=${world.date}&servizio=cena`);
  await expect(page.getByRole("navigation", { name: "Sezioni di Pianifica" })).toBeHidden();
  await expect(page.getByRole("region", { name: /^Cena — / })).toBeVisible();
  await openSupplier(page, /Fornitore Seed/);
  await expect(page.getByRole("region", { name: "Da ordinare" })).toContainText("Da acquistare 4,4 kg");
  await expect(page.getByRole("button", { name: "Genera bozze d'ordine" })).toBeVisible();
});

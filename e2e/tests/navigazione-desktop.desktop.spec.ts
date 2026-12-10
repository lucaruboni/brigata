import { expect, test } from "@playwright/test";
import { Api, seedFilettoWorld } from "./helpers";

test("desktop: menu, fabbisogni e ordini sono visibili insieme (nessuna scheda in basso)", async ({ page }) => {
  const api = new Api(page);
  const { sid } = await api.registerAndCreateStructure("Hotel Desktop");
  const world = await seedFilettoWorld(api, sid, { days: 12 });
  await page.goto(`/s/${sid}/pianifica?data=${world.date}&servizio=cena`);
  await expect(page.getByRole("navigation", { name: "Sezioni di Pianifica" })).toBeHidden();
  await expect(page.getByRole("region", { name: /^Cena — / })).toBeVisible();
  await expect(page.getByRole("region", { name: "Fabbisogni" })).toContainText("Da acquistare 4,4 kg");
  await expect(page.getByRole("region", { name: "Riepilogo per fornitore" })).toBeVisible();
});

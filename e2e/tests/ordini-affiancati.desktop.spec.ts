import { expect, test } from "@playwright/test";
import { Api, seedFilettoWorld } from "./helpers";

/** Schermo largo: l'elenco degli ordini resta a sinistra mentre l'ordine aperto sta a destra. */
test("desktop: elenco ordini accanto all'ordine, un clic apre l'altro e l'URL resta /ordini/:id", async ({ page }) => {
  const api = new Api(page);
  const { sid } = await api.registerAndCreateStructure("Hotel Affiancati");
  const world = await seedFilettoWorld(api, sid, { days: 5, covers: 40 });
  const gen = await api.post(`/api/s/${sid}/plan/generate-orders/`, { date_from: world.date, date_to: world.date });
  const first = gen.orders[0].id as number;
  const second = (
    await api.post(`/api/s/${sid}/orders/`, {
      supplier: world.supplier.id,
      delivery_date: world.date,
    })
  ).id as number;

  await page.goto(`/s/${sid}/ordini`);
  await page.getByRole("link", { name: new RegExp(`Ordine n\\. ${first}\\b`) }).click();
  await expect(page).toHaveURL(new RegExp(`/s/${sid}/ordini/${first}$`));
  const list = page.getByTestId("elenco-ordini");
  const detail = page.locator(".ord-detail-pane");
  await expect(detail.getByRole("heading", { level: 1, name: new RegExp(`Ordine n\\. ${first}\\b`) })).toBeVisible();
  await expect(list).toBeVisible();
  const lb = (await list.boundingBox())!;
  const db = (await detail.boundingBox())!;
  expect(lb.x + lb.width).toBeLessThanOrEqual(db.x + 1); // affiancati, non uno sopra l'altro
  await expect(list.getByRole("link", { name: new RegExp(`Ordine n\\. ${first}\\b`) })).toHaveAttribute("aria-current", "page");

  await list.getByRole("link", { name: new RegExp(`Ordine n\\. ${second}\\b`) }).click();
  await expect(page).toHaveURL(new RegExp(`/s/${sid}/ordini/${second}$`));
  await expect(detail.getByRole("heading", { level: 1, name: new RegExp(`Ordine n\\. ${second}\\b`) })).toBeVisible();
  await expect(list.getByRole("link", { name: new RegExp(`Ordine n\\. ${second}\\b`) })).toHaveAttribute("aria-current", "page");
  await expect(list).toBeVisible();
});

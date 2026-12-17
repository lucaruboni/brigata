import { expect, test } from "@playwright/test";
import { Api } from "./helpers";

/**
 * Indizi toccabili nei moduli: quando si entra in un campo per cui ci sono già dati (altri prodotti
 * dello stesso fornitore, altri fornitori) compaiono chip che riempiono il campo.
 */
test("moduli: gli indizi compaiono sul campo e il tocco di un chip lo riempie", async ({ page }) => {
  const api = new Api(page);
  const { sid } = await api.registerAndCreateStructure("Hotel Indizi");
  const base = `/api/s/${sid}`;
  const acqua = await api.post(`${base}/suppliers/`, {
    name: "Bevande Rossi",
    delivery_weekdays: [1, 4],
    order_lead_days: 2,
    order_cutoff_time: "10:00",
    min_order_amount: "150",
  });
  await api.post(`${base}/suppliers/`, { name: "Frutta Verdi", delivery_weekdays: [1, 4], order_lead_days: 2 });
  const ing = await api.post(`${base}/ingredients/`, { name: "Acqua naturale" });
  await api.post(`${base}/products/`, {
    supplier: acqua.id,
    ingredient: ing.id,
    name: "Acqua naturale 0,5 l",
    purchase_unit_label: "tanica",
    pack_size: "24",
    pack_unit: "l",
    price: "9.60",
    price_basis: "unita",
  });

  // ---- prodotto nuovo dello stesso fornitore: l'unità d'acquisto arriva dai prodotti esistenti ----
  await page.goto(`/s/${sid}/fornitori`);
  await page.getByRole("button", { name: /Bevande Rossi/ }).click();
  await page.getByRole("button", { name: "Nuovo prodotto" }).click();
  const unit = page.getByLabel("Unità d'acquisto");
  await expect(page.getByRole("group", { name: "Suggerimenti" })).toHaveCount(0);
  await unit.focus();
  const hints = page.getByRole("group", { name: "Suggerimenti" });
  await expect(hints).toBeVisible();
  await expect(hints.getByText("questo fornitore")).toBeVisible();
  await hints.getByRole("button", { name: "tanica", exact: true }).click();
  await expect(unit).toHaveValue("tanica");

  // il contenuto suggerisce la confezione tipica del fornitore e compila anche l'unità
  await page.getByLabel(/^Contenuto confezione/).focus();
  await page.getByRole("group", { name: "Suggerimenti" }).getByRole("button", { name: "24 l" }).click();
  await expect(page.getByLabel(/^Contenuto confezione/)).toHaveValue("24");
  await expect(page.getByLabel("Unità del contenuto")).toHaveValue("l");

  // ---- fornitore nuovo: anticipo e giorni suggeriti dagli altri fornitori ----
  await page.getByRole("button", { name: "Annulla" }).click();
  await page.getByRole("button", { name: "Nuovo fornitore" }).click();
  await page.getByLabel(/^Nome del fornitore/).fill("Latticini Bianchi");
  await page.getByLabel("Anticipo d'ordine").focus();
  await page.getByRole("group", { name: "Suggerimenti" }).getByRole("button", { name: "2 giorni" }).click();
  await expect(page.getByLabel("Anticipo d'ordine")).toHaveValue("2");
  await page.getByLabel("Venerdì").focus();
  await page.getByRole("group", { name: "Suggerimenti" }).getByRole("button", { name: "Mar · Ven" }).click();
  await expect(page.getByLabel("Martedì")).toBeChecked();
  await expect(page.getByLabel("Venerdì")).toBeChecked();
  await page.getByRole("button", { name: "Salva fornitore" }).click();
  await expect(page.getByRole("heading", { level: 2, name: "Latticini Bianchi", exact: true })).toBeVisible();
});

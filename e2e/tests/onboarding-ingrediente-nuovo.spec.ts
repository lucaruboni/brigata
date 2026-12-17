import { expect, test } from "@playwright/test";
import { registerViaUi } from "./helpers";

/**
 * Regressione: nel wizard (a schermo intero) la finestra «Nuovo ingrediente» deve comparire sopra
 * il wizard, creare l'ingrediente e permettere di salvare la ricetta.
 */
test("wizard: ingrediente creato al volo nella prima ricetta e ricetta salvata", async ({ page }) => {
  await registerViaUi(page);
  await page.getByRole("button", { name: "Crea la tua cucina" }).click();
  await page.getByLabel("Nome della struttura").fill("Hotel Wizard");
  await page.getByRole("button", { name: "Crea e continua" }).click();
  await page.getByRole("button", { name: "Scelgo il rapido" }).click();
  const next = page.getByRole("button", { name: "Avanti", exact: true });
  await page.getByLabel("Cena: coperti").fill("40");
  await next.click();
  await expect(page.getByRole("heading", { name: "Tipo di menu", exact: true })).toBeVisible();
  await next.click();
  await expect(page.getByRole("heading", { name: "Fornitori", exact: true })).toBeVisible();
  await next.click();
  await expect(page.getByRole("heading", { name: "Ingredienti e prodotti", exact: true })).toBeVisible();
  await next.click();

  await expect(page.getByRole("heading", { name: "Prima ricetta e primo menu", exact: true })).toBeVisible();
  await page.getByLabel("Nome del piatto").fill("Polpo con pomodorini e olive");
  await page.getByLabel("Porzioni di riferimento").fill("4");
  await page.getByRole("combobox", { name: "Ingrediente riga 1" }).fill("Polpo verace");
  await page.getByRole("option", { name: /Crea ingrediente «Polpo verace»/ }).click();
  const dlg = page.getByRole("dialog", { name: "Nuovo ingrediente" });
  const create = dlg.getByRole("button", { name: "Crea ingrediente" });
  await expect(create).toBeVisible();
  await create.click(); // un clic «coperto» dal wizard fallirebbe qui
  await expect(dlg).toBeHidden();
  await expect(page.getByRole("combobox", { name: "Ingrediente riga 1" })).toHaveValue("Polpo verace");
  await page.getByLabel("Quantità").first().fill("800");
  await page.getByRole("button", { name: "Crea ricetta" }).click();
  await expect(page.getByText("Ricetta «Polpo con pomodorini e olive» creata.")).toBeVisible();
});

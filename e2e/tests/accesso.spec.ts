import { expect, test } from "@playwright/test";
import { PASSWORD, registerViaUi, uniqueEmail } from "./helpers";

test("pagine protette: senza accesso si viene mandati a /accedi", async ({ page }) => {
  await page.goto("/s/1/pianifica");
  await expect(page).toHaveURL(/\/accedi/);
  await expect(page.getByRole("heading", { name: "Accedi" })).toBeVisible();
});

test("accesso con password errata: messaggio generico; poi accesso corretto e uscita", async ({ page }) => {
  const email = await registerViaUi(page);
  await page.getByRole("button", { name: "Esci" }).click();
  await expect(page).toHaveURL(/\/accedi/);

  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill("password-sbagliata-1");
  await page.getByRole("button", { name: "Accedi" }).click();
  await expect(page.getByRole("alert").or(page.locator(".form-error, .field-error")).first()).toBeVisible();
  await expect(page).toHaveURL(/\/accedi/);

  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Accedi" }).click();
  await expect(page.getByRole("heading", { name: "Benvenuto in Brigata" })).toBeVisible();
});

test("registrazione con password troppo semplice è rifiutata con un messaggio", async ({ page }) => {
  await page.goto("/registrati");
  await page.getByLabel("Email").fill(uniqueEmail());
  await page.getByLabel("Password").fill("123");
  await page.getByRole("button", { name: "Registrati" }).click();
  await expect(page).toHaveURL(/\/registrati/);
  await expect(page.locator(".field-error, .form-error, [role=alert]").first()).toBeVisible();
});

test("guida all'installazione raggiungibile senza accesso", async ({ page }) => {
  await page.goto("/installa");
  await expect(page.getByRole("heading").first()).toContainText(/install/i);
});

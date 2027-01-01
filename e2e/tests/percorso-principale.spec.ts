import { expect, test, type Page } from "@playwright/test";
import { Api, isoDate, openPlanView, openSupplier, registerViaUi, selectOption } from "./helpers";

/**
 * Percorso principale (criterio di successo del prodotto), tutto dalla UI:
 * registrazione -> onboarding rapido -> fornitore -> ingredienti/prodotti -> ricetta ->
 * servizio con porzioni -> fabbisogni (caso A: 40 filetti al pepe verde, margine 10%) ->
 * bozza d'ordine -> ordine comprensibile -> conferma.
 */

async function addProduct(
  page: Page,
  p: { ingredient: string; name: string; size: string; unit: string; price: string },
) {
  const combo = page.getByRole("combobox", { name: "Ingrediente collegato" });
  await combo.fill(p.ingredient);
  await page.getByRole("option", { name: `+ Crea ingrediente «${p.ingredient}»` }).click();
  const dialog = page.getByRole("dialog", { name: "Nuovo ingrediente" });
  await dialog.getByRole("button", { name: "Crea ingrediente" }).click();
  await expect(dialog).toBeHidden();
  await page.getByLabel("Nome commerciale del prodotto").fill(p.name);
  await page.getByLabel("Contenuto confezione").fill(p.size);
  await selectOption(page, "Unità del contenuto", p.unit);
  await page.getByLabel("Prezzo (facoltativo)").fill(p.price);
  await page.getByRole("button", { name: "Salva prodotto" }).click();
  await expect(page.getByRole("listitem").filter({ hasText: p.name })).toBeVisible();
}

test("percorso principale: dalla registrazione alla conferma dell'ordine", async ({ page }) => {
  // ---- 1. registrazione ----
  await registerViaUi(page);

  // ---- 2. creazione della struttura ----
  await page.getByRole("button", { name: "Crea la tua cucina" }).click();
  await page.getByLabel("Nome della struttura").fill("Hotel Belvedere");
  await page.getByRole("button", { name: "Crea e continua" }).click();
  await expect(page.getByRole("heading", { name: "Configura la tua cucina" })).toBeVisible();
  const sid = Number(new URL(page.url()).pathname.split("/")[2]);
  expect(sid).toBeGreaterThan(0);

  // ---- 3. onboarding, percorso rapido ----
  await page.getByRole("button", { name: "Scelgo il rapido" }).click();
  await expect(page.getByText("Passo 1 di 6 · percorso rapido")).toBeVisible();

  // passo 1: struttura (tutti e tre i servizi, coperti abituali per la cena)
  await expect(page.getByLabel("Nome della struttura")).toHaveValue("Hotel Belvedere");
  await page.getByLabel("Cena: coperti").fill("40");
  await page.getByRole("button", { name: "Avanti", exact: true }).click();

  // passo 2: tipo di menu (predefinito: settimanale)
  await expect(page.getByRole("heading", { name: "Tipo di menu", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Avanti", exact: true }).click();

  // passo 3: un fornitore senza giorni di consegna e senza anticipo
  await expect(page.getByRole("heading", { name: "Fornitori", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "+ Aggiungi fornitore" }).click();
  await page.getByLabel("Nome del fornitore").fill("Fornitore Centrale");
  await page.getByLabel("Anticipo d'ordine").fill("0");
  await page.getByRole("button", { name: "Salva fornitore" }).click();
  await expect(page.getByText("Fornitore Centrale").first()).toBeVisible();
  await page.getByRole("button", { name: "Avanti", exact: true }).click();

  // passo 4: ingredienti e prodotti inseriti a mano
  await expect(page.getByRole("heading", { name: "Ingredienti e prodotti", exact: true })).toBeVisible();
  await page.getByRole("tab", { name: "A mano" }).click();
  await addProduct(page, { ingredient: "Filetto di manzo", name: "Filetto di manzo 1 kg", size: "1", unit: "kg", price: "24" });
  await addProduct(page, { ingredient: "Pepe verde in salamoia", name: "Pepe verde barattolo 500 g", size: "500", unit: "g", price: "6" });
  await addProduct(page, { ingredient: "Panna da cucina", name: "Panna UHT 1 l", size: "1", unit: "l", price: "3,20" });
  await addProduct(page, { ingredient: "Senape di Digione", name: "Senape 500 g", size: "500", unit: "g", price: "4" });
  await expect(page.getByRole("heading", { name: "Prodotti di questo fornitore (4)" })).toBeVisible();
  await page.getByRole("button", { name: "Avanti", exact: true }).click();

  // passo 5: la ricetta del caso A (per persona: 100 g, 10 g, 50 ml, 10 g)
  await expect(page.getByRole("heading", { name: "Prima ricetta e primo menu", exact: true })).toBeVisible();
  await page.getByLabel("Nome del piatto").fill("Filetto al pepe verde");
  await page.getByLabel("Categoria").selectOption({ label: "Secondo" });
  await page.getByLabel("Porzioni di riferimento").fill("1");
  const righe = [
    ["Filetto di manzo", "100", "g"],
    ["Pepe verde in salamoia", "10", "g"],
    ["Panna da cucina", "50", "ml"],
    ["Senape di Digione", "10", "g"],
  ];
  for (let i = 0; i < righe.length; i++) {
    if (i > 0) await page.getByRole("button", { name: "+ Aggiungi ingrediente" }).click();
    const [ing, qty, unit] = righe[i];
    await page.getByRole("combobox", { name: `Ingrediente riga ${i + 1}` }).fill(ing);
    await page.getByRole("option", { name: ing, exact: true }).click();
    await page.getByLabel("Quantità").nth(i).fill(qty);
    await page.getByLabel("Unità", { exact: true }).nth(i).selectOption({ label: unit });
  }
  await page.getByRole("button", { name: "Crea ricetta" }).click();
  await expect(page.getByText("Ricetta «Filetto al pepe verde» creata.")).toBeVisible();
  await page.getByRole("button", { name: "Avanti", exact: true }).click();

  // passo 6: margine 10%, modalità stima
  await expect(page.getByRole("heading", { name: "Come organizzi i coperti", exact: true })).toBeVisible();
  await page.getByLabel("Margine prudenziale").fill("10");
  await page.getByRole("radio", { name: /Stima/ }).check();
  await page.getByRole("button", { name: "Termina e vai a Pianifica" }).click();
  await expect(page).toHaveURL(new RegExp(`/s/${sid}/pianifica`));

  // ---- 4. menu: servizio con 40 coperti tra 10 giorni ----
  const day = isoDate(10);
  // il servizio nasce con i coperti abituali (40): la scheda di Pianifica non ha più «Crea il servizio»,
  // l'ingresso dalla UI è il percorso guidato (coperto da wizard-servizio.spec.ts)
  await new Api(page).post(`/api/s/${sid}/services/`, { date: day, service_type: "cena" });
  await page.goto(`/s/${sid}/pianifica?data=${day}&servizio=cena`);
  await expect(page.getByLabel("Coperti", { exact: true })).toBeVisible();
  // i coperti abituali dell'onboarding (40) sono già proposti; il cuoco li cambia a 38 e poi li riporta a 40
  const covers = page.getByLabel("Coperti", { exact: true });
  await covers.fill("38");
  await page.getByRole("button", { name: "Salva servizio" }).click();
  await expect(page.getByRole("status").filter({ hasText: /Salvato alle/ })).toBeVisible();
  await covers.fill("40");
  await page.getByRole("button", { name: "Salva servizio" }).click();
  await expect(page.getByRole("button", { name: "Salva servizio" })).toBeDisabled();
  await expect(covers).toHaveValue("40");

  const addDish = page.getByRole("group", { name: "Aggiungi un piatto" });
  await addDish.getByLabel("Portata").selectOption({ label: "Secondo" });
  await addDish.getByRole("combobox", { name: "Cerca ricetta" }).fill("Filetto");
  await page.getByRole("option", { name: /Filetto al pepe verde/ }).click();

  // porzioni: 40 coperti -> base 40, con margine 10% pianificate 44 (arrotondamento per eccesso)
  const portions = page.getByLabel("Porzioni", { exact: true });
  await expect(portions).toContainText("base 40");
  await expect(portions).toContainText("pianificate 44");

  // ---- 5. fabbisogni (caso A) ----
  await openPlanView(page, "Da ordinare");
  const needs = page.getByRole("region", { name: "Da ordinare" });
  // un'unica vista: un'anteprima per fornitore (consegna, termine, prodotti); si apre per vedere gli ingredienti
  const supplier = needs.getByRole("button", { name: /Fornitore Centrale/ });
  await expect(supplier).toContainText("4 prodotti");
  await expect(supplier).toContainText("ordina entro");
  await openSupplier(page, /Fornitore Centrale/);
  const need = (name: string) => needs.locator("li.need-item").filter({ has: page.getByText(name, { exact: true }) });
  await expect(need("Filetto di manzo")).toContainText("Da acquistare 4,4 kg = 5 confezioni");
  await expect(need("Pepe verde in salamoia")).toContainText(/Da acquistare (440 g|0,44 kg) = 1 confezione/);
  await expect(need("Panna da cucina")).toContainText("Da acquistare 2,2 l = 3 confezioni");
  await expect(need("Senape di Digione")).toContainText(/Da acquistare (440 g|0,44 kg) = 1 confezione/);
  await expect(need("Panna da cucina")).toContainText("Scorta sconosciuta");
  // nei fabbisogni niente costi: solo quanti ingredienti ordinare (il costo resta nell'ordine, sotto)
  await expect(needs.getByLabel("Totali")).toContainText("Da ordinare4");
  await expect(needs.getByLabel("Totali")).not.toContainText("€");

  // "Perché questa quantità?": piatto, porzioni di base -> pianificate, quantità per porzione, resa
  // la riga di fabbisogno è espandibile: il tocco apre «Perché questa quantità?»
  await need("Panna da cucina").locator("button.need-row-head").click();
  await expect(need("Panna da cucina").getByText("Perché questa quantità?")).toBeVisible();
  const why = need("Panna da cucina");
  await expect(why).toContainText("Filetto al pepe verde");
  await expect(why).toContainText("40 → 44");
  await expect(why).toContainText("50 ml");
  await expect(why).toContainText("100%");

  // ---- 6. bozza d'ordine ----
  await page.getByRole("button", { name: "Genera bozze d'ordine" }).click();
  await expect(page).toHaveURL(new RegExp(`/s/${sid}/ordini`));
  await expect(page.getByText("Bozze generate: 1 nuove, 0 aggiornate.")).toBeVisible();
  const group = page.locator(".ord-row", { hasText: "Fornitore Centrale" });
  await expect(group).toContainText("Bozza");
  await expect(group).toContainText("4 prodotti");
  await expect(group).toContainText("139,60");

  // ---- 7. ordine comprensibile ----
  await group.getByRole("link", { name: /Ordine n\./ }).click();
  await expect(page.getByRole("heading", { name: /Ordine n\. \d+ — Fornitore Centrale/ })).toBeVisible();
  await expect(page.getByLabel(/Confezioni di .*Filetto/)).toHaveValue("5");
  await expect(page.getByLabel(/Confezioni di .*Pepe verde/)).toHaveValue("1");
  await expect(page.getByLabel(/Confezioni di .*Panna/)).toHaveValue("3");
  await expect(page.getByLabel(/Confezioni di .*Senape/)).toHaveValue("1");
  await expect(page.getByRole("table")).toContainText("Panna UHT 1 l");
  await expect(page.getByText("Totale stimato").locator("..")).toContainText("139,60");

  // ---- 8. conferma (non invia nulla al fornitore) ----
  await page.getByRole("button", { name: "Conferma internamente" }).click();
  const dlg = page.getByRole("dialog", { name: "Confermare l'ordine?" });
  await expect(dlg).toContainText("Non viene inviato al fornitore");
  await dlg.getByRole("button", { name: "Conferma", exact: true }).click();
  await expect(page.locator(".od").getByText("Confermato internamente").first()).toBeVisible();
  await expect(page.getByRole("button", { name: "Registra invio" })).toBeVisible();
  await expect(page.getByLabel(/Confezioni di .*Panna/)).toHaveCount(0); // righe non più modificabili
  await expect(page.getByRole("region", { name: "Differenze rispetto al fabbisogno attuale" })).toBeVisible();
});

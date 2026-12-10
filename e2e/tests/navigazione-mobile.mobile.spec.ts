import { expect, test } from "@playwright/test";
import { Api, seedFilettoWorld } from "./helpers";

/** Smartphone (Pixel 7): Menu / Fabbisogni / Ordini come schede, mantenendo giorno e servizio. */
test("mobile: Menu, Fabbisogni e Ordini mantengono giorno e servizio", async ({ page, isMobile }) => {
  expect(isMobile).toBe(true);
  const api = new Api(page);
  const { sid } = await api.registerAndCreateStructure("Hotel Mobile");
  const world = await seedFilettoWorld(api, sid, { days: 12, covers: 40 });
  await page.goto(`/s/${sid}/pianifica?data=${world.date}&servizio=cena`);

  const tabs = page.getByRole("navigation", { name: "Sezioni di Pianifica" });
  await expect(tabs).toBeVisible();

  // Menu (predefinito): il servizio di quel giorno
  await expect(page.getByRole("region", { name: /^Cena — / })).toBeVisible();
  await expect(page.getByRole("tab", { name: "Cena" })).toHaveAttribute("aria-selected", "true");
  await expect(page.getByLabel("Porzioni", { exact: true })).toContainText("pianificate 44");

  // Fabbisogni: gli ingredienti di quel giorno, il menu non è più mostrato
  await tabs.getByRole("button", { name: "Fabbisogni", exact: true }).click({ force: true });
  await expect(tabs.getByRole("button", { name: "Fabbisogni", exact: true })).toHaveAttribute("aria-current", "page");
  const needs = page.getByRole("region", { name: "Fabbisogni" });
  await expect(needs).toBeVisible();
  await expect(needs).toContainText("Da acquistare 4,4 kg = 5 confezioni");
  await expect(needs).toContainText("Da acquistare 2,2 l = 3 confezioni");
  await expect(page.getByRole("region", { name: /^Cena — / })).toBeHidden();
  const u1 = new URL(page.url());
  expect(u1.searchParams.get("data")).toBe(world.date);
  expect(u1.searchParams.get("servizio")).toBe("cena");
  expect(u1.searchParams.get("vista")).toBe("fabbisogni");

  // Ordini: riepilogo per fornitore e pulsante di generazione
  await tabs.getByRole("button", { name: "Ordini", exact: true }).click({ force: true });
  await expect(page.getByRole("region", { name: "Riepilogo per fornitore" })).toContainText("Fornitore Seed");
  await expect(page.getByRole("button", { name: "Genera bozze d'ordine" })).toBeVisible();
  await expect(needs).toBeHidden();
  const u2 = new URL(page.url());
  expect(u2.searchParams.get("data")).toBe(world.date);
  expect(u2.searchParams.get("servizio")).toBe("cena");

  // di nuovo Menu: stesso giorno e stesso servizio, stessi dati
  await tabs.getByRole("button", { name: "Menu", exact: true }).click({ force: true });
  await expect(page.getByRole("tab", { name: "Cena" })).toHaveAttribute("aria-selected", "true");
  await expect(page.getByRole("region", { name: /^Cena — / })).toBeVisible();
  await expect(page.getByLabel("Coperti", { exact: true })).toHaveValue("40");

  // ricaricando la pagina nella vista Fabbisogni si resta su giorno, servizio e vista
  await tabs.getByRole("button", { name: "Fabbisogni", exact: true }).click({ force: true });
  await page.reload();
  await expect(page.getByRole("region", { name: "Fabbisogni" })).toContainText("Da acquistare 4,4 kg");
  expect(new URL(page.url()).searchParams.get("data")).toBe(world.date);
});

test("mobile: cambio di servizio e di giorno nella scheda Menu non perde la vista scelta", async ({ page }) => {
  const api = new Api(page);
  const { sid } = await api.registerAndCreateStructure("Hotel Mobile 2");
  const world = await seedFilettoWorld(api, sid, { days: 12 });
  await page.goto(`/s/${sid}/pianifica?data=${world.date}&servizio=cena`);
  await page.getByRole("tab", { name: "Pranzo" }).click();
  await expect(page.getByRole("region", { name: /^Pranzo — / })).toContainText("Per questo servizio non c'è ancora nulla.");
  expect(new URL(page.url()).searchParams.get("servizio")).toBe("pranzo");
  await page.getByRole("tab", { name: "Cena" }).click();
  await expect(page.getByLabel("Porzioni", { exact: true })).toContainText("pianificate 44");
});

test("mobile: la pagina non è più larga dello schermo (nessun overflow orizzontale del layout)", async ({ page }) => {
  const api = new Api(page);
  const { sid } = await api.registerAndCreateStructure("Hotel Mobile 3");
  const world = await seedFilettoWorld(api, sid, { days: 12 });
  const paths = [
    `/s/${sid}/pianifica?data=${world.date}&servizio=cena&vista=menu`,
    `/s/${sid}/pianifica?data=${world.date}&servizio=cena&vista=fabbisogni`,
    `/s/${sid}/pianifica?data=${world.date}&servizio=cena&vista=ordini`,
    `/s/${sid}/ordini`,
    `/s/${sid}/ricette`,
    `/s/${sid}/fornitori`,
    `/s/${sid}/impostazioni`,
  ];
  const problems: string[] = [];
  for (const p of paths) {
    await page.goto(p);
    await expect(page.getByRole("heading").first()).toBeVisible();
    await page.waitForTimeout(800);
    // larghezza del layout (si allarga se un elemento non si restringe) contro larghezza reale dello schermo
    const m = await page.evaluate(() => ({
      layout: Math.max(window.innerWidth, document.documentElement.scrollWidth),
      screen: window.visualViewport!.width,
    }));
    if (m.layout > m.screen + 1) problems.push(`${p.replace(/\/s\/\d+/, "/s/N")}: layout ${m.layout}px su schermo ${m.screen}px`);
  }
  expect(problems, "pagine più larghe dello schermo").toEqual([]);
});

import { expect, test, request as pwRequest, type Page } from "@playwright/test";
import zlib from "node:zlib";
import { Api } from "./helpers";

/** PNG a tinta unita (dati di prova fittizi, generato qui: nessun file nel repository). */
function crc32(buf: Buffer): number {
  let c = ~0;
  for (const b of buf) {
    c ^= b;
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
  }
  return ~c >>> 0;
}
function chunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}
function tinyPng(w = 48, h = 32, rgb = [200, 140, 60]): Buffer {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; // 8 bit
  ihdr[9] = 2; // RGB
  const row = Buffer.concat([Buffer.from([0]), Buffer.from(Array.from({ length: w }, () => rgb).flat())]);
  const raw = Buffer.concat(Array.from({ length: h }, () => row));
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", zlib.deflateSync(raw)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

async function addLine(page: Page, n: number, ingredient: string, qty: string, unit = "g") {
  if (n > 1) await page.getByRole("button", { name: "+ Aggiungi ingrediente" }).click();
  await page.getByRole("combobox", { name: `Ingrediente riga ${n}` }).fill(ingredient);
  await page.getByRole("option", { name: ingredient, exact: true }).click();
  await page.getByLabel("Quantità").nth(n - 1).fill(qty);
  await page.getByRole("combobox", { name: "Unità", exact: true }).nth(n - 1).selectOption(unit);
}

test("ricettario: base con resa, ricetta con sotto-ricetta e q.b., procedimento, foto, lettura, esportazioni e importazioni", async ({
  page,
}) => {
  const api = new Api(page);
  const { sid } = await api.registerAndCreateStructure("Pasticceria Prova");
  for (const name of ["Farina", "Burro", "Zucchero", "Sale"]) {
    await api.post(`/api/s/${sid}/ingredients/`, { name });
  }

  // ---- la base «Pasta frolla» con la resa della dose (indizio «calcolata dalle righe») ----
  await page.goto(`/s/${sid}/ricette/nuova`);
  await page.getByLabel("Nome del piatto").fill("Pasta frolla");
  await page.getByLabel("Categoria").selectOption({ label: "Dessert" });
  await page.getByLabel("Porzioni di riferimento").fill("1");
  await page.getByLabel("Preparazione di base").check();
  await addLine(page, 1, "Farina", "500");
  await addLine(page, 2, "Burro", "250");
  await addLine(page, 3, "Zucchero", "200");
  await page.getByRole("button", { name: /Calcolata dalle righe: 950 g/ }).click();
  await expect(page.getByLabel("Resa della dose")).toHaveValue("950");
  await page.getByRole("button", { name: "Crea ricetta" }).click();
  await expect(page.getByRole("heading", { name: "Pasta frolla", exact: true })).toBeVisible();
  await expect(page.getByText("Usata in:")).toBeVisible();

  // ---- la crostata: 400 g di base, una riga q.b., procedimento con grassetto ----
  await page.goto(`/s/${sid}/ricette/nuova`);
  await page.getByLabel("Nome del piatto").fill("Crostata alla confettura");
  await page.getByLabel("Categoria").selectOption({ label: "Dessert" });
  await page.getByLabel("Porzioni di riferimento").fill("8");
  await page.getByRole("combobox", { name: "Ingrediente riga 1" }).fill("Pasta frolla");
  await page.getByRole("option", { name: /Pasta frolla/ }).click();
  const units = page.getByRole("combobox", { name: "Unità", exact: true });
  await expect(units.nth(0)).toHaveValue("dose"); // per le basi l'unità proposta è la dose
  await units.nth(0).selectOption("g");
  await page.getByLabel("Quantità").nth(0).fill("400");
  await page.getByRole("button", { name: "+ Aggiungi ingrediente" }).click();
  await page.getByRole("combobox", { name: "Ingrediente riga 2" }).fill("Sale");
  await page.getByRole("option", { name: "Sale", exact: true }).click();
  await page.getByRole("button", { name: "q.b." }).nth(1).click();
  await expect(page.getByLabel("Indicazione")).toHaveValue("q.b.");

  const proc = page.getByRole("textbox", { name: "Procedimento" });
  await proc.click();
  await page.keyboard.type("Stendere la ");
  await page.keyboard.press("Control+b");
  await page.keyboard.type("frolla");
  await page.keyboard.press("Control+b");
  await page.keyboard.type(" e cuocere.");
  await expect(page.getByRole("button", { name: "Grassetto" })).toHaveAttribute("aria-pressed", "false");
  await page.getByRole("button", { name: "Crea ricetta" }).click();
  await expect(page.getByRole("heading", { name: "Crostata alla confettura", exact: true })).toBeVisible();
  const rid = Number(new URL(page.url()).pathname.split("/").pop());

  // il server ha salvato righe e procedimento sanificato
  const saved = await api.get(`/api/s/${sid}/recipes/${rid}/`);
  const lines = saved.current_version.lines;
  expect(lines[0]).toMatchObject({ sub_recipe_name: "Pasta frolla", unit: "g" });
  expect(Number(lines[0].quantity)).toBe(400);
  expect(lines[1]).toMatchObject({ quantity: null, quantity_note: "q.b." });
  expect(saved.current_version.procedure).toContain("<strong>frolla</strong>");
  expect(saved.current_version.procedure).not.toMatch(/style|class|<div|<span/);

  // la base ora risulta «usata in» la crostata
  const frolla = (await api.get(`/api/s/${sid}/recipes/?is_base=true`))[0];
  expect(frolla.used_in.map((u: { name: string }) => u.name)).toEqual(["Crostata alla confettura"]);

  // ---- foto: carica, si vede, non è pubblica, si sostituisce... ----
  await page.getByLabel("File della foto").setInputFiles({
    name: "crostata.png",
    mimeType: "image/png",
    buffer: tinyPng(),
  });
  const photo = page.getByRole("img", { name: "Foto di Crostata alla confettura" });
  await expect(photo).toBeVisible();
  await expect.poll(() => photo.evaluate((i: HTMLImageElement) => i.naturalWidth)).toBeGreaterThan(0);
  const withPhoto = await api.get(`/api/s/${sid}/recipes/${rid}/`);
  expect(withPhoto.photo_url).toContain(`/api/s/${sid}/recipes/${rid}/photo/`);
  const img = await page.request.get(withPhoto.photo_url);
  expect(img.status()).toBe(200);
  expect(img.headers()["content-type"]).toContain("image/jpeg");
  const anon = await pwRequest.newContext({ baseURL: page.url().split("/s/")[0] });
  expect((await anon.get(withPhoto.photo_url)).status()).not.toBe(200);
  await anon.dispose();

  // ---- il Ricettario: indice, una ricetta per schermata, link alla base ----
  await page.goto(`/s/${sid}/ricette/ricettario?vista=tutte`);
  await expect(page.getByRole("heading", { name: "Ricettario", exact: true })).toBeVisible();
  await page.getByRole("button", { name: /^Crostata alla confettura/ }).click();
  const article = page.getByRole("article", { name: "Crostata alla confettura" });
  await expect(article.getByText("400 g")).toBeVisible();
  await expect(article.getByText("q.b.", { exact: true })).toBeVisible();
  await expect(article.locator("strong", { hasText: "frolla" })).toBeVisible();
  await expect(page.getByText("1 / 2")).toBeVisible();
  await article.getByRole("link", { name: /Pasta frolla/ }).click();
  const base = page.getByRole("article", { name: "Pasta frolla" });
  await expect(base).toBeVisible();
  await expect(base.getByText("950 g")).toBeVisible();
  await expect(base.getByRole("link", { name: "Crostata alla confettura" })).toBeVisible();
  await page.getByRole("button", { name: /^Precedente/ }).click();
  await expect(page.getByRole("article", { name: "Crostata alla confettura" })).toBeVisible();
  await page.getByRole("button", { name: "Indice" }).click();

  // ---- esportazioni: PDF e Word veri ----
  const pdf = await page.request.get(`/api/s/${sid}/recipes/ricettario/?formato=pdf`);
  expect(pdf.status()).toBe(200);
  expect(pdf.headers()["content-type"]).toContain("application/pdf");
  expect((await pdf.body()).subarray(0, 5).toString()).toBe("%PDF-");
  const docx = await page.request.get(`/api/s/${sid}/recipes/ricettario/?formato=docx`);
  expect(docx.status()).toBe(200);
  expect(docx.headers()["content-type"]).toContain("wordprocessingml");
  const docxBytes = await docx.body();
  expect(docxBytes.subarray(0, 2).toString()).toBe("PK");

  const dlWord = page.waitForEvent("download");
  await page.getByRole("button", { name: "Scarica Word" }).click();
  expect((await dlWord).suggestedFilename()).toMatch(/\.docx$/);
  const dlPdf = page.waitForEvent("download");
  await page.getByRole("button", { name: "Scarica PDF" }).click();
  expect((await dlPdf).suggestedFilename()).toMatch(/\.pdf$/);

  // ---- Word esportato e reimportato: nessuna differenza ----
  await page.getByRole("link", { name: /Importa da Word/ }).click();
  await page.getByLabel("File Word").setInputFiles({
    name: "ricettario.docx",
    mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    buffer: docxBytes,
  });
  const wordList = page.getByRole("list", { name: "Ricette da importare" });
  await expect(wordList).toBeVisible();
  await expect(wordList.getByText("Invariata")).toHaveCount(2);
  await expect(page.getByRole("button", { name: "Niente da importare" })).toBeDisabled();

  // ---- CSV fittizio: modello, anteprima, ritocco e importazione ----
  await page.goto(`/s/${sid}/ricette/importa-csv`);
  const tpl = await page.request.get(`/api/s/${sid}/recipes/modello/?tipo=csv`);
  expect(tpl.status()).toBe(200);
  expect((await tpl.text()).replace(/^﻿/, "")).toContain("ricetta;categoria;porzioni");
  const csv =
    "ricetta;categoria;porzioni;base;resa;unita_resa;riga;quantita;unita;netto_lordo;nota;procedimento\r\n" +
    "Biscotti al burro;dessert;20;;;;Farina;300;g;;;Mescolare e cuocere\r\n" +
    "Biscotti al burro;;;;;;Burro;150;g;;;\r\n" +
    "Biscotti al burro;;;;;;Sale;;;;q.b.;\r\n" +
    "Biscotti al burro;;;;;;Pasta frolla;0,5;dose;;;\r\n";
  await page.getByLabel("File CSV").setInputFiles({
    name: "ricette.csv",
    mimeType: "text/csv",
    buffer: Buffer.from("﻿" + csv, "utf-8"),
  });
  const preview = page.getByRole("region", { name: "Anteprima dell'importazione" });
  await expect(preview).toContainText("nulla è ancora salvato");
  await expect(preview.getByText("Nuova", { exact: true })).toBeVisible();
  await expect(preview.getByText("1 q.b.")).toBeVisible();
  await expect(preview.getByText("1 sotto-ricetta")).toBeVisible();
  await preview.getByLabel("Porzioni di «Biscotti al burro»").fill("24");
  await page.getByRole("button", { name: "Importa 1 ricetta" }).click();
  await expect(page.getByText("Importazione completata")).toBeVisible();
  await expect(page.getByRole("link", { name: "Biscotti al burro" })).toBeVisible();

  const all = await api.get(`/api/s/${sid}/recipes/`);
  const biscotti = all.find((r: { name: string }) => r.name === "Biscotti al burro");
  expect(Number(biscotti.current_version.reference_portions)).toBe(24);
  expect(biscotti.current_version.lines).toHaveLength(4);
  expect(
    biscotti.current_version.lines.some(
      (l: { sub_recipe_name: string; unit: string }) => l.sub_recipe_name === "Pasta frolla" && l.unit === "dose",
    ),
  ).toBe(true);
});

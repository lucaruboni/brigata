import { expect, type APIResponse, type BrowserContext, type Page } from "@playwright/test";

export const PASSWORD = "Brigata-E2E-2026!x";

let counter = 0;
export function uniqueEmail(prefix = "qa"): string {
  counter += 1;
  return `${prefix}.${Date.now()}.${counter}.${Math.floor(Math.random() * 1e6)}@example.com`;
}

/** Data ISO (YYYY-MM-DD, ora locale) a `days` giorni da oggi. */
export function isoDate(days: number): string {
  const d = new Date();
  d.setDate(d.getDate() + days);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/** Registrazione dalla UI: finisce sulla home "Benvenuto in Brigata". */
export async function registerViaUi(page: Page, email = uniqueEmail(), name = "Mario Rossi") {
  await page.goto("/registrati");
  await page.getByLabel("Nome e cognome").fill(name);
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Registrati" }).click();
  await expect(page.getByRole("heading", { name: "Benvenuto in Brigata" })).toBeVisible();
  return email;
}

/** Client API che usa la sessione del browser (cookie + CSRF), per preparare i dati dei test. */
export class Api {
  constructor(private page: Page) {}

  private async csrf(): Promise<string> {
    const ctx: BrowserContext = this.page.context();
    let cookie = (await ctx.cookies()).find((c) => c.name === "csrftoken");
    if (!cookie) {
      await this.page.request.get("/api/auth/csrf/");
      cookie = (await ctx.cookies()).find((c) => c.name === "csrftoken");
    }
    return cookie?.value ?? "";
  }

  private async send(method: "post" | "patch" | "put", path: string, data: unknown) {
    const token = await this.csrf();
    const res: APIResponse = await this.page.request[method](path, {
      data,
      headers: { "X-CSRFToken": token },
    });
    const text = await res.text();
    expect(res.ok(), `${method.toUpperCase()} ${path} -> ${res.status()} ${text}`).toBeTruthy();
    return text ? JSON.parse(text) : null;
  }

  post = (path: string, data: unknown = {}) => this.send("post", path, data);
  patch = (path: string, data: unknown) => this.send("patch", path, data);
  put = (path: string, data: unknown) => this.send("put", path, data);
  async get(path: string) {
    const res = await this.page.request.get(path);
    expect(res.ok(), `GET ${path} -> ${res.status()}`).toBeTruthy();
    return res.json();
  }

  /** Registra un utente (sessione nel browser) e crea una struttura; ritorna l'id della struttura. */
  async registerAndCreateStructure(name = "Hotel Belvedere", email = uniqueEmail()) {
    await this.page.request.get("/api/auth/csrf/");
    await this.post("/api/auth/register/", { email, password: PASSWORD, full_name: "Mario Rossi" });
    const s = await this.post("/api/structures/", { name });
    return { sid: s.id as number, email };
  }
}

/** Dati per i test: pepe verde (caso A) con una sola ricetta, servizio da 40 porzioni tra `days` giorni. */
export async function seedFilettoWorld(api: Api, sid: number, opts: { days?: number; covers?: number } = {}) {
  const base = `/api/s/${sid}`;
  const date = isoDate(opts.days ?? 10);
  const supplier = await api.post(`${base}/suppliers/`, {
    name: "Fornitore Seed",
    delivery_weekdays: [],
    order_lead_days: 0,
  });
  const make = async (name: string, size: string, unit: string, price: string) => {
    const ing = await api.post(`${base}/ingredients/`, { name });
    const prod = await api.post(`${base}/products/`, {
      supplier: supplier.id,
      ingredient: ing.id,
      name: `${name} ${size} ${unit}`,
      pack_size: size,
      pack_unit: unit,
      price,
    });
    return { ing, prod };
  };
  const filetto = await make("Filetto di manzo", "1", "kg", "24.00");
  const panna = await make("Panna da cucina", "1", "l", "3.20");
  const recipe = await api.post(`${base}/recipes/`, {
    name: "Filetto al pepe verde",
    category: "secondo",
    reference_portions: "1",
    quantities_approximate: true,
    lines: [
      { ingredient: filetto.ing.id, quantity: "100", unit: "g", basis: "netto", sort: 0 },
      { ingredient: panna.ing.id, quantity: "50", unit: "ml", basis: "netto", sort: 1 },
    ],
  });
  const service = await api.post(`${base}/services/`, {
    date,
    service_type: "cena",
    covers: opts.covers ?? 40,
    planning_mode: "stima",
    margin_percent: "10",
  });
  await api.post(`${base}/services/${service.id}/dishes/`, { course: "secondo", recipe: recipe.id, serving: "tutti" });
  return { date, supplier, filetto, panna, recipe, service };
}

/** Su smartphone Menu / Da ordinare sono due viste a schermo intero; su desktop sono già affiancate. */
export async function openPlanView(page: Page, view: "Menu" | "Da ordinare") {
  const tabs = page.getByRole("navigation", { name: "Sezioni di Pianifica" });
  if (await tabs.isVisible()) {
    // force: su smartphone il layout di Pianifica è più largo dello schermo (BUG UI noto, vedi il test
    // "nessun overflow orizzontale") e le schede fisse risultano coperte; qui interessa il flusso, non il layout.
    await tabs.getByRole("button", { name: view, exact: true }).click({ force: true });
  }
}

export async function selectOption(page: Page, label: string | RegExp, option: string) {
  await page.getByLabel(label).selectOption({ label: option });
}

/** Apre (se chiusa) la riga di un fornitore in «Da ordinare» e ne restituisce il pulsante. */
export async function openSupplier(page: Page, name: string | RegExp) {
  const head = page
    .getByRole("region", { name: "Da ordinare" })
    .getByRole("button", { name })
    .filter({ has: page.locator(".po-name") });
  if ((await head.getAttribute("aria-expanded")) !== "true") await head.click();
  return head;
}

/**
 * WhatsApp finto: la pagina `wa.me` non esce mai dal computer. Restituisce gli indirizzi aperti, per
 * controllare numero e testo.
 */
export async function fakeWhatsApp(context: BrowserContext): Promise<URL[]> {
  const opened: URL[] = [];
  await context.route("https://wa.me/**", async (route) => {
    opened.push(new URL(route.request().url()));
    await route.fulfill({ contentType: "text/html", body: "<title>WhatsApp finto</title>" });
  });
  return opened;
}

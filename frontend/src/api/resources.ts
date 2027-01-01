import { api, buildUrl } from "./client";
import type * as T from "./types";

const S = (sid: number | string, path = "") => `/api/s/${sid}/${path}`;

export const auth = {
  csrf: () => api.get<void>("/api/auth/csrf/"),
  me: () => api.get<T.User>("/api/auth/me/"),
  login: (email: string, password: string) =>
    api.post<{ user: T.User }>("/api/auth/login/", { email, password }),
  config: () =>
    api.get<{ registration_email_confirmation: boolean; trial_login?: boolean }>(
      "/api/auth/config/",
    ),
  /** Accesso di prova: solo se il server lo ha configurato (`config().trial_login`). */
  trialLogin: () => api.post<{ user: T.User }>("/api/auth/trial-login/"),
  /** Con la conferma via email (config) risponde 202 `{detail}` senza utente, uguale per ogni indirizzo. */
  register: (b: { email: string; password?: string; full_name?: string }) =>
    api.post<{ user?: T.User; detail?: string }>("/api/auth/register/", b),
  registerConfirm: (b: { token: string; password: string }) =>
    api.post<{ user: T.User }>("/api/auth/register/confirm/", b),
  logout: () => api.post<void>("/api/auth/logout/"),
  /** Crea il ricettario personale (idempotente: se esiste lo restituisce). */
  createPersonalRicettario: () => api.post<T.StructureRef>("/api/me/ricettario-personale/"),
  passwordReset: (email: string) => api.post<void>("/api/auth/password-reset/", { email }),
  passwordResetConfirm: (b: { uid: string; token: string; new_password: string }) =>
    api.post<void>("/api/auth/password-reset/confirm/", b),
  passwordChange: (b: { old_password: string; new_password: string }) =>
    api.post<void>("/api/auth/password-change/", b),
};

export const structures = {
  list: () => api.get<T.StructureRef[]>("/api/structures/"),
  create: (b: { name: string; timezone?: string; services?: T.ServiceType[] }) =>
    api.post<T.StructureRef>("/api/structures/", b),
  demo: () => api.post<T.StructureRef>("/api/structures/demo/"),
  settings: (sid: number) => api.get<T.Structure>(S(sid, "settings/")),
  updateSettings: (sid: number, b: Partial<T.Structure>) =>
    api.patch<T.Structure>(S(sid, "settings/"), b),
  onboarding: (sid: number) => api.get<T.OnboardingState>(S(sid, "onboarding/")),
  updateOnboarding: (sid: number, b: Partial<T.OnboardingState>) =>
    api.patch<T.OnboardingState>(S(sid, "onboarding/"), b),
  members: (sid: number) => api.get<T.Member[]>(S(sid, "members/")),
  addMember: (sid: number, b: { email: string; role: T.Role }) =>
    api.post<T.Member>(S(sid, "members/"), b),
  updateMember: (sid: number, id: number, b: { role: T.Role }) =>
    api.patch<T.Member>(S(sid, `members/${id}/`), b),
  removeMember: (sid: number, id: number) => api.delete(S(sid, `members/${id}/`)),
  events: (sid: number) => api.get<T.AuditEvent[]>(S(sid, "events/")),
  /** Copia ricette/menu ciclici da un'altra struttura: anteprima (`dry_run`) o conferma. */
  copyFrom: (sid: number, b: T.CopyRequest, idempotencyKey?: string) =>
    api.post<T.CopyPlan>(S(sid, "copy-from/"), b, idempotencyKey ? { idempotencyKey } : undefined),
  exportUrl: (sid: number) => S(sid, "export/"),
};

export const supplierCategories = {
  list: (sid: number) => api.get<T.SupplierCategory[]>(S(sid, "supplier-categories/")),
};

export const suppliers = {
  list: (sid: number) => api.get<T.Supplier[]>(S(sid, "suppliers/")),
  create: (sid: number, b: Partial<T.Supplier>) => api.post<T.Supplier>(S(sid, "suppliers/"), b),
  update: (sid: number, id: number, b: Partial<T.Supplier>) =>
    api.patch<T.Supplier>(S(sid, `suppliers/${id}/`), b),
  remove: (sid: number, id: number) => api.delete(S(sid, `suppliers/${id}/`)),
};

export const ingredients = {
  list: (sid: number, q?: string) => api.get<T.Ingredient[]>(S(sid, "ingredients/"), { q }),
  create: (sid: number, b: Partial<T.Ingredient>) =>
    api.post<T.Ingredient>(S(sid, "ingredients/"), b),
  update: (sid: number, id: number, b: Partial<T.Ingredient>) =>
    api.patch<T.Ingredient>(S(sid, `ingredients/${id}/`), b),
  duplicates: (sid: number, name: string) =>
    api.get<T.Duplicate[]>(S(sid, "ingredients/duplicates/"), { name }),
  fromCatalog: (sid: number, code: string) =>
    api.post<T.Ingredient>(S(sid, "ingredients/from-catalog/"), { code }),
};

export const catalog = {
  search: (q: string, signal?: AbortSignal) =>
    api.get<T.CatalogEntry[]>("/api/catalog/", { q }, signal),
};

export const products = {
  list: (sid: number, p?: { supplier?: number; ingredient?: number; q?: string }) =>
    api.get<T.Product[]>(S(sid, "products/"), p),
  create: (sid: number, b: Partial<T.Product>) => api.post<T.Product>(S(sid, "products/"), b),
  update: (sid: number, id: number, b: Partial<T.Product>) =>
    api.patch<T.Product>(S(sid, `products/${id}/`), b),
  remove: (sid: number, id: number) => api.delete(S(sid, `products/${id}/`)),
  /** `supplier` facoltativo: senza, ogni riga indica il fornitore nella colonna «fornitore». */
  importCsv: (sid: number, file: File, supplier: number | null, dryRun: boolean) => {
    const f = new FormData();
    f.append("file", file);
    if (supplier != null) f.append("supplier", String(supplier));
    return api.upload<T.CsvImportResult>(
      S(sid, "products/import-csv/"),
      f,
      dryRun ? { dry_run: 1 } : undefined,
    );
  },
  /** Modello da compilare: CSV per Excel (con i fornitori) o foglio PDF da stampare. */
  templateUrl: (sid: number, tipo: "csv" | "pdf") => S(sid, `products/modello/?tipo=${tipo}`),
};

export const recipes = {
  list: (sid: number, p?: { is_base?: boolean; q?: string }) =>
    api.get<T.Recipe[]>(S(sid, "recipes/"), {
      is_base: p?.is_base === undefined ? undefined : p.is_base ? 1 : 0,
      q: p?.q,
    }),
  get: (sid: number, id: number) => api.get<T.Recipe>(S(sid, `recipes/${id}/`)),
  create: (
    sid: number,
    b: {
      name: string;
      category: T.Course;
      is_base?: boolean;
      portions_per_tray?: number | null;
      tray_label?: string;
      menu_marks?: string;
    } & T.RecipeVersionInput,
  ) => api.post<T.Recipe>(S(sid, "recipes/"), b),
  update: (
    sid: number,
    id: number,
    b: Partial<
      Pick<
        T.Recipe,
        | "name"
        | "category"
        | "active"
        | "is_base"
        | "portions_per_tray"
        | "tray_label"
        | "menu_marks"
      >
    >,
  ) => api.patch<T.Recipe>(S(sid, `recipes/${id}/`), b),
  versions: (sid: number, id: number) =>
    api.get<T.RecipeVersion[]>(S(sid, `recipes/${id}/versions/`)),
  newVersion: (sid: number, id: number, b: T.RecipeVersionInput) =>
    api.post<{ recipe: T.Recipe; updated_service_dishes: number }>(
      S(sid, `recipes/${id}/versions/`),
      b,
    ),
  /** Foto: l'immagine si legge con `<img src>` (stessa origine, cookie di sessione). */
  photoUrl: (sid: number, id: number) => S(sid, `recipes/${id}/photo/`),
  uploadPhoto: (sid: number, id: number, file: File, onProgress?: (fraction: number) => void) => {
    const f = new FormData();
    f.append("file", file);
    return api.uploadProgress<T.Recipe>(S(sid, `recipes/${id}/photo/`), f, {
      method: "PUT",
      onProgress,
    });
  },
  removePhoto: (sid: number, id: number) => api.delete(S(sid, `recipes/${id}/photo/`)),
  /** Ricettario intero o una selezione (`ids`): Word o PDF. */
  exportUrl: (sid: number, formato: "pdf" | "docx", ids?: number[]) =>
    buildUrl(S(sid, "recipes/ricettario/"), {
      formato,
      ids: ids?.length ? ids.join(",") : undefined,
    }),
  /** Modello CSV (Excel) o foglio PDF da stampare. */
  templateUrl: (sid: number, tipo: "csv" | "pdf") => S(sid, `recipes/modello/?tipo=${tipo}`),
  /** Anteprima (`dryRun`) o conferma dell'importazione; `overrides` = modifiche fatte nell'anteprima. */
  importFile: (
    sid: number,
    kind: "docx" | "csv",
    file: File,
    opts: {
      dryRun: boolean;
      overrides?: Record<string, T.RecipeImportOverride>;
      onProgress?: (fraction: number) => void;
      signal?: AbortSignal;
    },
  ) => {
    const f = new FormData();
    f.append("file", file);
    if (!opts.dryRun && opts.overrides && Object.keys(opts.overrides).length > 0)
      f.append("overrides", JSON.stringify(opts.overrides));
    return api.uploadProgress<T.RecipeImportResult>(S(sid, `recipes/import-${kind}/`), f, {
      method: "POST",
      params: opts.dryRun ? { dry_run: 1 } : undefined,
      onProgress: opts.onProgress,
      signal: opts.signal,
    });
  },
};

export const cycles = {
  list: (sid: number) => api.get<T.MenuCycle[]>(S(sid, "cycles/")),
  create: (sid: number, b: Partial<T.MenuCycle>) => api.post<T.MenuCycle>(S(sid, "cycles/"), b),
  update: (sid: number, id: number, b: Partial<T.MenuCycle>) =>
    api.patch<T.MenuCycle>(S(sid, `cycles/${id}/`), b),
  remove: (sid: number, id: number) => api.delete(S(sid, `cycles/${id}/`)),
  updateDish: (sid: number, id: number, dishId: number, b: Partial<T.CycleDish>) =>
    api.patch<T.CycleDish>(S(sid, `cycles/${id}/dishes/${dishId}/`), b),
  addDish: (sid: number, id: number, b: Partial<T.CycleDish>) =>
    api.post<T.CycleDish>(S(sid, `cycles/${id}/dishes/`), b),
  removeDish: (sid: number, id: number, dishId: number) =>
    api.delete(S(sid, `cycles/${id}/dishes/${dishId}/`)),
  bulkDishes: (
    sid: number,
    id: number,
    b: {
      dishes: T.CycleDishInput[];
      replace?: { day_index: number; service_type: T.ServiceType }[];
    },
  ) => api.post<{ created: number; deleted: number }>(S(sid, `cycles/${id}/dishes/bulk/`), b),
  putCourses: (sid: number, id: number, b: T.CycleCourse[]) =>
    api.put<T.CycleCourse[]>(S(sid, `cycles/${id}/courses/`), b),
  /** Giorno del ciclo (1..N) che cade in una data. */
  dayFor: (sid: number, id: number, date: string) =>
    api.get<{ day_index: number }>(S(sid, `cycles/${id}/day-for/`), { date }),
  apply: (
    sid: number,
    id: number,
    b: {
      date_from: string;
      date_to: string;
      service_types?: T.ServiceType[];
      overwrite: "skip" | "replace_unmodified";
    },
  ) =>
    api.post<{
      created: number;
      replaced: number;
      skipped: { date: string; service_type: string; reason: string }[];
    }>(S(sid, `cycles/${id}/apply/`), b),
};

export const services = {
  list: (sid: number, date_from: string, date_to: string) =>
    api.get<T.Service[]>(S(sid, "services/"), { date_from, date_to }),
  create: (sid: number, b: Partial<T.Service>) => api.post<T.Service>(S(sid, "services/"), b),
  update: (sid: number, id: number, b: Partial<T.Service> & { row_version?: number }) =>
    api.patch<T.Service>(S(sid, `services/${id}/`), b),
  addDish: (
    sid: number,
    id: number,
    b: {
      course: T.Course;
      recipe: number;
      serving: T.Serving;
      recipe_version?: number;
      share_percent?: string | null;
      confirmed_portions?: number | null;
      min_portions?: number | null;
      station?: string;
      notes?: string;
      sort?: number;
    },
  ) => api.post<T.ServiceDish>(S(sid, `services/${id}/dishes/`), b),
  /** `recipe` cambia piatto in una sola chiamata (posizione, percentuale, modo e porzioni restano). */
  updateDish: (
    sid: number,
    id: number,
    dishId: number,
    b: Partial<Omit<T.ServiceDish, "recipe">> & { recipe?: number },
  ) => api.patch<T.ServiceDish>(S(sid, `services/${id}/dishes/${dishId}/`), b),
  removeDish: (sid: number, id: number, dishId: number) =>
    api.delete(S(sid, `services/${id}/dishes/${dishId}/`)),
  putCourses: (sid: number, id: number, b: T.ServiceCourse[]) =>
    api.put<T.ServiceCourse[]>(S(sid, `services/${id}/courses/`), b),
  duplicate: (sid: number, id: number, b: { to_date: string; service_type?: T.ServiceType }) =>
    api.post<T.Service>(S(sid, `services/${id}/duplicate/`), b),
  duplicateDay: (sid: number, b: { from_date: string; to_date: string }) =>
    api.post<unknown>(S(sid, "services/duplicate-day/"), b),
  portions: (sid: number, id: number) =>
    api.get<T.ServicePortions>(S(sid, `services/${id}/portions/`)),
};

export const stock = {
  latest: (sid: number) => api.get<T.StockCount[]>(S(sid, "stock-counts/latest/")),
  overview: (sid: number) => api.get<T.StockOverviewItem[]>(S(sid, "stock-counts/overview/")),
  create: (sid: number, b: { ingredient: number; quantity: string; unit: T.Unit; note?: string }) =>
    api.post<T.StockCount>(S(sid, "stock-counts/"), b),
};

export const plan = {
  get: (sid: number, date_from: string, date_to: string, supplier?: number) =>
    api.get<T.PlanResult>(S(sid, "plan/"), { date_from, date_to, supplier }),
  generateOrders: (sid: number, b: T.GenerateOrdersBody, idempotencyKey: string) =>
    api.post<T.GenerateOrdersResult>(S(sid, "plan/generate-orders/"), b, { idempotencyKey }),
  /** Anteprima delle bozze con scelte ed esclusioni del wizard: non scrive nulla. */
  preview: (sid: number, b: T.GenerateOrdersBody) =>
    api.post<T.PlanResult>(S(sid, "plan/preview/"), b),
  /** Cosa comprare nel periodo, senza fornitori; `exclude` = ingredienti già scartati dal wizard. */
  shoppingList: (sid: number, date_from: string, date_to: string) =>
    api.get<T.ShoppingList>(S(sid, "plan/shopping-list/"), { date_from, date_to }),
  shoppingText: (sid: number, date_from: string, date_to: string, exclude: number[] = []) =>
    api.get<{ text: string }>(S(sid, "plan/shopping-list/text/"), {
      date_from,
      date_to,
      exclude: exclude.join(","),
    }),
  shoppingPdfUrl: (sid: number, date_from: string, date_to: string, exclude: number[] = []) =>
    buildUrl(S(sid, "plan/shopping-list/pdf/"), { date_from, date_to, exclude: exclude.join(",") }),
  /** Scheda «Produzione buffet» del giorno (serve l'opzione «Banchi e teglie»). */
  buffetSheet: (sid: number, date: string, service_type?: string) =>
    api.get<T.BuffetSheet>(S(sid, "plan/buffet-sheet/"), { date, service_type }),
  buffetSheetPdfUrl: (sid: number, date: string, service_type?: string) =>
    S(sid, "plan/buffet-sheet/pdf/") +
    "?" +
    new URLSearchParams({ date, ...(service_type ? { service_type } : {}) }).toString(),
  /** Menu del giorno per gli ospiti (anteprima JSON). */
  menu: (sid: number, dal: string, al: string, servizi?: string) =>
    api.get<T.DailyMenu>(S(sid, "plan/menu-del-giorno/"), { dal, al, servizi }),
  menuPdfUrl: (sid: number, dal: string, al: string, servizi?: string) =>
    S(sid, "plan/menu-del-giorno/") +
    "?" +
    new URLSearchParams({ dal, al, formato: "pdf", ...(servizi ? { servizi } : {}) }).toString(),
  /** Riepilogo interno «Da ordinare» (PDF a tabella, per fornitore): non è un ordine. */
  pdfUrl: (sid: number, date_from: string, date_to: string, supplier?: number) =>
    S(sid, "plan/pdf/") +
    "?" +
    new URLSearchParams({
      date_from,
      date_to,
      ...(supplier ? { supplier: String(supplier) } : {}),
    }).toString(),
};

export const orders = {
  list: (
    sid: number,
    p?: {
      status?: string;
      supplier?: number;
      date_from?: string;
      date_to?: string;
      /** Id separati da virgola (max 300): gli ordini che non esistono più mancano dalla risposta. */
      ids?: string;
    },
  ) => api.get<T.Order[]>(S(sid, "orders/"), p),
  get: (sid: number, id: number) => api.get<T.Order>(S(sid, `orders/${id}/`)),
  context: (sid: number, id: number) => api.get<T.OrderContext>(S(sid, `orders/${id}/context/`)),
  create: (
    sid: number,
    b: { supplier: number; delivery_date: string; send_date?: string; notes?: string },
    key: string,
  ) => api.post<T.Order>(S(sid, "orders/"), b, { idempotencyKey: key }),
  update: (
    sid: number,
    id: number,
    b: Partial<Pick<T.Order, "send_date" | "delivery_date" | "notes">>,
  ) => api.patch<T.Order>(S(sid, `orders/${id}/`), b),
  addLine: (
    sid: number,
    id: number,
    b: { product?: number | null; description?: string; packs: string; notes?: string },
  ) => api.post<T.OrderLine>(S(sid, `orders/${id}/lines/`), b),
  updateLine: (sid: number, id: number, lineId: number, b: { packs?: string; notes?: string }) =>
    api.patch<T.OrderLine>(S(sid, `orders/${id}/lines/${lineId}/`), b),
  removeLine: (sid: number, id: number, lineId: number) =>
    api.delete(S(sid, `orders/${id}/lines/${lineId}/`)),
  transition: (
    sid: number,
    id: number,
    b: {
      to: "confermato" | "inviato" | "bozza" | "annullato";
      sent_note?: string;
      row_version: number;
    },
  ) => api.post<T.Order>(S(sid, `orders/${id}/transition/`), b),
  /** Stessa transizione su tutte le consegne di un fornitore: o tutte o nessuna. */
  transitionMany: (
    sid: number,
    b: {
      to: "confermato" | "inviato" | "bozza";
      orders: { id: number; row_version: number }[];
      sent_note?: string;
      /** Toglie le righe a zero prima di confermare; un ordine tutto a zero resta in bozza (`skipped`). */
      drop_zero_lines?: boolean;
    },
  ) => api.post<{ orders: T.Order[]; skipped: number[] }>(S(sid, "orders/transition/"), b),
  /** Messaggio per il fornitore (WhatsApp) con tutte le sue consegne, senza prezzi. */
  message: (sid: number, ids: number[]) =>
    api.get<{ text: string; supplier: number }>(S(sid, "orders/message/"), { ids: ids.join(",") }),
  receive: (
    sid: number,
    id: number,
    b: {
      received_at: string;
      note: string;
      lines: { order_line: number; packs_received: string }[];
    },
    key: string,
  ) => api.post<T.Order>(S(sid, `orders/${id}/receipts/`), b, { idempotencyKey: key }),
  diff: (sid: number, id: number) => api.get<T.OrderDiff>(S(sid, `orders/${id}/diff/`)),
  text: (sid: number, id: number) => api.get<{ text: string }>(S(sid, `orders/${id}/text/`)),
  csvUrl: (sid: number, id: number) => S(sid, `orders/${id}/export.csv`),
  printUrl: (sid: number, id: number) => S(sid, `orders/${id}/print/`),
  /** PDF per il fornitore (senza prezzi) di un ordine. */
  pdfUrl: (sid: number, id: number) => S(sid, `orders/${id}/pdf/`),
  /** Un solo PDF, una pagina per ordine: per `ids` oppure per filtri (max 50 ordini). */
  pdfBatchUrl: (
    sid: number,
    q: {
      ids?: number[];
      date_from?: string;
      date_to?: string;
      supplier?: number;
      status?: string;
    },
  ) =>
    buildUrl(S(sid, "orders/pdf/"), {
      ids: q.ids?.length ? q.ids.join(",") : undefined,
      date_from: q.date_from,
      date_to: q.date_to,
      supplier: q.supplier,
      status: q.status,
    }),
};

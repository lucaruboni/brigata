// Tipi del contratto API (docs/api-contratto.md). I decimali sono SEMPRE stringhe.
export type Dec = string;
export type Role = "admin" | "chef" | "operatore";
export type ServiceType = "colazione" | "pranzo" | "cena";
export type PlanningMode = "confermato" | "stima" | "misto" | "solo_buffet";
/** Come è servito un piatto: scelta fra alternative, a tutti i partecipanti o a buffet (ognuno si serve). */
export type Serving = "alternativa" | "tutti" | "buffet";
export type Course = "antipasto" | "primo" | "secondo" | "contorno" | "dessert" | "altro";
export type Unit = "g" | "kg" | "ml" | "l" | "pz";
export type PriceBasis = "unita" | "kg" | "l" | "pz";

export type StructureKind = "albergo" | "personale";
export interface StructureRef {
  id: number;
  name: string;
  is_demo: boolean;
  /** `personale` = ricettario personale dello chef (solo ricette, ingredienti, menu ciclici). */
  kind?: StructureKind;
}
export interface Membership {
  structure: StructureRef;
  role: Role;
}
export interface User {
  id: number;
  email: string;
  full_name: string;
  memberships: Membership[];
  /** Il ricettario personale dello chef, se già creato. */
  personal_structure?: { id: number; name: string } | null;
}

export interface Structure {
  id: number;
  name: string;
  timezone: string;
  language: string;
  services: ServiceType[];
  usual_covers: Partial<Record<ServiceType, number>>;
  default_margin_percent: Dec;
  default_planning_mode: PlanningMode;
  covers_known_when: string;
  guests_choose_in_advance: string;
  quantities_confirmed_when: string;
  /** Opzioni buffet della struttura (docs/calcolo-fabbisogni.md §1-bis). */
  buffet_min_display: boolean;
  buffet_learn_leftovers: boolean;
  buffet_trays: boolean;
  buffet_grams_per_head: boolean;
  /** Menu stampato per gli ospiti: testi scelti dalla struttura. */
  menu_title: string;
  menu_alternatives_title: string;
  menu_footer: string;
  is_demo: boolean;
  row_version: number;
}

/** Interruttori buffet della struttura (§1-bis): ognuno attiva dei campi in più. */
export type BuffetOptions = Pick<
  Structure,
  "buffet_min_display" | "buffet_learn_leftovers" | "buffet_trays" | "buffet_grams_per_head"
>;

export interface OnboardingState {
  path: "rapido" | "completo" | null;
  current_step: number;
  completed_steps: number[];
  data: Record<string, unknown>;
  completed: boolean;
}

export interface Member {
  id: number;
  email: string;
  role: Role;
  full_name?: string;
}

export interface SupplierCategory {
  id: number;
  name: string;
  sort: number;
}
export interface Supplier {
  id: number;
  name: string;
  categories: number[];
  contact_name: string;
  phone: string;
  /** Numero a cui mandare gli ordini, se diverso dal telefono. */
  whatsapp: string;
  email: string;
  notes: string;
  delivery_weekdays: number[];
  order_lead_days: number;
  order_cutoff_time: string | null;
  min_order_amount: Dec | null;
  min_order_notes: string;
  active: boolean;
  row_version: number;
}

export interface Product {
  id: number;
  ingredient: number | null;
  supplier: number;
  name: string;
  code: string;
  purchase_unit_label: string;
  pack_size: Dec;
  pack_unit: Unit;
  usable_pack_size: Dec | null;
  order_multiple: Dec;
  price: Dec | null;
  price_basis: PriceBasis;
  price_date: string | null;
  yield_percent: Dec | null;
  notes: string;
  active: boolean;
  row_version: number;
  display_name?: string;
  supplier_name?: string;
  ingredient_name?: string;
}

export interface Ingredient {
  id: number;
  name: string;
  category: number | null;
  synonyms: string[];
  default_yield_percent: Dec;
  grams_per_piece: Dec | null;
  ml_per_piece: Dec | null;
  density_g_per_ml: Dec | null;
  preferred_product: number | null;
  catalog_code: string;
  notes: string;
  active: boolean;
  row_version: number;
  products?: Product[];
  has_supplier?: boolean;
  possible_duplicates?: Duplicate[];
}
export interface Duplicate {
  id: number;
  name: string;
  reason: string;
}
export interface CatalogEntry {
  code: string;
  name: string;
  category: string;
  synonyms: string[];
  default_unit: string;
}
export interface CsvImportRow {
  row: number;
  status: "ok" | "errore";
  supplier?: string;
  supplier_new?: boolean;
  ingredient?: string;
  ingredient_new?: boolean;
  product_name?: string;
  pack_size?: string;
  pack_unit?: string;
  message?: string;
}
export interface CsvImportResult {
  created: number;
  ingredients_created: number;
  suppliers_created: number;
  errors: { row: number; message: string }[];
  rows: CsvImportRow[];
}

/** Unità di una riga ricetta: «dose» solo per le righe che usano una preparazione di base. */
export type LineUnit = Unit | "dose";
export interface RecipeLine {
  id?: number;
  /** Esattamente uno tra `ingredient` e `sub_recipe`. */
  ingredient: number | null;
  ingredient_name?: string;
  sub_recipe?: number | null;
  sub_recipe_name?: string;
  /** `null` ammesso solo con `quantity_note` (es. «q.b.»): riga non quantificata. */
  quantity: Dec | null;
  quantity_note?: string;
  unit: LineUnit;
  basis: "netto" | "lordo";
  note: string;
  sort?: number;
}
export interface YieldValue {
  quantity: Dec;
  unit: Unit;
}
export interface RecipeVersion {
  id: number;
  number: number;
  reference_portions: Dec;
  quantities_approximate: boolean;
  /** Procedimento in HTML ristretto (p, br, strong, em, u, ul, ol, li, h3). */
  procedure: string;
  /** Resa dichiarata della dose (per le preparazioni di base). */
  yield_quantity?: Dec | null;
  yield_unit?: Unit | null;
  /** Resa calcolata dalle righe (sola lettura). */
  yield_computed?: YieldValue | null;
  yield_is_computed?: boolean;
  /** Provenienza scritta dal sistema (es. «Copiata da «Hotel» il 14/12/2026»); sola lettura. */
  note?: string;
  created_at: string;
  lines: RecipeLine[];
}
export interface RecipeRef {
  id: number;
  name: string;
}
export interface Recipe {
  id: number;
  name: string;
  category: Course;
  active: boolean;
  /** «Preparazione di base»: si può usare come sotto-ricetta. */
  is_base?: boolean;
  /** Buffet: porzioni per teglia e come si chiama («GN 1/1»). */
  portions_per_tray?: number | null;
  tray_label?: string;
  /** Segni accanto al nome nel menu stampato (es. «*», «V»): li sceglie lo chef. */
  menu_marks?: string;
  photo_url?: string | null;
  photo_updated_at?: string | null;
  /** Ricette che la usano come base. */
  used_in?: RecipeRef[];
  row_version: number;
  current_version: RecipeVersion;
}
export interface RecipeVersionInput {
  reference_portions: Dec;
  quantities_approximate: boolean;
  procedure: string;
  yield_quantity?: Dec | null;
  yield_unit?: Unit | null;
  lines: Omit<RecipeLine, "id" | "ingredient_name" | "sub_recipe_name">[];
  apply_to_future?: boolean;
}

// ---- Importazione ricette (Word / CSV) ----
export type ImportLineStatus =
  "ok" | "new_ingredient" | "catalog" | "not_quantified" | "sub_recipe" | "unparsed";
export interface RecipeImportLine {
  text: string;
  status: ImportLineStatus;
  ingredient?: string | null;
  quantity?: Dec | null;
  unit?: string | null;
  quantity_note?: string;
  sub_recipe?: string | null;
  message?: string;
}
/** Differenze di una ricetta aggiornata (conteggi o elenchi, a seconda del server). */
export interface RecipeImportDiff {
  lines_added?: number | string[];
  lines_removed?: number | string[];
  lines_changed?: number | unknown[];
  yield_changed?: boolean;
  /** Teglie (porzioni per teglia o etichetta) cambiate dal CSV. */
  tray_changed?: boolean;
  procedure_changed?: boolean;
  portions?: { from: Dec | number | null; to: Dec | number | null } | null;
  [k: string]: unknown;
}
export interface RecipeImportItem {
  key: string;
  title: string;
  action: "create" | "update" | "unchanged" | "skip" | "error";
  is_base: boolean;
  portions: number | Dec;
  /** text | estimated | base | document | csv | default */
  portions_source?: string;
  /** Es. «stimate dal peso». */
  portions_note?: string;
  quantities_approximate?: boolean;
  /** Solo CSV: porzioni per teglia e nome della teglia indicati nel file (null/vuoto = non indicati). */
  portions_per_tray?: number | null;
  tray_label?: string;
  warnings?: string[];
  /** Per le basi proposte: il titolo della ricetta che le ha originate. */
  proposed_for?: string | null;
  photo: boolean;
  lines: RecipeImportLine[];
  procedure_preview?: string;
  diff?: RecipeImportDiff | null;
  recipe_id?: number | null;
}
export interface RecipeImportResult {
  dry_run?: boolean;
  mode?: "brigata" | "libero" | "misto";
  skipped_sections?: number;
  created: number;
  updated: number;
  unchanged: number;
  ingredients_created: number;
  bases_created: number;
  errors: { recipe?: string; message: string }[];
  recipes: RecipeImportItem[];
}
export interface RecipeImportOverride {
  title?: string;
  portions?: number;
  is_base?: boolean;
  skip?: boolean;
}

export type CycleKind = "giornaliero" | "settimanale" | "8" | "15" | "personalizzato";
export interface CycleDish {
  id: number;
  day_index: number;
  service_type: ServiceType;
  course: Course;
  recipe: number;
  recipe_name: string;
  serving: Serving;
  share_percent: Dec | null;
  min_portions: number | null;
  station: string;
  sort: number;
}
export interface CycleCourse {
  id?: number;
  day_index: number;
  service_type: ServiceType;
  course: Course;
  participation_percent: Dec;
  grams_per_head?: Dec | null;
}
/** Una riga di POST cycles/{id}/dishes/bulk/. */
export interface CycleDishInput {
  day_index: number;
  service_type: ServiceType;
  course: Course;
  recipe: number;
  serving?: Serving;
  share_percent?: Dec | null;
  min_portions?: number | null;
  station?: string;
  sort?: number;
}
export interface MenuCycle {
  id: number;
  name: string;
  kind: CycleKind;
  length_days: number;
  start_date: string;
  notes: string;
  active: boolean;
  row_version: number;
  dishes: CycleDish[];
  courses: CycleCourse[];
}

export interface ServiceCourse {
  course: Course;
  participation_percent: Dec;
  /** Buffet «grammi a testa»: grammi della portata per partecipante (vuoto = si usa la quota). */
  grams_per_head?: Dec | null;
}
export interface ServiceDish {
  id: number;
  course: Course;
  recipe: number;
  recipe_name: string;
  recipe_version: number;
  recipe_version_number: number;
  latest_version_number: number;
  serving: Serving;
  share_percent: Dec | null;
  confirmed_portions: number | null;
  min_portions: number | null;
  station: string;
  /** Porzioni avanzate a fine servizio (opzione «Avanzi e quota proposta»). */
  leftover_portions: Dec | null;
  notes: string;
  sort: number;
}
export interface Service {
  id: number;
  date: string;
  service_type: ServiceType;
  covers: number | null;
  covers_confirmed: boolean;
  planning_mode: PlanningMode;
  margin_percent: Dec | null;
  effective_margin_percent: Dec;
  cycle: number | null;
  cycle_day: number | null;
  is_exception: boolean;
  notes: string;
  row_version: number;
  courses: ServiceCourse[];
  dishes: ServiceDish[];
}

export interface StockCount {
  id: number;
  ingredient: number;
  ingredient_name: string;
  quantity: Dec;
  unit: Unit;
  counted_at: string;
  note: string;
}

/** Contesto di lettura di una riga d'ordine (GET orders/{id}/context/): non cambia le quantità. */
export interface OrderLineContext {
  order_line: number;
  /** null = scorta sconosciuta (mai contata), diverso da 0. */
  stock: { quantity: Dec; unit: Unit; counted_at: string } | null;
  last_order: { order: number; status: OrderStatus; delivery_date: string; packs: Dec } | null;
  /** null per le righe senza prodotto. */
  last_4_weeks: { packs: Dec; orders: number } | null;
  incoming: { packs: Dec; orders: number } | null;
}
export interface OrderContext {
  lines: OrderLineContext[];
}

/** Una riga del magazzino: ultimo conteggio (null = scorta sconosciuta) e quantità in arrivo. */
export interface StockOverviewItem {
  ingredient: number;
  ingredient_name: string;
  category: number | null;
  category_name: string;
  count: { id: number; quantity: Dec; unit: Unit; counted_at: string } | null;
  incoming: {
    order_id: number;
    supplier_name: string;
    delivery_date: string;
    unit: string;
    quantity: Dec;
  }[];
}

// ---- Piano / fabbisogni ----
export type DishStatus = "misto" | "confermato" | "stimato" | "mancante";
export interface PlanDish {
  dish_id: number;
  recipe_name: string;
  course: Course;
  serving: Serving;
  confirmed_portions: number | null;
  estimated_portions: number | null;
  base_portions: number | null;
  planned_portions: number | null;
  margin_percent: Dec | null;
  status: DishStatus;
  /** Formula delle porzioni dei piatti a buffet («Buffet: 80 partecipanti × 50% = 40 porzioni, …»); vuota per gli altri. */
  explanation?: string;
  /** Quota proposta dagli avanzi (solo suggerimento) e servizi su cui si basa. */
  suggested_share_percent?: Dec | null;
  suggestion_basis?: SuggestionSample[];
  warnings: (string | PlanWarning)[];
}
export interface SuggestionSample {
  date: string;
  planned: number;
  leftover: Dec;
  participants: number;
}
/** GET plan/buffet-sheet/ */
export interface BuffetSheetDish {
  dish_id: number;
  recipe_name: string;
  course: Course;
  portions: number;
  portions_per_tray: number | null;
  tray_label: string;
  trays: number | null;
  weight_g: string | null;
  explanation: string;
}
export interface BuffetSheet {
  date: string;
  structure: string;
  services: {
    service_id: number;
    service_type: ServiceType;
    covers: number | null;
    stations: { station: string; dishes: BuffetSheetDish[] }[];
    total_weight_g: string | null;
    weight_complete: boolean;
    warnings: PlanWarning[];
  }[];
}
export interface PlanServiceInfo {
  service_id: number;
  date: string;
  service_type: ServiceType;
  margin_percent?: Dec | null;
  participants?: Partial<Record<Course, number | null>>;
  dishes: PlanDish[];
  warnings: (string | PlanWarning)[];
}
/** GET services/{id}/portions/ */
export interface ServicePortions {
  service_id: number;
  margin_percent: Dec | null;
  participants: Partial<Record<Course, number | null>>;
  dishes: PlanDish[];
  warnings: (string | PlanWarning)[];
}
export interface PlanWarning {
  code: string;
  message: string;
}
export interface PlanSource {
  service_id: number;
  date: string;
  service_type: ServiceType;
  dish_id: number;
  recipe_name: string;
  recipe_version: number;
  quantity_per_portion: Dec;
  line_unit: string;
  base_portions: number;
  planned_portions: number;
  net_before_margin: Dec;
  net: Dec;
  basis: "netto" | "lordo";
  yield_percent: Dec;
  gross: Dec;
  source_unit?: string;
  gross_in_plan_unit?: Dec;
  /** Preparazioni di base attraversate, dalla ricetta madre verso l'ingrediente (vuoto se la riga è diretta). */
  via?: PlanViaStep[];
  /** «Crostata → Pasta frolla → Burro» (null per le righe dirette). */
  path?: string | null;
  /** Formula delle porzioni se il piatto è a buffet; vuota negli altri casi. */
  portions_note?: string;
}
export interface PlanViaStep {
  recipe_id?: number;
  recipe_name: string;
  /** Quantità della riga sotto-ricetta e unità («400 g», «1 dose»). */
  quantity?: Dec | null;
  unit?: string;
  /** Fattore applicato alle righe della base (es. 0,5 dose). */
  factor?: Dec;
}
export interface PlanSupply {
  kind: string; // es. "ricezione" | "arrivo"
  quantity?: Dec;
  [k: string]: unknown;
}
export interface PlanSlot {
  delivery_date: string;
  send_date: string;
  deadline_passed: boolean;
  services: unknown[];
  need: Dec;
  covered_by_stock_and_arrivals: Dec;
  to_buy: Dec | null;
  packs: Dec | null;
  order_quantity: Dec | null;
  excess: Dec | null;
  estimated_cost: Dec | null;
  start_balance?: Dec | null;
  supplies?: Dec | null;
  other_need?: Dec | null;
}
export interface PlanItem {
  ingredient_id: number;
  ingredient_name: string;
  unit: string;
  product: {
    id: number;
    display_name: string;
    supplier_id: number;
    supplier_name: string;
    purchase_unit_label?: string;
    pack_size?: Dec;
    pack_unit?: string;
  } | null;
  net_before_margin: Dec;
  net: Dec;
  gross: Dec;
  yield_percent: Dec;
  stock: { known: boolean; quantity?: Dec | null; counted_at?: string | null };
  arrivals: { order_id: number; delivery_date: string; quantity: Dec }[];
  slots: PlanSlot[];
  to_buy: Dec | null;
  packs: Dec | null;
  excess: Dec | null;
  order_quantity?: Dec | null;
  supplies?: PlanSupply[];
  estimated_cost: Dec | null;
  orderable: boolean;
  sources: PlanSource[];
  warnings: PlanWarning[];
}
export interface PlanDelivery {
  delivery_date: string;
  send_date: string;
  deadline_passed: boolean;
  lines: number;
  estimated_cost: Dec | null;
  cost_complete: boolean;
}
export interface PlanSupplier {
  supplier_id: number;
  supplier_name: string;
  deliveries: PlanDelivery[];
}
export interface PlanResult {
  date_from: string;
  date_to: string;
  generated_at: string;
  services: PlanServiceInfo[];
  items: PlanItem[];
  suppliers: PlanSupplier[];
  totals?: {
    estimated_cost: Dec | null;
    cost_complete: boolean;
    items: number;
    not_orderable: number;
  };
  warnings: (string | PlanWarning)[];
}

// ---- Ordini ----
export type OrderStatus =
  "bozza" | "confermato" | "inviato" | "ricevuto_parziale" | "ricevuto" | "annullato";
export interface OrderLine {
  id: number;
  product: number | null;
  ingredient: number | null;
  description: string;
  packs: Dec;
  calculated_packs: Dec | null;
  manual_override: boolean;
  is_manual_line: boolean;
  purchase_unit_label: string;
  pack_size: Dec | null;
  pack_unit: string;
  unit_price: Dec | null;
  price_basis: string;
  line_total: Dec | null;
  notes: string;
  calc_detail: unknown;
  received_packs: Dec;
}
export interface Order {
  id: number;
  supplier: number;
  supplier_name: string;
  status: OrderStatus;
  send_date: string | null;
  delivery_date: string;
  notes: string;
  generated: boolean;
  covers_from: string | null;
  covers_to: string | null;
  confirmed_at: string | null;
  sent_at: string | null;
  sent_note: string;
  row_version: number;
  lines: OrderLine[];
  estimated_total: Dec | null;
  total_complete: boolean;
  deadline_passed: boolean;
  warnings: (string | PlanWarning)[];
}
export interface OrderDiff {
  available: boolean;
  reason?: string;
  computed_at?: string;
  has_differences: boolean;
  lines: {
    description: string;
    ordered_packs: Dec;
    current_need_packs: Dec;
    difference: Dec;
    purchase_unit_label: string;
    status: "uguale" | "in_aumento" | "in_diminuzione";
  }[];
}
/** Corpo di `generate-orders/` e `preview/` (wizard «Prepara gli ordini»): scelte «per questo giro». */
export interface GenerateOrdersBody {
  date_from: string;
  date_to: string;
  supplier?: number;
  choices?: { ingredient: number; product: number }[];
  exclude?: number[];
  remember_choices?: boolean;
}

// ---- Lista della spesa (senza fornitori) ----
export interface ShoppingCandidate {
  product_id: number;
  supplier_id: number;
  supplier_name: string;
  display_name: string;
  pack_size: Dec;
  pack_unit: Unit;
  usable_pack_size: Dec | null;
  purchase_unit_label: string;
  price: Dec | null;
  price_basis: PriceBasis;
  price_date: string | null;
  preferred: boolean;
  unit_compatible: boolean;
  packs: Dec | null;
  order_quantity: Dec | null;
  quantity_unit: string;
  excess: Dec | null;
  /** Resa del prodotto (o dell'ingrediente): quantità e costo del candidato la usano. */
  yield_percent: Dec;
  /** `null` = non calcolabile (mai 0). */
  estimated_cost: Dec | null;
  /** Prezzo per kg, l o pezzo utilizzabile: serve solo a confrontare confezioni diverse. */
  comparable_price: Dec | null;
  comparable_unit: string | null;
  next_delivery?: { date: string; send_date: string };
  warnings: { code: string; message: string }[];
}
export interface ShoppingItem {
  ingredient_id: number;
  ingredient_name: string;
  category: string;
  unit: string;
  to_buy: Dec;
  gross: Dec;
  stock: { known: boolean; quantity: Dec | null; counted_at: string | null };
  arrivals: Dec | null;
  dishes: { recipe_name: string; dates: string[] }[];
  candidates: ShoppingCandidate[];
}
export interface ShoppingNotOrderable {
  ingredient_id: number;
  ingredient_name: string;
  category: string;
  unit: string | null;
  to_buy: Dec | null;
  code: "no_product" | "incompatible_units";
  reason: string;
}
export interface ShoppingList {
  date_from: string;
  date_to: string;
  generated_at: string;
  coverage: {
    services: number;
    without_covers: number;
    without_dishes: number;
    /** Piatti nel periodo che non portano nessun ingrediente nel calcolo. */
    recipes_without_ingredients: { recipe_id: number; recipe_name: string }[];
  };
  covered_count: number;
  items: ShoppingItem[];
  not_orderable: ShoppingNotOrderable[];
  warnings: (string | PlanWarning)[];
}

/** Quantità scritta a mano che la generazione ha tolto o lasciato senza un fabbisogno. */
export interface HandLine {
  order: number;
  supplier: number;
  supplier_name: string;
  delivery_date: string;
  ingredient: number | null;
  description: string;
  packs: Dec;
  purchase_unit_label: string;
}
export interface GenerateOrdersResult {
  orders: Order[];
  created: number;
  updated: number;
  /** Tolte perché si è scelto un altro prodotto o escluso l'ingrediente. */
  removed: HandLine[];
  /** Rimaste in una bozza, ma i menu non le chiedono più. */
  leftovers: HandLine[];
}
export interface AuditEvent {
  id: number;
  user_email: string;
  action: string;
  entity_type: string;
  entity_id: string;
  summary: string;
  created_at: string;
}

// ---- Copia fra strutture (ricettario personale ↔ albergo) ----
export type CopyAction = "copia" | "usa_esistente" | "nuova_versione";
export type CopyMatchedBy = "catalogo" | "nome" | "sinonimo";
export interface CopyRecipeRow {
  source_id: number;
  name: string;
  action: CopyAction;
  /** Nella destinazione esiste già una ricetta con lo stesso nome. */
  conflict: boolean;
  target_id: number | null;
  target_name: string;
  is_base: boolean;
  added_as_dependency: boolean;
}
export interface CopyPlan {
  dry_run: boolean;
  source: number;
  recipes: CopyRecipeRow[];
  cycles: { source_id: number; name: string; target_id: number | null; target_name: string }[];
  ingredients: {
    matched: number;
    created: { name: string; matched_by: null }[];
    matched_list: { name: string; target_name: string; matched_by: CopyMatchedBy }[];
  };
  photos: number;
  warnings: string[];
  totals: { recipes_created: number; versions_added: number; cycles: number };
}
export interface CopyRequest {
  source: number;
  recipes?: number[];
  cycles?: number[];
  conflicts?: Record<string, CopyAction>;
  dry_run?: boolean;
}

/** Menu del giorno da stampare (`plan/menu-del-giorno/`): solo nomi, segni dello chef e testi della struttura. */
export interface MenuDish {
  name: string;
  marks: string;
}
export interface MenuService {
  service_type: ServiceType;
  label: string;
  buffet: MenuDish[];
  courses: { course: Course; label: string; dishes: MenuDish[] }[];
  alternatives: MenuDish[];
}
export interface MenuDay {
  date: string;
  date_long: string;
  /** Impaginazione calcolata dal server (la stessa del PDF): tutto il giorno su una pagina o una pagina per servizio. */
  layout?: { split: "day" | "service"; font_pt: number };
  services: MenuService[];
}
export interface DailyMenu {
  title: string;
  alternatives_title: string;
  buffet_title: string;
  footer: string;
  date_from: string;
  date_to: string;
  /** Caratteri che il PDF non stampa come scritti (emoji, lettere fuori dal font): il browser li stampa comunque. */
  unsupported_chars?: string[];
  days: MenuDay[];
}

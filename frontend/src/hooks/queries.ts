import { useQuery } from "@tanstack/react-query";
import {
  cycles,
  ingredients,
  orders,
  products,
  recipes,
  structures,
  supplierCategories,
  suppliers,
  stock,
} from "../api/resources";

/** Chiavi delle query: tutte sotto ["s", sid, ...] così si invalidano per struttura. */
export const keys = {
  settings: (sid: number) => ["s", sid, "settings"] as const,
  onboarding: (sid: number) => ["s", sid, "onboarding"] as const,
  members: (sid: number) => ["s", sid, "members"] as const,
  suppliers: (sid: number) => ["s", sid, "suppliers"] as const,
  supplierCategories: (sid: number) => ["s", sid, "supplier-categories"] as const,
  ingredients: (sid: number, q = "") => ["s", sid, "ingredients", q] as const,
  products: (sid: number, p: object = {}) => ["s", sid, "products", p] as const,
  recipes: (sid: number) => ["s", sid, "recipes"] as const,
  recipeVersions: (sid: number, id: number) => ["s", sid, "recipes", id, "versions"] as const,
  cycles: (sid: number) => ["s", sid, "cycles"] as const,
  services: (sid: number, a: string, b: string) => ["s", sid, "services", a, b] as const,
  servicesAll: (sid: number) => ["s", sid, "services"] as const,
  plan: (sid: number, a: string, b: string, supplier?: number) =>
    ["s", sid, "plan", a, b, supplier ?? null] as const,
  planAll: (sid: number) => ["s", sid, "plan"] as const,
  orders: (sid: number, p: object = {}) => ["s", sid, "orders", "list", p] as const,
  order: (sid: number, id: number) => ["s", sid, "orders", "detail", id] as const,
  orderContext: (sid: number, id: number) => ["s", sid, "orders", "detail", id, "context"] as const,
  ordersAll: (sid: number) => ["s", sid, "orders"] as const,
  stock: (sid: number) => ["s", sid, "stock"] as const,
};

export const useSettings = (sid: number) =>
  useQuery({ queryKey: keys.settings(sid), queryFn: () => structures.settings(sid) });
export const useSuppliers = (sid: number) =>
  useQuery({ queryKey: keys.suppliers(sid), queryFn: () => suppliers.list(sid) });
export const useSupplierCategories = (sid: number) =>
  useQuery({
    queryKey: keys.supplierCategories(sid),
    queryFn: () => supplierCategories.list(sid),
    staleTime: 5 * 60_000,
  });
export const useIngredients = (sid: number, q = "") =>
  useQuery({
    queryKey: keys.ingredients(sid, q),
    queryFn: () => ingredients.list(sid, q || undefined),
  });
export const useProducts = (
  sid: number,
  p: { supplier?: number; ingredient?: number; q?: string } = {},
  enabled = true,
) => useQuery({ queryKey: keys.products(sid, p), queryFn: () => products.list(sid, p), enabled });
export const useRecipes = (sid: number) =>
  useQuery({ queryKey: keys.recipes(sid), queryFn: () => recipes.list(sid) });
export const useCycles = (sid: number) =>
  useQuery({ queryKey: keys.cycles(sid), queryFn: () => cycles.list(sid) });
export const useOrders = (
  sid: number,
  p: { status?: string; supplier?: number; date_from?: string; date_to?: string } = {},
  enabled = true,
) => useQuery({ queryKey: keys.orders(sid, p), queryFn: () => orders.list(sid, p), enabled });
export const useStockOverview = (sid: number) =>
  useQuery({ queryKey: [...keys.stock(sid), "overview"], queryFn: () => stock.overview(sid) });
export const useStockLatest = (sid: number) =>
  useQuery({ queryKey: keys.stock(sid), queryFn: () => stock.latest(sid) });

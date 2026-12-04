// Online-store plan: the data a generated shop is made of.
// A store is a first-class part of a SitePlan (like sections), written
// by the model as JSON, cleaned here, converted by plan-to-spec into
// spec.store, and rendered by the backend store sections + js/store.js.
// Prices are canonical integer cents inside the repo; the model writes
// price strings ("$24.50") and cleanStore parses them, so a model that
// writes "$24.50" never becomes 2450.5 cents of float drift.
import { cleanImage, type PlanImage } from "./site-images";

export interface StoreVariant {
  /** e.g. "Size" — the option group name. */
  name: string;
  /** e.g. ["S", "M", "L"] — 2-8 options. */
  options: string[];
}

export interface StoreProduct {
  /** URL slug, derived from the name. */
  id: string;
  name: string;
  description: string;
  /** Integer cents, e.g. 2450 for $24.50. */
  priceCents: number;
  /** Was-price in cents, only when genuinely higher than priceCents. */
  compareAtCents: number | null;
  collectionId: string;
  variants: StoreVariant[];
  /** Short flag from the brief/demo facts only ("Bestseller", "New"). */
  badge: string | null;
  /** Plain description of the photo this product needs; never a URL. */
  imageQuery: string | null;
  /** Real photo with credit, set only by the server. */
  image?: PlanImage | null;
  featured: boolean;
}

export interface StoreCollection {
  id: string;
  label: string;
  description: string;
}

export interface StorePlan {
  /** ISO currency code, e.g. "USD". */
  currency: string;
  /** Announcement-bar line, or null for no bar. */
  announcement: string | null;
  /** Shipping info, from the facts or the honest generic fallback. */
  shippingNote: string;
  /** Returns info, from the facts or the honest generic fallback. */
  returnsNote: string;
  collections: StoreCollection[];
  /** 4-8 products. */
  products: StoreProduct[];
  /** The featured product's id (hero + home grid lead). */
  featuredId: string | null;
}

export const STORE_MAX_PRODUCTS = 8;
export const STORE_MIN_PRODUCTS = 4;
export const STORE_MAX_COLLECTIONS = 4;

const str = (v: unknown, max: number) =>
  typeof v === "string" ? v.replace(/<[^>]*>/g, "").replace(/\s+/g, " ").trim().slice(0, max) : "";
const slug = (s: string) =>
  s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 48) || "product";

/** "$24.50" / "24.50" / "$24" -> cents, or null when it is not a price. */
export function parsePriceToCents(raw: unknown): number | null {
  if (typeof raw === "number" && Number.isFinite(raw) && raw > 0) return Math.round(raw * 100);
  if (typeof raw !== "string") return null;
  const m = /([$€£¥]?)\s*([\d,]+(?:\.\d{1,2})?)/.exec(raw.trim());
  if (!m) return null;
  const value = Number(m[2]!.replace(/,/g, ""));
  if (!Number.isFinite(value) || value <= 0) return null;
  return Math.round(value * 100);
}

export function formatMoney(cents: number, currency = "USD"): string {
  try {
    return new Intl.NumberFormat("en-US", { style: "currency", currency }).format(cents / 100);
  } catch {
    return `$${(cents / 100).toFixed(2)}`;
  }
}

/** Cart math, pure and shared by the Studio preview, the tests and the
 *  built site's store.js (which mirrors these rules — the Playwright
 *  store exercise proves the two agree). Shipping is never charged in
 *  the front-end checkout: the total is the product subtotal, and the
 *  confirmation says plainly that shipping is confirmed by the owner
 *  afterwards and no payment is taken now. */
export interface CartLine {
  productId: string;
  /** "Size:M|Colour:Terracotta" — "" when the product has no variants. */
  variantKey: string;
  qty: number;
}
export interface CartTotals {
  lines: number;
  count: number;
  subtotalCents: number;
  totalCents: number;
}
export function cartTotals(lines: CartLine[], products: StoreProduct[]): CartTotals {
  const byId = new Map(products.map((p) => [p.id, p]));
  let count = 0;
  let subtotal = 0;
  for (const line of lines) {
    const p = byId.get(line.productId);
    if (!p || line.qty <= 0) continue;
    count += line.qty;
    subtotal += p.priceCents * line.qty;
  }
  return { lines: lines.length, count, subtotalCents: subtotal, totalCents: subtotal };
}

/** "Size:M|Colour:Terracotta" from a {Size: "M"} selection, in the
 *  product's own variant order. */
export function variantKeyFor(product: StoreProduct, selected: Record<string, string>): string {
  return product.variants
    .map((v) => `${v.name}:${selected[v.name] ?? v.options[0] ?? ""}`)
    .filter((s) => !s.endsWith(":"))
    .join("|");
}

export function variantLabel(key: string): string {
  return key.split("|").map((part) => part.split(":").slice(1).join(": ")).filter(Boolean).join(", ");
}

function cleanVariants(raw: unknown): StoreVariant[] {
  if (!Array.isArray(raw)) return [];
  const out: StoreVariant[] = [];
  for (const v of raw.slice(0, 2)) {
    if (!v || typeof v !== "object") continue;
    const o = v as Record<string, unknown>;
    const name = str(o.name, 30);
    const options = (Array.isArray(o.options) ? o.options : [])
      .filter((x): x is string => typeof x === "string")
      .map((x) => x.replace(/<[^>]*>/g, "").trim().slice(0, 30))
      .filter(Boolean)
      .slice(0, 8);
    if (name && options.length >= 2) out.push({ name, options });
  }
  return out;
}

/** Structural clean only: a product without a name, a price or a
 *  description is dropped, never repaired. Price provenance (facts vs
 *  demo) is checkPlan's job, like menu prices. */
export function cleanStore(raw: unknown): StorePlan | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const collections: StoreCollection[] = [];
  const seenCollections = new Set<string>();
  for (const c of Array.isArray(r.collections) ? r.collections.slice(0, STORE_MAX_COLLECTIONS) : []) {
    if (!c || typeof c !== "object") continue;
    const o = c as Record<string, unknown>;
    const label = str(o.label, 60);
    if (!label) continue;
    const id = slug(str(o.id, 60) || label);
    if (seenCollections.has(id)) continue;
    seenCollections.add(id);
    collections.push({ id, label, description: str(o.description, 200) });
  }
  if (!collections.length) collections.push({ id: "all", label: "All products", description: "" });
  const products: StoreProduct[] = [];
  const seenProducts = new Set<string>();
  for (const p of Array.isArray(r.products) ? r.products.slice(0, STORE_MAX_PRODUCTS) : []) {
    if (!p || typeof p !== "object") continue;
    const o = p as Record<string, unknown>;
    const name = str(o.name, 120);
    const description = str(o.description, 320);
    const priceCents = parsePriceToCents(o.priceCents ?? o.price);
    if (!name || !description || priceCents === null) continue;
    const id = slug(str(o.id, 60) || name);
    if (seenProducts.has(id)) continue;
    seenProducts.add(id);
    const compareRaw = parsePriceToCents(o.compareAtCents ?? o.compareAt);
    const compareAtCents = compareRaw !== null && compareRaw > priceCents ? compareRaw : null;
    const collectionId = collections.some((c) => c.id === str(o.collectionId, 60))
      ? str(o.collectionId, 60)
      : collections[0]!.id;
    products.push({
      id,
      name,
      description,
      priceCents,
      compareAtCents,
      collectionId,
      variants: cleanVariants(o.variants),
      badge: str(o.badge, 30) || null,
      imageQuery: str(o.imageQuery, 120) || null,
      image: cleanImage(o.image),
      featured: o.featured === true,
    });
  }
  if (products.length < STORE_MIN_PRODUCTS) return null;
  const featured = products.find((p) => p.featured) ?? products[0]!;
  featured.featured = true;
  const featuredId = str(r.featuredId, 60);
  return {
    currency: /^[A-Z]{3}$/.test(str(r.currency, 3).toUpperCase()) ? str(r.currency, 3).toUpperCase() : "USD",
    announcement: str(r.announcement, 140) || null,
    shippingNote: str(r.shippingNote, 300),
    returnsNote: str(r.returnsNote, 300),
    collections,
    products,
    featuredId: products.some((p) => p.id === featuredId) ? featuredId : featured.id,
  };
}

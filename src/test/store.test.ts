// Online-store generator: price parsing, cart math, cleanStore, the
// plan → spec → built-site path for the Fern & Field golden store, and
// the validation that keeps an unpriced or unphotographed product out
// of a shipped store.
import { describe, expect, it } from "vitest";
import { buildSite } from "../../backend/src/site/build.js";
import { checkPlan } from "../lib/site-validate";
import { sampleStoreRequest } from "../lib/website-request";
import { planToSpec } from "../lib/plan-to-spec";
import {
  cartTotals,
  cleanStore,
  formatMoney,
  parsePriceToCents,
  variantKeyFor,
  variantLabel,
  type StorePlan,
  type StoreProduct,
} from "../lib/store";
import { buildStoreGoldenPlan } from "./eval/golden";

const FAKE_JPEG = Buffer.from("fake-jpeg-bytes");
const PROJECT_ID = "00000000-0000-4000-8000-000000000001";

// Model-shaped product input: price strings, optional badge /
// variants / compare-at — the shape cleanStore actually receives.
type RawProduct = {
  name: string; price: string; description: string; collectionId: string; imageQuery: string;
  badge?: string; featured?: boolean; variants?: Array<{ name: string; options: string[] }>; compareAt?: string;
};

const rawStore = (): { currency: string; announcement: string; shippingNote: string; returnsNote: string; collections: Array<{ id: string; label: string; description: string }>; products: RawProduct[]; featuredId: string } => ({
  currency: "USD",
  announcement: "Free local pickup in Lyons",
  shippingNote: "Free local pickup in Lyons.",
  returnsNote: "Tell the shop if a plant arrives damaged.",
  collections: [
    { id: "indoor-plants", label: "Indoor plants", description: "Plants that survive." },
    { id: "pots-care", label: "Pots & care", description: "Pots and food." },
  ],
  products: [
    { name: "Monstera deliciosa", price: "$28", description: "Big split leaves.", collectionId: "indoor-plants", badge: "Bestseller", featured: true, imageQuery: "monstera deliciosa plant in pot", variants: [{ name: "Pot", options: ["Ceramic", "Terracotta"] }] },
    { name: "Snake plant", price: "$22", description: "Nearly unkillable.", collectionId: "indoor-plants", imageQuery: "snake plant in pot" },
    { name: "Pothos", price: "$16", description: "Trails nicely.", collectionId: "indoor-plants", imageQuery: "pothos trailing plant in pot" },
    { name: "Calathea", price: "$26", description: "Patterned leaves.", collectionId: "indoor-plants", imageQuery: "calathea plant with patterned leaves" },
  ],
  featuredId: "monstera-deliciosa",
});

const product = (over: Partial<StoreProduct> = {}): StoreProduct => ({
  id: "monstera-deliciosa",
  name: "Monstera deliciosa",
  description: "Big split leaves.",
  priceCents: 2800,
  compareAtCents: null,
  collectionId: "indoor-plants",
  variants: [],
  badge: null,
  imageQuery: "monstera deliciosa plant in pot",
  featured: true,
  ...over,
});

describe("store prices", () => {
  it("parses model price strings to integer cents, never floats", () => {
    expect(parsePriceToCents("$24.50")).toBe(2450);
    expect(parsePriceToCents("24.50")).toBe(2450);
    expect(parsePriceToCents("$24")).toBe(2400);
    expect(parsePriceToCents(24.5)).toBe(2450);
    expect(parsePriceToCents("$1,299.99")).toBe(129999);
    expect(parsePriceToCents("free")).toBeNull();
    expect(parsePriceToCents("$0")).toBeNull();
    expect(parsePriceToCents("")).toBeNull();
    expect(parsePriceToCents(null)).toBeNull();
  });

  it("formats cents back to money", () => {
    expect(formatMoney(2450)).toBe("$24.50");
    expect(formatMoney(2800)).toBe("$28.00");
    expect(formatMoney(0)).toBe("$0.00");
  });
});

describe("store cart math", () => {
  it("totals the product subtotal only — shipping is never charged at checkout", () => {
    const products = [product(), product({ id: "snake-plant", name: "Snake plant", priceCents: 2200 })];
    const totals = cartTotals(
      [
        { productId: "monstera-deliciosa", variantKey: "", qty: 2 },
        { productId: "snake-plant", variantKey: "", qty: 1 },
      ],
      products,
    );
    expect(totals).toEqual({ lines: 2, count: 3, subtotalCents: 7800, totalCents: 7800 });
  });

  it("skips unknown products and zero quantities", () => {
    const totals = cartTotals(
      [
        { productId: "nope", variantKey: "", qty: 3 },
        { productId: "monstera-deliciosa", variantKey: "", qty: 0 },
      ],
      [product()],
    );
    expect(totals).toEqual({ lines: 2, count: 0, subtotalCents: 0, totalCents: 0 });
  });

  it("builds variant keys in the product's own variant order and labels them", () => {
    const p = product({ variants: [{ name: "Size", options: ["S", "M"] }, { name: "Colour", options: ["Green", "Terracotta"] }] });
    expect(variantKeyFor(p, { Colour: "Terracotta", Size: "M" })).toBe("Size:M|Colour:Terracotta");
    expect(variantLabel("Size:M|Colour:Terracotta")).toBe("M, Terracotta");
    expect(variantKeyFor(product(), {})).toBe("");
  });
});

describe("cleanStore", () => {
  it("cleans a model-shaped store: cents, slugs, featured, collections", () => {
    const store = cleanStore(rawStore())!;
    expect(store.products).toHaveLength(4);
    expect(store.products[0]!.priceCents).toBe(2800);
    expect(store.products[0]!.id).toBe("monstera-deliciosa");
    expect(store.featuredId).toBe("monstera-deliciosa");
    expect(store.collections).toHaveLength(2);
    expect(store.currency).toBe("USD");
    expect(store.announcement).toBe("Free local pickup in Lyons");
  });

  it("drops products without a name, price or description, and caps at 8", () => {
    const raw = rawStore();
    raw.products.push(
      { name: "No price", price: "", description: "Has no price.", collectionId: "indoor-plants", imageQuery: "plant" } as never,
      { name: "", price: "$9", description: "Has no name.", collectionId: "indoor-plants", imageQuery: "plant" } as never,
      { name: "No description", price: "$9", description: "", collectionId: "indoor-plants", imageQuery: "plant" } as never,
    );
    expect(cleanStore(raw)!.products).toHaveLength(4);
  });

  it("returns null when fewer than 4 sellable products remain", () => {
    const raw = rawStore();
    raw.products = raw.products.slice(0, 2);
    expect(cleanStore(raw)).toBeNull();
  });

  it("keeps a compare-at price only when it is genuinely higher", () => {
    const raw = rawStore();
    raw.products[0] = { ...raw.products[0]!, compareAt: "$35" };
    raw.products[1] = { ...raw.products[1]!, compareAt: "$22" };
    const store = cleanStore(raw)!;
    expect(store.products[0]!.compareAtCents).toBe(3500);
    expect(store.products[1]!.compareAtCents).toBeNull();
  });

  it("falls back to the first collection for an unknown collection id", () => {
    const raw = rawStore();
    raw.products[0] = { ...raw.products[0]!, collectionId: "nope" };
    expect(cleanStore(raw)!.products[0]!.collectionId).toBe("indoor-plants");
  });
});

describe("store validation", () => {
  it("flags a sell goal with no store, and passes the Fern & Field golden", () => {
    const req = sampleStoreRequest();
    const noStore = checkPlan(
      { businessName: "Fern & Field Plant Shop", tagline: "Plants", accent: "green", seo: { title: "Fern & Field", description: "Plants." }, pages: [{ key: "home", label: "Home", sections: [{ type: "hero", title: "Plants", body: "Plants.", items: [], cta: "Shop plants" }] }] } as never,
      req,
    );
    expect(noStore.issues.join(" ")).toMatch(/store/i);
    const golden = buildStoreGoldenPlan(req);
    expect(checkPlan(golden, req).issues).toEqual([]);
  });
});

describe("store plan → spec → built site", () => {
  it("converts the golden store to a spec with shop, collection, product and checkout pages", () => {
    const req = sampleStoreRequest();
    const { spec, images } = planToSpec(buildStoreGoldenPlan(req), PROJECT_ID);
    const store = spec.store as StorePlan | undefined;
    expect(store).toBeDefined();
    expect(store!.products).toHaveLength(8);
    expect(store!.featuredId).toBe("monstera-deliciosa");
    const keys = (spec.pages as Array<{ slug: string }>).map((p) => p.slug);
    expect(keys).toContain("shop");
    expect(keys).toContain("collection-indoor-plants");
    expect(keys).toContain("collection-pots-care");
    expect(keys).toContain("product-monstera-deliciosa");
    expect(keys).toContain("checkout");
    expect(images.length).toBeGreaterThanOrEqual(8);
  });

  it("builds the store: catalog, product pages, checkout, store.js with localStorage and the honest note", async () => {
    const req = sampleStoreRequest();
    const plan = buildStoreGoldenPlan(req);
    const { spec, images } = planToSpec(plan, PROJECT_ID);
    const { files } = await buildSite(
      spec,
      images.map((img) => ({ ...img, source: "url", _buffer: FAKE_JPEG })),
      { siteKey: PROJECT_ID },
    );
    for (const key of ["shop.html", "product-monstera-deliciosa.html", "product-snake-plant.html", "checkout.html", "js/store.js"]) {
      expect(files[key], `${key} missing`).toBeDefined();
    }
    const shop = String(files["shop.html"]);
    expect(shop).toContain("data-store-search");
    expect(shop).toContain("Monstera deliciosa");
    expect(shop).toContain("$28.00");
    expect(shop).toContain("Free local pickup in Lyons");
    const checkout = String(files["checkout.html"]);
    expect(checkout).toMatch(/no payment is taken/i);
    expect(checkout).toContain("store-checkout-form");
    const storeJs = String(files["js/store.js"]);
    expect(storeJs).toContain("localStorage");
    expect(storeJs).toContain("forge-store-");
    expect(storeJs).toContain("addEventListener");
  });

  it("lists Shop exactly once in the nav when the plan already has a shop page", () => {
    // Live failure (2026-12-03): the converter spliced a Shop link
    // after Home even though the plan's own shop page already put one
    // in the nav — the built site read "Home Shop About Shop Contact".
    const req = sampleStoreRequest();
    const { spec } = planToSpec(buildStoreGoldenPlan(req), PROJECT_ID);
    const home = (spec.pages as Array<{ slug: string; sections: Array<{ type: string; content?: { links?: Array<{ href: string }> } }> }>).find((p) => p.slug === "index")!;
    const nav = home.sections.find((s) => s.type === "nav")!;
    const shopLinks = (nav.content?.links ?? []).filter((l) => l.href === "shop.html");
    expect(shopLinks).toHaveLength(1);
  });
});

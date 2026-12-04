// The built store's JavaScript, executed for real: catalog search /
// filter / sort, cart quantity steppers, checkout. These behaviours
// shipped broken while every static test passed — search/filter did
// nothing (`.product-card { display:flex }` beat the `hidden`
// attribute), drawer quantity clicks threw (a local `lineKey` shadowed
// the `lineKey()` helper), and the product-page stepper read
// `data-delta` while its buttons carried `data-qty-delta` (live
// 2026-12-03, found by exercising the built store in a browser).
// This file loads the built HTML into jsdom and clicks things.
import { describe, expect, it } from "vitest";
import { JSDOM } from "jsdom";
import { buildSite } from "../../backend/src/site/build.js";
import { planToSpec } from "../lib/plan-to-spec";
import { buildStoreGoldenPlan } from "./eval/golden";
import { sampleStoreRequest } from "../lib/website-request";

const PROJECT_ID = "00000000-0000-4000-8000-000000000001";
const FAKE_JPEG = Buffer.from("fake-jpeg-bytes");

async function buildStoreFiles() {
  const req = sampleStoreRequest();
  const plan = buildStoreGoldenPlan(req);
  const { spec, images } = planToSpec(plan, PROJECT_ID);
  const { files } = await buildSite(
    spec,
    images.map((img) => ({ ...img, source: "url", _buffer: FAKE_JPEG })),
    { siteKey: PROJECT_ID },
  );
  return files as Record<string, string | Buffer>;
}

function loadPage(html: string, storeJs: string, seedCart?: string) {
  const dom = new JSDOM(html, { url: "http://localhost/", runScripts: "outside-only" });
  const { window } = dom;
  if (seedCart) window.localStorage.setItem(`forge-store-${PROJECT_ID}`, seedCart);
  window.eval(storeJs);
  return { window, document: window.document };
}

const cartLine = (id: string, qty: number, variantKey = "") =>
  JSON.stringify([{ id, variantKey, variantLabel: "", qty }]);

describe("built store.js — catalog", () => {
  it("search narrows the grid to matching products", async () => {
    const files = await buildStoreFiles();
    const { document } = loadPage(String(files["shop.html"]), String(files["js/store.js"]));
    const input = document.querySelector<HTMLInputElement>("[data-store-search]")!;
    input.value = "snake";
    input.dispatchEvent(new document.defaultView!.Event("input", { bubbles: true }));
    const cards = [...document.querySelectorAll<HTMLElement>(".product-card")];
    expect(cards.filter((c) => !c.hidden)).toHaveLength(1);
    expect(cards.find((c) => !c.hidden)?.getAttribute("data-name")).toMatch(/snake/i);
    // And the CSS half of the fix: hidden cards must actually hide —
    // .product-card sets display:flex, which beats the UA [hidden] rule.
    expect(String(files["css/site.css"])).toContain("[hidden] { display: none !important; }");
  });

  it("collection and price filters narrow the grid, sort reorders it", async () => {
    const files = await buildStoreFiles();
    const { document, window } = loadPage(String(files["shop.html"]), String(files["js/store.js"]));
    const change = (sel: string, value: string) => {
      const el = document.querySelector<HTMLSelectElement>(sel)!;
      el.value = value;
      el.dispatchEvent(new window.Event("change", { bubbles: true }));
    };
    const visible = () => [...document.querySelectorAll<HTMLElement>(".product-card")].filter((c) => !c.hidden);
    change("[data-store-filter-collection]", "pots-care");
    expect(visible()).toHaveLength(3);
    change("[data-store-filter-collection]", "");
    change("[data-store-filter-price]", "under-25");
    expect(visible()).toHaveLength(5);
    change("[data-store-filter-price]", "");
    change("[data-store-sort]", "price-asc");
    expect(visible()[0]?.getAttribute("data-name")).toMatch(/plant food/i);
    change("[data-store-sort]", "name");
    expect(visible()[0]?.getAttribute("data-name")).toMatch(/calathea/i);
  });

  it("no results shows the empty message", async () => {
    const files = await buildStoreFiles();
    const { document } = loadPage(String(files["shop.html"]), String(files["js/store.js"]));
    const input = document.querySelector<HTMLInputElement>("[data-store-search]")!;
    input.value = "zzz-no-such-plant";
    input.dispatchEvent(new document.defaultView!.Event("input", { bubbles: true }));
    const noResults = document.querySelector<HTMLElement>("[data-store-no-results]")!;
    expect(noResults.hidden).toBe(false);
  });
});

describe("built store.js — cart quantity steppers", () => {
  it("product-page stepper changes the quantity before adding", async () => {
    const files = await buildStoreFiles();
    const { document } = loadPage(String(files["product-snake-plant.html"]), String(files["js/store.js"]));
    const plus = document.querySelector<HTMLButtonElement>('.store-qty[data-delta="1"]')!;
    plus.click();
    expect((document.querySelector(".store-qty-input") as HTMLInputElement).value).toBe("2");
    document.querySelector<HTMLButtonElement>(".store-add")!.click();
    expect(document.querySelector("[data-cart-count]")!.textContent).toBe("2");
  });

  it("drawer steppers change quantities and totals, remove clears the line", async () => {
    const files = await buildStoreFiles();
    const seed = JSON.stringify([
      { id: "monstera-deliciosa", variantKey: "", variantLabel: "", qty: 1 },
      { id: "snake-plant", variantKey: "", variantLabel: "", qty: 1 },
    ]);
    const { document, window } = loadPage(String(files["shop.html"]), String(files["js/store.js"]), seed);
    (document.querySelector("[data-cart-open]") as HTMLElement).click();
    const total = () => document.querySelector("[data-cart-total]")!.textContent;
    expect(total()).toBe("$50.00");
    const drawerPlus = [...document.querySelectorAll<HTMLButtonElement>('[data-cart-items] .store-qty[data-delta="1"]')];
    drawerPlus[drawerPlus.length - 1]!.click();
    expect(total()).toBe("$72.00");
    const drawerMinus = [...document.querySelectorAll<HTMLButtonElement>('[data-cart-items] .store-qty[data-delta="-1"]')];
    drawerMinus[drawerMinus.length - 1]!.click();
    expect(total()).toBe("$50.00");
    (document.querySelector('[data-cart-items] .store-remove') as HTMLElement).click();
    expect(total()).toBe("$22.00");
    expect(document.querySelector("[data-cart-count]")!.textContent).toBe("1");
    void window;
  });
});

describe("built store.js — checkout", () => {
  it("fills the form, places the order, shows a confirmation with an order number and clears the cart", async () => {
    const files = await buildStoreFiles();
    const { document, window } = loadPage(
      String(files["checkout.html"]),
      String(files["js/store.js"]),
      cartLine("snake-plant", 2),
    );
    expect(document.querySelector("[data-checkout-total]")!.textContent).toBe("$44.00");
    const set = (id: string, value: string) => {
      const el = document.getElementById(id) as HTMLInputElement;
      el.value = value;
      el.dispatchEvent(new window.Event("input", { bubbles: true }));
    };
    set("store-checkout-form-customerName", "Test Shopper");
    set("store-checkout-form-customerEmail", "test@example.com");
    set("store-checkout-form-customerAddress", "1 Main St");
    set("store-checkout-form-customerCity", "Lyons");
    set("store-checkout-form-customerPostcode", "80540");
    const form = document.getElementById("store-checkout-form") as HTMLFormElement;
    form.dispatchEvent(new window.Event("submit", { bubbles: true, cancelable: true }));
    const confirmation = document.querySelector<HTMLElement>("[data-checkout-confirmation]")!;
    expect(confirmation.hidden).toBe(false);
    expect(document.querySelector("[data-order-number]")!.textContent).toMatch(/^FF-[A-Z0-9]{6}$/);
    expect(document.getElementById("store-checkout-form-success")!.hidden).toBe(false);
    expect(document.querySelector("[data-cart-count]")!.textContent).toBe("0");
  });
});

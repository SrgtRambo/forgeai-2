// Studio preview for a generated store: the owner browses the
// catalog, opens a product, uses the cart and reaches checkout inside
// the preview — the same flows the built site ships, driven by the
// same cart math (src/lib/store.ts). The checkout is honest here
// too: it takes no payment, and says so on the form and the
// confirmation, exactly like the built site.
import { useEffect, useMemo, useState } from "react";
import { ShoppingCart, X } from "lucide-react";
import {
  cartTotals,
  formatMoney,
  variantKeyFor,
  variantLabel,
  type CartLine,
  type StoreProduct,
} from "@/lib/store";
import type { SitePlan } from "@/lib/site-plan";

export type StoreView =
  | { page: "catalog" }
  | { page: "product"; productId: string }
  | { page: "checkout" }
  | { page: "confirmation"; orderNumber: string };

export interface PreviewCart {
  lines: CartLine[];
  add: (productId: string, variantKey: string, qty?: number) => void;
  setQty: (productId: string, variantKey: string, qty: number) => void;
  remove: (productId: string, variantKey: string) => void;
  clear: () => void;
  count: number;
  drawerOpen: boolean;
  setDrawerOpen: (open: boolean) => void;
}

const storageKey = (businessName: string) =>
  `forge-store-preview-${businessName.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "shop"}`;

/** Cart lines in React state, persisted to localStorage under the
 *  business name — the preview cart survives a Studio reload, like
 *  the built site's cart survives a page reload. */
export function usePreviewCart(businessName: string): PreviewCart {
  const key = storageKey(businessName);
  const [lines, setLines] = useState<CartLine[]>(() => {
    try {
      const raw = typeof window !== "undefined" ? window.localStorage.getItem(key) : null;
      const parsed = raw ? (JSON.parse(raw) as CartLine[]) : [];
      return Array.isArray(parsed) ? parsed.filter((l) => l && typeof l.productId === "string" && l.qty > 0) : [];
    } catch {
      return [];
    }
  });
  const [drawerOpen, setDrawerOpen] = useState(false);
  useEffect(() => {
    try {
      window.localStorage.setItem(key, JSON.stringify(lines));
    } catch {
      // Private mode or no storage: the cart still works in memory.
    }
  }, [key, lines]);
  const count = useMemo(() => lines.reduce((n, l) => n + l.qty, 0), [lines]);
  return {
    lines,
    add: (productId, variantKey, qty = 1) =>
      setLines((prev) => {
        const at = prev.findIndex((l) => l.productId === productId && l.variantKey === variantKey);
        if (at >= 0) {
          const next = [...prev];
          next[at] = { ...next[at]!, qty: Math.min(99, next[at]!.qty + qty) };
          return next;
        }
        return [...prev, { productId, variantKey, qty }];
      }),
    setQty: (productId, variantKey, qty) =>
      setLines((prev) =>
        qty <= 0
          ? prev.filter((l) => !(l.productId === productId && l.variantKey === variantKey))
          : prev.map((l) => (l.productId === productId && l.variantKey === variantKey ? { ...l, qty: Math.min(99, qty) } : l)),
      ),
    remove: (productId, variantKey) => setLines((prev) => prev.filter((l) => !(l.productId === productId && l.variantKey === variantKey))),
    clear: () => setLines([]),
    count,
    drawerOpen,
    setDrawerOpen,
  };
}

type C = { bg: string; soft: string; text: string };
type L = { radius: string; card: string; heading: string };

function ProductPhoto({ product, c, l, size }: { product: StoreProduct; c: C; l: L; size: "card" | "detail" }) {
  const img = product.image?.kind === "photo" ? product.image : null;
  if (!img) return <div style={{ background: c.soft }} className={`${size === "detail" ? "aspect-[4/3]" : "aspect-square"} w-full ${l.radius}`} aria-hidden />;
  return (
    <img
      src={size === "detail" ? img.url : img.thumbUrl}
      alt={img.alt || product.name}
      loading="lazy"
      decoding="async"
      referrerPolicy="no-referrer"
      className={`${size === "detail" ? "aspect-[4/3]" : "aspect-square"} w-full object-cover ${l.radius}`}
    />
  );
}

function Price({ product, c }: { product: StoreProduct; c: C }) {
  return (
    <p className="text-sm">
      <span style={{ color: c.bg }} className="font-semibold">{formatMoney(product.priceCents)}</span>
      {product.compareAtCents !== null && (
        <span className="ml-2 text-slate-500 line-through">{formatMoney(product.compareAtCents)}</span>
      )}
    </p>
  );
}

/** The cart drawer: lines, quantity steppers, remove, subtotal, and the
 *  honest note. Checkout hands off to the preview's checkout view. */
export function StoreCartDrawer({ plan, cart, c, l, onCheckout }: {
  plan: SitePlan; cart: PreviewCart; c: C; l: L; onCheckout: () => void;
}) {
  const store = plan.store;
  if (!store || !cart.drawerOpen) return null;
  const products = new Map(store.products.map((p) => [p.id, p]));
  const totals = cartTotals(cart.lines, store.products);
  return (
    <div className="fixed inset-0 z-50" role="dialog" aria-label="Shopping cart">
      <button type="button" aria-label="Close cart" onClick={() => cart.setDrawerOpen(false)} className="absolute inset-0 bg-foreground/50" />
      <aside className="absolute right-0 top-0 flex h-full w-full max-w-sm flex-col bg-white text-slate-900 shadow-xl">
        <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3">
          <h3 className="font-semibold">Your cart ({totals.count})</h3>
          <button type="button" aria-label="Close cart" onClick={() => cart.setDrawerOpen(false)} className="inline-flex size-9 items-center justify-center rounded-md shadow-sm hover:bg-slate-100 active:scale-[0.97]">
            <X className="size-5" aria-hidden />
          </button>
        </div>
        <div className="flex-1 overflow-y-auto px-4 py-3">
          {cart.lines.length === 0 ? (
            <p className="text-sm text-slate-500">Your cart is empty.</p>
          ) : (
            <ul className="space-y-4">
              {cart.lines.map((line) => {
                const p = products.get(line.productId);
                if (!p) return null;
                return (
                  <li key={`${line.productId}|${line.variantKey}`} className="flex gap-3">
                    <div className="w-16 shrink-0"><ProductPhoto product={p} c={c} l={l} size="card" /></div>
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-semibold">{p.name}</p>
                      {line.variantKey && <p className="text-xs text-slate-500">{variantLabel(line.variantKey)}</p>}
                      <Price product={p} c={c} />
                      <div className="mt-2 flex items-center gap-2">
                        <button type="button" aria-label={`Decrease quantity of ${p.name}`} onClick={() => cart.setQty(line.productId, line.variantKey, line.qty - 1)} className="inline-flex size-7 items-center justify-center rounded border border-slate-300 text-sm font-semibold shadow-sm active:scale-[0.97]">−</button>
                        <span className="text-sm tabular-nums" aria-live="polite">{line.qty}</span>
                        <button type="button" aria-label={`Increase quantity of ${p.name}`} onClick={() => cart.setQty(line.productId, line.variantKey, line.qty + 1)} className="inline-flex size-7 items-center justify-center rounded border border-slate-300 text-sm font-semibold shadow-sm active:scale-[0.97]">+</button>
                        <button type="button" onClick={() => cart.remove(line.productId, line.variantKey)} className="ml-auto text-xs font-medium text-slate-500 underline active:scale-[0.97]">Remove</button>
                      </div>
                    </div>
                    <p className="text-sm font-semibold tabular-nums">{formatMoney(p.priceCents * line.qty)}</p>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
        <div className="border-t border-slate-200 px-4 py-3">
          <p className="flex justify-between text-sm font-semibold">
            <span>Subtotal</span>
            <span className="tabular-nums">{formatMoney(totals.subtotalCents)}</span>
          </p>
          <p className="mt-1 text-xs text-slate-500">No payment is taken here — the shop owner confirms your order and arranges payment with you.</p>
          <button
            type="button"
            disabled={cart.lines.length === 0}
            onClick={onCheckout}
            style={{ background: c.bg }}
            className="mt-3 w-full rounded-md px-4 py-2.5 text-sm font-semibold text-white shadow-md active:scale-[0.97] disabled:opacity-40"
          >
            Check out
          </button>
        </div>
      </aside>
    </div>
  );
}

export function StoreCartButton({ cart, c }: { cart: PreviewCart; c: C }) {
  return (
    <button
      type="button"
      onClick={() => cart.setDrawerOpen(true)}
      aria-label={`Open cart, ${cart.count} item${cart.count === 1 ? "" : "s"}`}
      style={{ background: c.bg }}
      className="inline-flex items-center gap-1.5 rounded-md px-3 py-2 text-sm font-semibold text-white shadow-md active:scale-[0.97]"
    >
      <ShoppingCart className="size-4" aria-hidden />
      Cart ({cart.count})
    </button>
  );
}

const PRICE_FILTERS = [
  { id: "all", label: "Any price", test: () => true },
  { id: "under-25", label: "Under $25", test: (cents: number) => cents < 2500 },
  { id: "25-50", label: "$25 – $50", test: (cents: number) => cents >= 2500 && cents <= 5000 },
  { id: "over-50", label: "Over $50", test: (cents: number) => cents > 5000 },
] as const;

function ProductCard({ product, c, l, onOpen, onAdd }: {
  product: StoreProduct; c: C; l: L; onOpen: () => void; onAdd: () => void;
}) {
  return (
    <li className={`flex flex-col p-4 ${l.card} ${l.radius}`}>
      <button type="button" onClick={onOpen} className="text-left active:scale-[0.97]" aria-label={`View ${product.name}`}>
        <ProductPhoto product={product} c={c} l={l} size="card" />
        <p className="mt-3 font-semibold">{product.name}</p>
      </button>
      {product.badge && <p className="mt-1 text-xs font-semibold uppercase tracking-wide" style={{ color: c.bg }}>{product.badge}</p>}
      <div className="mt-1"><Price product={product} c={c} /></div>
      <p className="mt-1 line-clamp-2 text-sm text-slate-600">{product.description}</p>
      <button
        type="button"
        onClick={onAdd}
        style={{ background: c.bg }}
        className="mt-3 w-full rounded-md px-4 py-2 text-sm font-semibold text-white shadow-md active:scale-[0.97]"
      >
        Add to cart
      </button>
    </li>
  );
}

function CheckoutForm({ plan, cart, c, l, onPlaced }: {
  plan: SitePlan; cart: PreviewCart; c: C; l: L; onPlaced: (orderNumber: string) => void;
}) {
  const store = plan.store!;
  const totals = cartTotals(cart.lines, store.products);
  const [fields, setFields] = useState({ name: "", email: "", phone: "", address: "", city: "", postcode: "", notes: "" });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const field = `mt-1 w-full border border-slate-300 bg-white px-3 py-2 text-sm ${l.radius}`;
  const set = (key: keyof typeof fields) => (e: { target: { value: string } }) => setFields((f) => ({ ...f, [key]: e.target.value }));
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const next: Record<string, string> = {};
    if (!fields.name.trim()) next.name = "Your name is required.";
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(fields.email.trim())) next.email = "Enter an email address so the shop can reach you.";
    if (!fields.address.trim()) next.address = "Your address is required.";
    if (!fields.city.trim()) next.city = "Your town or city is required.";
    if (!fields.postcode.trim()) next.postcode = "Your postcode is required.";
    setErrors(next);
    if (Object.keys(next).length > 0) return;
    const orderNumber = `FF-${String(Math.floor(100000 + Math.random() * 900000))}`;
    cart.clear();
    onPlaced(orderNumber);
  };
  if (cart.lines.length === 0) {
    return <p className="text-sm text-slate-500">Your cart is empty — add a product first.</p>;
  }
  return (
    <div className="grid gap-8 @2xl:grid-cols-[minmax(0,1.2fr)_minmax(0,0.8fr)]">
      <form onSubmit={submit} noValidate aria-label="Checkout form" className="grid gap-3">
        <p className="text-sm text-slate-600">This checkout does not take payment. The shop owner confirms your order and arranges payment with you.</p>
        {(
          [
            ["name", "Name", true],
            ["email", "Email", true],
            ["phone", "Phone (optional)", false],
            ["address", "Address", true],
            ["city", "Town or city", true],
            ["postcode", "Postcode", true],
          ] as const
        ).map(([key, label, required]) => (
          <div key={key}>
            <label className="text-sm font-medium">
              {label}
              <input
                type={key === "email" ? "email" : "text"}
                value={fields[key]}
                onChange={set(key)}
                required={required}
                aria-invalid={Boolean(errors[key])}
                className={field}
              />
            </label>
            {errors[key] && <span className="mt-1 block text-xs font-medium text-red-700">{errors[key]}</span>}
          </div>
        ))}
        <label className="text-sm font-medium">
          Notes (optional)
          <textarea rows={3} value={fields.notes} onChange={set("notes")} className={field} />
        </label>
        <button type="submit" style={{ background: c.bg }} className="w-fit rounded-md px-5 py-2.5 text-sm font-semibold text-white shadow-md active:scale-[0.97]">
          Place order
        </button>
      </form>
      <aside className={`h-fit p-4 ${l.card} ${l.radius}`} aria-label="Order summary">
        <h4 className="font-semibold">Order summary</h4>
        <ul className="mt-3 space-y-2 text-sm">
          {cart.lines.map((line) => {
            const p = store.products.find((x) => x.id === line.productId);
            if (!p) return null;
            return (
              <li key={`${line.productId}|${line.variantKey}`} className="flex justify-between gap-3">
                <span>{p.name} × {line.qty}{line.variantKey ? ` (${variantLabel(line.variantKey)})` : ""}</span>
                <span className="tabular-nums">{formatMoney(p.priceCents * line.qty)}</span>
              </li>
            );
          })}
        </ul>
        <p className="mt-3 flex justify-between border-t border-slate-200 pt-3 text-sm font-semibold">
          <span>Total</span>
          <span className="tabular-nums">{formatMoney(totals.totalCents)}</span>
        </p>
        {store.shippingNote && <p className="mt-2 text-xs text-slate-500">{store.shippingNote}</p>}
        {store.returnsNote && <p className="mt-1 text-xs text-slate-500">{store.returnsNote}</p>}
      </aside>
    </div>
  );
}

/** The store itself, rendered inside the preview: catalog with
 *  search / filter / sort, product detail, checkout and confirmation.
 *  `featured` renders the home-page lead (featured product + the rest
 *  as cards, with a Shop-all button) instead of the full catalog. */
export function StorePreview({ plan, c, l, palette, featured, cart, view, onView, onShopAll }: {
  plan: SitePlan; c: C; l: L; palette: { text: string; muted: string }; featured: boolean;
  cart: PreviewCart; view: StoreView; onView: (view: StoreView) => void; onShopAll?: () => void;
}) {
  const store = plan.store!;
  const [query, setQuery] = useState("");
  const [collection, setCollection] = useState("all");
  const [price, setPrice] = useState<(typeof PRICE_FILTERS)[number]["id"]>("all");
  const [sort, setSort] = useState<"featured" | "price-asc" | "price-desc" | "name">("featured");
  const [selected, setSelected] = useState<Record<string, string>>({});
  const [qty, setQty] = useState(1);
  const [added, setAdded] = useState<string | null>(null);
  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = store.products.filter((p) => {
      if (collection !== "all" && p.collectionId !== collection) return false;
      if (!PRICE_FILTERS.find((f) => f.id === price)!.test(p.priceCents)) return false;
      if (q && !(p.name + " " + p.description).toLowerCase().includes(q)) return false;
      return true;
    });
    const sorted = [...list];
    if (sort === "price-asc") sorted.sort((a, b) => a.priceCents - b.priceCents);
    if (sort === "price-desc") sorted.sort((a, b) => b.priceCents - a.priceCents);
    if (sort === "name") sorted.sort((a, b) => a.name.localeCompare(b.name));
    if (sort === "featured") sorted.sort((a, b) => Number(b.featured) - Number(a.featured));
    return sorted;
  }, [store.products, query, collection, price, sort]);
  const featuredProduct = store.products.find((p) => p.id === store.featuredId) ?? store.products[0]!;

  const addProduct = (p: StoreProduct, variantKey: string, n = 1) => {
    cart.add(p.id, variantKey, n);
    setAdded(p.id);
    window.setTimeout(() => setAdded((cur) => (cur === p.id ? null : cur)), 1500);
  };

  if (view.page === "confirmation") {
    return (
      <div className={`max-w-xl p-5 ${l.card} ${l.radius}`}>
        <h3 className="text-xl font-semibold">Order placed — thank you</h3>
        <p className="mt-2 text-sm">Order number <span className="font-semibold tabular-nums">{view.orderNumber}</span>. Your order is saved on this device.</p>
        <p className="mt-2 text-sm font-medium" style={{ color: c.bg }}>No payment was taken. The shop owner confirms your order and arranges payment with you.</p>
        <button type="button" onClick={() => onView({ page: "catalog" })} style={{ background: c.bg }} className="mt-4 rounded-md px-4 py-2 text-sm font-semibold text-white shadow-md active:scale-[0.97]">
          Continue shopping
        </button>
      </div>
    );
  }

  if (view.page === "checkout") {
    return (
      <div>
        <button type="button" onClick={() => onView({ page: "catalog" })} className="text-sm font-medium underline active:scale-[0.97]" style={{ color: c.bg }}>← Back to shop</button>
        <h3 className="mt-3 text-xl font-semibold">Checkout</h3>
        <div className="mt-4">
          <CheckoutForm plan={plan} cart={cart} c={c} l={l} onPlaced={(orderNumber) => onView({ page: "confirmation", orderNumber })} />
        </div>
      </div>
    );
  }

  if (view.page === "product") {
    const p = store.products.find((x) => x.id === view.productId) ?? featuredProduct;
    return (
      <div>
        <button type="button" onClick={() => onView({ page: "catalog" })} className="text-sm font-medium underline active:scale-[0.97]" style={{ color: c.bg }}>← Back to shop</button>
        <div className="mt-4 grid gap-6 @2xl:grid-cols-2">
          <ProductPhoto product={p} c={c} l={l} size="detail" />
          <div>
            <p className="text-xs font-semibold uppercase tracking-wide" style={{ color: c.bg }}>
              {store.collections.find((col) => col.id === p.collectionId)?.label ?? ""}
            </p>
            <h3 className="mt-1 text-2xl font-semibold">{p.name}</h3>
            {p.badge && <p className="mt-1 text-xs font-semibold uppercase tracking-wide" style={{ color: c.bg }}>{p.badge}</p>}
            <div className="mt-2"><Price product={p} c={c} /></div>
            <p className="mt-3 text-sm leading-relaxed" style={{ color: palette.muted }}>{p.description}</p>
            {p.variants.map((v) => (
              <label key={v.name} className="mt-4 block text-sm font-medium">
                {v.name}
                <select
                  value={selected[v.name] ?? v.options[0]}
                  onChange={(e) => setSelected((s) => ({ ...s, [v.name]: e.target.value }))}
                  className={`mt-1 w-full border border-slate-300 bg-white px-3 py-2 text-sm ${l.radius}`}
                >
                  {v.options.map((o) => <option key={o} value={o}>{o}</option>)}
                </select>
              </label>
            ))}
            <div className="mt-4 flex items-center gap-2">
              <button type="button" aria-label="Decrease quantity" onClick={() => setQty((n) => Math.max(1, n - 1))} className="inline-flex size-9 items-center justify-center rounded border border-slate-300 text-sm font-semibold shadow-sm active:scale-[0.97]">−</button>
              <span className="text-sm tabular-nums" aria-live="polite">{qty}</span>
              <button type="button" aria-label="Increase quantity" onClick={() => setQty((n) => Math.min(99, n + 1))} className="inline-flex size-9 items-center justify-center rounded border border-slate-300 text-sm font-semibold shadow-sm active:scale-[0.97]">+</button>
            </div>
            <button
              type="button"
              onClick={() => addProduct(p, variantKeyFor(p, selected), qty)}
              style={{ background: c.bg }}
              className="mt-4 w-full rounded-md px-4 py-2.5 text-sm font-semibold text-white shadow-md active:scale-[0.97] @2xl:w-auto"
            >
              Add to cart — {formatMoney(p.priceCents * qty)}
            </button>
            {added === p.id && <p role="status" className="mt-2 text-sm font-medium" style={{ color: c.bg }}>Added to cart.</p>}
            <div className="mt-4 space-y-1 text-xs" style={{ color: palette.muted }}>
              {store.shippingNote && <p>{store.shippingNote}</p>}
              {store.returnsNote && <p>{store.returnsNote}</p>}
              <p>No payment is taken here — the shop owner confirms your order and arranges payment with you.</p>
            </div>
          </div>
        </div>
      </div>
    );
  }

  // Catalog (shop page) or featured lead (home page).
  const list = featured ? [featuredProduct, ...store.products.filter((p) => p.id !== featuredProduct.id)] : visible;
  return (
    <div>
      {featured ? (
        <div className="grid gap-6 @2xl:grid-cols-[minmax(0,1.1fr)_minmax(0,0.9fr)]">
          <div>
            <ProductPhoto product={featuredProduct} c={c} l={l} size="detail" />
          </div>
          <div>
            <p className="text-xs font-semibold uppercase tracking-wide" style={{ color: c.bg }}>Featured</p>
            <h3 className="mt-1 text-2xl font-semibold">{featuredProduct.name}</h3>
            <div className="mt-2"><Price product={featuredProduct} c={c} /></div>
            <p className="mt-3 text-sm leading-relaxed" style={{ color: palette.muted }}>{featuredProduct.description}</p>
            <button
              type="button"
              onClick={() => addProduct(featuredProduct, variantKeyFor(featuredProduct, {}))}
              style={{ background: c.bg }}
              className="mt-4 rounded-md px-4 py-2.5 text-sm font-semibold text-white shadow-md active:scale-[0.97]"
            >
              Add to cart — {formatMoney(featuredProduct.priceCents)}
            </button>
            {onShopAll && (
              <button type="button" onClick={onShopAll} className="ml-3 mt-4 rounded-md border-2 px-4 py-2.5 text-sm font-semibold shadow-sm active:scale-[0.97]" style={{ borderColor: c.bg, color: c.bg }}>
                Shop all products
              </button>
            )}
            {added === featuredProduct.id && <p role="status" className="mt-2 text-sm font-medium" style={{ color: c.bg }}>Added to cart.</p>}
          </div>
        </div>
      ) : (
        <div className="flex flex-wrap gap-2">
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search products"
            aria-label="Search products"
            className={`min-w-40 flex-1 border border-slate-300 bg-white px-3 py-2 text-sm ${l.radius}`}
          />
          <select value={collection} onChange={(e) => setCollection(e.target.value)} aria-label="Filter by collection" className={`border border-slate-300 bg-white px-3 py-2 text-sm ${l.radius}`}>
            <option value="all">All collections</option>
            {store.collections.map((col) => <option key={col.id} value={col.id}>{col.label}</option>)}
          </select>
          <select value={price} onChange={(e) => setPrice(e.target.value as (typeof PRICE_FILTERS)[number]["id"])} aria-label="Filter by price" className={`border border-slate-300 bg-white px-3 py-2 text-sm ${l.radius}`}>
            {PRICE_FILTERS.map((f) => <option key={f.id} value={f.id}>{f.label}</option>)}
          </select>
          <select value={sort} onChange={(e) => setSort(e.target.value as typeof sort)} aria-label="Sort products" className={`border border-slate-300 bg-white px-3 py-2 text-sm ${l.radius}`}>
            <option value="featured">Featured</option>
            <option value="price-asc">Price: low to high</option>
            <option value="price-desc">Price: high to low</option>
            <option value="name">Name A–Z</option>
          </select>
        </div>
      )}
      <ul className="mt-6 grid gap-4 @md:grid-cols-2 @4xl:grid-cols-3">
        {(featured ? list.slice(1) : list).map((p) => (
          <ProductCard
            key={p.id}
            product={p}
            c={c}
            l={l}
            onOpen={() => onView({ page: "product", productId: p.id })}
            onAdd={() => addProduct(p, variantKeyFor(p, {}))}
          />
        ))}
      </ul>
      {!featured && list.length === 0 && (
        <p className="mt-6 text-sm text-slate-500">No products match — try a different search or filter.</p>
      )}
      {(store.shippingNote || store.returnsNote) && (
        <p className="mt-6 text-xs" style={{ color: palette.muted }}>
          {[store.shippingNote, store.returnsNote].filter(Boolean).join(" ")}
        </p>
      )}
    </div>
  );
}

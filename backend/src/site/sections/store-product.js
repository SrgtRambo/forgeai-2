// Store product detail section.
// Variant: detail — photo left, buy box right: price, variants,
// quantity stepper, add to cart, shipping and returns notes. The
// add-to-cart button reads the variant selects and quantity on the
// page (store.js); no variant chosen means the first option, never a
// dead button.

const space = (d) => ({ compact: "0.85rem", regular: "1rem", airy: "1.25rem" })[d] || "1rem";
const radius = (r) => ({ sharp: "0.25rem", soft: "0.75rem", round: "1.5rem" })[r] || "0.75rem";
function esc(s) {
  return String(s ?? "").replace(
    /[&<>"']/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c],
  );
}
function imgUrl(ctx, id) {
  return (ctx.images && ctx.images[id]) || "";
}
const SYMBOLS = { USD: "$", EUR: "€", GBP: "£", CAD: "$", AUD: "$", CHF: "CHF " };
function money(cents, currency) {
  const symbol = SYMBOLS[currency] || "$";
  return `${symbol}${(Number(cents) / 100).toFixed(2)}`;
}
function sectionId(content) {
  return `product-${esc((content.sectionId || "product").toLowerCase().replace(/[^a-z0-9]+/g, "-"))}`;
}

export const type = "store-product";
export const variants = {
  detail: {
    render(ctx) {
      const { content, density, radius: rad } = ctx;
      const product = content.product || {};
      const currency = (ctx.store && ctx.store.currency) || "USD";
      const id = sectionId(content);
      if (!product.id) return "";
      const url = product.imageId ? imgUrl(ctx, product.imageId) : "";
      const variants = Array.isArray(product.variants) ? product.variants : [];
      return `
        <section class="store-product detail" style="--space-unit:${space(density)};--radius:${radius(rad)};" aria-labelledby="${id}-heading">
          <div class="product-detail" data-product-id="${esc(product.id)}">
            ${url ? `<div class="product-detail-image"><img src="${esc(url)}" alt="${esc(product.imageAlt || product.name || "")}" loading="lazy" decoding="async"></div>` : ""}
            <div class="product-buybox">
              <p class="product-collection"><a href="shop.html">${esc(product.collectionLabel || "Shop")}</a></p>
              <h2 id="${id}-heading">${esc(product.name || "")}</h2>
              ${product.badge ? `<span class="product-badge">${esc(product.badge)}</span>` : ""}
              <p class="product-price"><span class="price">${esc(money(product.priceCents, currency))}</span>${product.compareAtCents && product.compareAtCents > product.priceCents ? `<span class="compare-at">${esc(money(product.compareAtCents, currency))}</span>` : ""}</p>
              ${product.description ? `<p class="product-desc">${esc(product.description)}</p>` : ""}
              ${variants.map((v) => `
                <div class="form-field">
                  <label for="${id}-variant-${esc(v.name)}">${esc(v.name)}</label>
                  <select id="${id}-variant-${esc(v.name)}" class="store-variant" data-variant="${esc(v.name)}">
                    ${(Array.isArray(v.options) ? v.options : []).map((o) => `<option value="${esc(o)}">${esc(o)}</option>`).join("")}
                  </select>
                </div>`).join("")}
              <div class="buy-row">
                <div class="qty-stepper" role="group" aria-label="Quantity">
                  <button type="button" class="store-qty" data-delta="-1" aria-label="Decrease quantity">&minus;</button>
                  <input type="number" class="store-qty-input" value="1" min="1" max="99" aria-label="Quantity" inputmode="numeric">
                  <button type="button" class="store-qty" data-delta="1" aria-label="Increase quantity">+</button>
                </div>
                <button type="button" class="btn store-add" data-add-to-cart="${esc(product.id)}">Add to cart</button>
              </div>
              <p class="add-note" data-add-note role="status" aria-live="polite"></p>
              <div class="store-trust">
                ${content.shippingNote ? `<p>${esc(content.shippingNote)}</p>` : ""}
                ${content.returnsNote ? `<p>${esc(content.returnsNote)}</p>` : ""}
                <p>No payment is taken here — the shop owner confirms your order and arranges payment with you.</p>
              </div>
              <p><a class="back-link" href="shop.html">&larr; Back to the shop</a></p>
            </div>
          </div>
        </section>
      `;
    },
    css: `
      .store-product.detail { padding:calc(var(--space-unit) * 3) 0; background:var(--bg); color:var(--ink); }
      .store-product.detail > * { max-width:1120px; margin:0 auto; padding:0 var(--space-unit); }
      .product-detail { display:grid; grid-template-columns:1fr; gap:calc(var(--space-unit) * 2); align-items:start; }
      @media (min-width: 768px) { .product-detail { grid-template-columns:1.05fr 1fr; } }
      .product-detail-image { border-radius:var(--radius); overflow:hidden; background:var(--surface); }
      .product-detail-image img { width:100%; height:auto; aspect-ratio:4/3; object-fit:cover; display:block; }
      .product-buybox { display:flex; flex-direction:column; gap:calc(var(--space-unit) * 0.75); align-items:flex-start; }
      .product-collection { font-family:var(--font-body); margin:0; font-size:clamp(0.85rem,1vw + 0.25rem,0.95rem); text-transform:uppercase; letter-spacing:0.08em; }
      .product-collection a { color:var(--muted); text-decoration:none; }
      .product-buybox h2 { font-family:var(--font-display); margin:0; font-size:clamp(1.6rem,3vw + 0.75rem,2.4rem); color:var(--ink); }
      .product-badge { font-family:var(--font-body); font-size:0.75rem; font-weight:700; letter-spacing:0.05em; text-transform:uppercase; background:var(--brand); color:#ffffff; padding:0.2rem 0.6rem; border-radius:var(--radius); }
      .product-price { font-family:var(--font-body); margin:0; }
      .product-price .price { font-variant-numeric:tabular-nums; font-weight:700; font-size:clamp(1.5rem,2vw + 0.75rem,2rem); color:var(--brand); }
      .product-price .compare-at { margin-left:0.5rem; text-decoration:line-through; color:var(--muted); font-variant-numeric:tabular-nums; }
      .product-desc { font-family:var(--font-body); margin:0; font-size:clamp(1rem,1.25vw + 0.5rem,1.25rem); line-height:1.6; color:var(--ink); }
      .buy-row { display:flex; flex-wrap:wrap; gap:calc(var(--space-unit) * 0.75); align-items:stretch; width:100%; }
      .qty-stepper { display:flex; align-items:stretch; border:1px solid var(--muted); border-radius:var(--radius); overflow:hidden; }
      .qty-stepper .store-qty { width:44px; min-height:44px; border:none; background:var(--surface); color:var(--ink); font-size:1.25rem; cursor:pointer; }
      .qty-stepper .store-qty-input { width:56px; border:none; border-left:1px solid var(--muted); border-right:1px solid var(--muted); text-align:center; font:inherit; font-size:16px; background:var(--bg); color:var(--ink); }
      .buy-row .btn { flex:1; text-align:center; }
      .add-note { font-family:var(--font-body); margin:0; font-size:clamp(0.9rem,1vw + 0.3rem,1rem); color:var(--brand); min-height:1.2em; }
      .store-trust { border-top:1px solid color-mix(in srgb, var(--muted) 35%, transparent); padding-top:calc(var(--space-unit) * 1); display:flex; flex-direction:column; gap:calc(var(--space-unit) * 0.5); }
      .store-trust p { font-family:var(--font-body); margin:0; font-size:clamp(0.9rem,1vw + 0.3rem,1rem); color:var(--muted); }
      .back-link { font-family:var(--font-body); color:var(--brand); }
    `,
  },
};

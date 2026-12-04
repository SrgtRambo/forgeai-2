// Store grid section.
// Variants: catalog (search / filter / sort toolbar + product grid),
// featured (one featured product large, the rest as cards).
// The product data comes from the converter (spec.store); the toolbar
// and the cart are wired by js/store.js. Prices are integer cents —
// never a float — and the "Add to cart" button is a real button with
// a handler (see cta-targets.js WIRED_BUTTON_CLASSES), never a link
// to "#".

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
  return `store-${esc((content.sectionId || "shop").toLowerCase().replace(/[^a-z0-9]+/g, "-"))}`;
}

function productCard(ctx, product, currency) {
  const url = product.imageId ? imgUrl(ctx, product.imageId) : "";
  const alt = esc(product.imageAlt || product.name || "");
  const price = money(product.priceCents, currency);
  const compareAt = product.compareAtCents && product.compareAtCents > product.priceCents
    ? `<span class="compare-at">${esc(money(product.compareAtCents, currency))}</span>`
    : "";
  const badge = product.badge ? `<span class="product-badge">${esc(product.badge)}</span>` : "";
  return `
    <article class="product-card" data-product-id="${esc(product.id)}" data-collection="${esc(product.collectionId || "")}" data-price-cents="${Number(product.priceCents) || 0}" data-name="${esc((product.name || "").toLowerCase())}">
      ${url ? `<a class="product-image" href="${esc(product.href || `product-${product.id}.html`)}" tabindex="-1" aria-hidden="true"><img src="${esc(url)}" alt="" loading="lazy" decoding="async"></a>` : ""}
      <div class="product-info">
        ${badge}
        <h3><a href="${esc(product.href || `product-${product.id}.html`)}">${esc(product.name || "")}</a></h3>
        <p class="product-price"><span class="price">${esc(price)}</span>${compareAt}</p>
        ${product.description ? `<p class="product-desc">${esc(product.description)}</p>` : ""}
        <button type="button" class="btn store-add" data-add-to-cart="${esc(product.id)}">Add to cart</button>
      </div>
    </article>
  `;
}

function toolbar(ctx, content) {
  const collections = Array.isArray(content.collections) ? content.collections : [];
  const activeCollection = content.collectionId || "";
  return `
    <div class="store-toolbar" role="search">
      <label class="store-search-label"><span class="sr-only">Search products</span><input type="search" class="store-search" data-store-search placeholder="Search products" autocomplete="off"></label>
      <label class="store-filter-label"><span class="sr-only">Filter by collection</span><select class="store-filter" data-store-filter-collection>
        <option value="">All collections</option>
        ${collections.map((c) => `<option value="${esc(c.id)}"${c.id === activeCollection ? " selected" : ""}>${esc(c.label)}</option>`).join("")}
      </select></label>
      <label class="store-filter-label"><span class="sr-only">Filter by price</span><select class="store-filter" data-store-filter-price>
        <option value="">Any price</option>
        <option value="under-25">Under $25</option>
        <option value="25-50">$25 to $50</option>
        <option value="over-50">Over $50</option>
      </select></label>
      <label class="store-filter-label"><span class="sr-only">Sort products</span><select class="store-filter" data-store-sort>
        <option value="featured">Sort: Featured</option>
        <option value="price-asc">Price: low to high</option>
        <option value="price-desc">Price: high to low</option>
        <option value="name">Name: A to Z</option>
      </select></label>
    </div>
  `;
}

function trustRow(content) {
  const notes = [];
  if (content.shippingNote) notes.push(`<p>${esc(content.shippingNote)}</p>`);
  if (content.returnsNote) notes.push(`<p>${esc(content.returnsNote)}</p>`);
  if (!notes.length) return "";
  return `<div class="store-trust">${notes.join("")}</div>`;
}

export const type = "store-grid";
export const variants = {
  catalog: {
    render(ctx) {
      const { content, density, radius: rad } = ctx;
      const heading = esc(content.heading || "Shop");
      const body = esc(content.body || "");
      const currency = (ctx.store && ctx.store.currency) || "USD";
      const products = Array.isArray(content.products) ? content.products : [];
      const id = sectionId(content);
      if (!products.length) return "";
      return `
        <section class="store-grid catalog" style="--space-unit:${space(density)};--radius:${radius(rad)};" aria-labelledby="${id}-heading">
          <h2 id="${id}-heading">${heading}</h2>
          ${body ? `<p class="store-body">${body}</p>` : ""}
          ${toolbar(ctx, content)}
          <div class="product-grid">
            ${products.map((p) => productCard(ctx, p, currency)).join("")}
          </div>
          <p class="store-no-results" data-store-no-results hidden>No products match that search — try a different word or clear the filters.</p>
          ${trustRow(content)}
        </section>
      `;
    },
    css: `
      .store-grid.catalog { padding:calc(var(--space-unit) * 3) 0; background:var(--bg); color:var(--ink); }
      .store-grid.catalog > * { max-width:1120px; margin:0 auto; padding:0 var(--space-unit); }
      .store-grid h2 { font-family:var(--font-display); margin:0 0 calc(var(--space-unit) * 1); font-size:clamp(1.5rem,2vw + 0.75rem,2rem); color:var(--ink); text-align:center; }
      .store-body { font-family:var(--font-body); margin:0 auto calc(var(--space-unit) * 2); font-size:clamp(1rem,1.25vw + 0.5rem,1.25rem); line-height:1.6; color:var(--ink); max-width:60ch; text-align:center; }
      .store-toolbar { display:flex; flex-wrap:wrap; gap:calc(var(--space-unit) * 0.75); margin-bottom:calc(var(--space-unit) * 2); }
      .store-search-label { flex:1 1 220px; }
      .store-search, .store-filter { width:100%; font:inherit; font-size:16px; padding:0.55rem 0.75rem; border:1px solid var(--muted); border-radius:var(--radius); background:var(--surface); color:var(--ink); }
      .store-search:focus-visible, .store-filter:focus-visible { outline:2px solid var(--brand); outline-offset:2px; }
      .store-filter-label { flex:1 1 160px; }
      .product-grid { display:grid; grid-template-columns:repeat(auto-fill,minmax(240px,1fr)); gap:calc(var(--space-unit) * 1.5); }
      .product-card { background:var(--surface); border:1px solid color-mix(in srgb, var(--muted) 35%, transparent); border-radius:var(--radius); overflow:hidden; display:flex; flex-direction:column; }
      .product-image { display:block; aspect-ratio:4/3; overflow:hidden; background:var(--bg); }
      .product-image img { width:100%; height:100%; object-fit:cover; display:block; }
      .product-info { padding:calc(var(--space-unit) * 1.25); display:flex; flex-direction:column; gap:calc(var(--space-unit) * 0.5); flex:1; }
      .product-badge { align-self:flex-start; font-family:var(--font-body); font-size:0.75rem; font-weight:700; letter-spacing:0.05em; text-transform:uppercase; background:var(--brand); color:#ffffff; padding:0.2rem 0.6rem; border-radius:var(--radius); }
      .product-info h3 { font-family:var(--font-display); margin:0; font-size:clamp(1.1rem,1.25vw + 0.4rem,1.3rem); color:var(--ink); }
      .product-info h3 a { color:var(--ink); text-decoration:none; }
      .product-price { font-family:var(--font-body); margin:0; }
      .product-price .price { font-variant-numeric:tabular-nums; font-weight:700; font-size:1.15rem; color:var(--brand); }
      .product-price .compare-at { margin-left:0.5rem; text-decoration:line-through; color:var(--muted); font-variant-numeric:tabular-nums; }
      .product-desc { font-family:var(--font-body); margin:0; font-size:clamp(0.9rem,1vw + 0.3rem,1rem); line-height:1.5; color:var(--ink); flex:1; }
      .product-info .btn { width:100%; text-align:center; }
      .store-no-results { text-align:center; color:var(--muted); font-family:var(--font-body); }
      .store-trust { margin-top:calc(var(--space-unit) * 2); display:flex; flex-wrap:wrap; gap:calc(var(--space-unit) * 1.5); justify-content:center; border-top:1px solid color-mix(in srgb, var(--muted) 35%, transparent); padding-top:calc(var(--space-unit) * 1.5); }
      .store-trust p { font-family:var(--font-body); margin:0; font-size:clamp(0.9rem,1vw + 0.3rem,1rem); color:var(--muted); text-align:center; }
    `,
  },
  featured: {
    render(ctx) {
      const { content, density, radius: rad } = ctx;
      const heading = esc(content.heading || "Featured");
      const body = esc(content.body || "");
      const currency = (ctx.store && ctx.store.currency) || "USD";
      const products = Array.isArray(content.products) ? content.products : [];
      const id = sectionId(content);
      if (!products.length) return "";
      const featured = products.find((p) => p.id === content.featuredId) || products[0];
      const rest = products.filter((p) => p.id !== featured.id);
      const url = featured.imageId ? imgUrl(ctx, featured.imageId) : "";
      return `
        <section class="store-grid featured" style="--space-unit:${space(density)};--radius:${radius(rad)};" aria-labelledby="${id}-heading">
          <h2 id="${id}-heading">${heading}</h2>
          ${body ? `<p class="store-body">${body}</p>` : ""}
          <div class="featured-product" data-product-id="${esc(featured.id)}" data-collection="${esc(featured.collectionId || "")}" data-price-cents="${Number(featured.priceCents) || 0}" data-name="${esc((featured.name || "").toLowerCase())}">
            ${url ? `<a class="featured-image" href="${esc(featured.href || `product-${featured.id}.html`)}"><img src="${esc(url)}" alt="${esc(featured.imageAlt || featured.name || "")}" loading="lazy" decoding="async"></a>` : ""}
            <div class="featured-info">
              ${featured.badge ? `<span class="product-badge">${esc(featured.badge)}</span>` : ""}
              <h3><a href="${esc(featured.href || `product-${featured.id}.html`)}">${esc(featured.name || "")}</a></h3>
              <p class="product-price"><span class="price">${esc(money(featured.priceCents, currency))}</span>${featured.compareAtCents && featured.compareAtCents > featured.priceCents ? `<span class="compare-at">${esc(money(featured.compareAtCents, currency))}</span>` : ""}</p>
              ${featured.description ? `<p class="product-desc">${esc(featured.description)}</p>` : ""}
              <button type="button" class="btn store-add" data-add-to-cart="${esc(featured.id)}">Add to cart</button>
              <a class="featured-link" href="${esc(featured.href || `product-${featured.id}.html`)}">View product</a>
            </div>
          </div>
          ${rest.length ? `<div class="product-grid">${rest.map((p) => productCard(ctx, p, currency)).join("")}</div>` : ""}
          ${trustRow(content)}
        </section>
      `;
    },
    css: `
      .store-grid.featured { padding:calc(var(--space-unit) * 3) 0; background:var(--bg); color:var(--ink); }
      .store-grid.featured > * { max-width:1120px; margin:0 auto; padding:0 var(--space-unit); }
      .store-grid h2 { font-family:var(--font-display); margin:0 0 calc(var(--space-unit) * 1); font-size:clamp(1.5rem,2vw + 0.75rem,2rem); color:var(--ink); text-align:center; }
      .store-body { font-family:var(--font-body); margin:0 auto calc(var(--space-unit) * 2); font-size:clamp(1rem,1.25vw + 0.5rem,1.25rem); line-height:1.6; color:var(--ink); max-width:60ch; text-align:center; }
      .featured-product { display:grid; grid-template-columns:1fr; gap:calc(var(--space-unit) * 2); align-items:center; background:var(--surface); border:1px solid color-mix(in srgb, var(--muted) 35%, transparent); border-radius:var(--radius); overflow:hidden; margin-bottom:calc(var(--space-unit) * 2); }
      @media (min-width: 768px) { .featured-product { grid-template-columns:1.1fr 1fr; } }
      .featured-image { display:block; aspect-ratio:4/3; overflow:hidden; }
      .featured-image img { width:100%; height:100%; object-fit:cover; display:block; }
      .featured-info { padding:calc(var(--space-unit) * 1.5); display:flex; flex-direction:column; gap:calc(var(--space-unit) * 0.75); align-items:flex-start; }
      .featured-info h3 { font-family:var(--font-display); margin:0; font-size:clamp(1.4rem,2vw + 0.6rem,1.9rem); color:var(--ink); }
      .featured-info h3 a { color:var(--ink); text-decoration:none; }
      .featured-link { font-family:var(--font-body); color:var(--brand); text-decoration:underline; font-size:clamp(0.9rem,1vw + 0.3rem,1rem); }
      .product-grid { display:grid; grid-template-columns:repeat(auto-fill,minmax(240px,1fr)); gap:calc(var(--space-unit) * 1.5); }
      .product-card { background:var(--surface); border:1px solid color-mix(in srgb, var(--muted) 35%, transparent); border-radius:var(--radius); overflow:hidden; display:flex; flex-direction:column; }
      .product-image { display:block; aspect-ratio:4/3; overflow:hidden; background:var(--bg); }
      .product-image img { width:100%; height:100%; object-fit:cover; display:block; }
      .product-info { padding:calc(var(--space-unit) * 1.25); display:flex; flex-direction:column; gap:calc(var(--space-unit) * 0.5); flex:1; }
      .product-badge { align-self:flex-start; font-family:var(--font-body); font-size:0.75rem; font-weight:700; letter-spacing:0.05em; text-transform:uppercase; background:var(--brand); color:#ffffff; padding:0.2rem 0.6rem; border-radius:var(--radius); }
      .product-info h3 { font-family:var(--font-display); margin:0; font-size:clamp(1.1rem,1.25vw + 0.4rem,1.3rem); color:var(--ink); }
      .product-info h3 a { color:var(--ink); text-decoration:none; }
      .product-price { font-family:var(--font-body); margin:0; }
      .product-price .price { font-variant-numeric:tabular-nums; font-weight:700; font-size:1.15rem; color:var(--brand); }
      .product-price .compare-at { margin-left:0.5rem; text-decoration:line-through; color:var(--muted); font-variant-numeric:tabular-nums; }
      .product-desc { font-family:var(--font-body); margin:0; font-size:clamp(0.9rem,1vw + 0.3rem,1rem); line-height:1.5; color:var(--ink); flex:1; }
      .product-info .btn { width:100%; text-align:center; }
      .store-trust { margin-top:calc(var(--space-unit) * 2); display:flex; flex-wrap:wrap; gap:calc(var(--space-unit) * 1.5); justify-content:center; border-top:1px solid color-mix(in srgb, var(--muted) 35%, transparent); padding-top:calc(var(--space-unit) * 1.5); }
      .store-trust p { font-family:var(--font-body); margin:0; font-size:clamp(0.9rem,1vw + 0.3rem,1rem); color:var(--muted); text-align:center; }
    `,
  },
};

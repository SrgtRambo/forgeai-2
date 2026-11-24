// Feature section.
// Variants: image-left, image-right, stacked.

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
function imageCredit(ctx, id) {
  const c = (ctx.imageCredits && ctx.imageCredits[id]) || {};
  if (!c.photographer) return "";
  return `<p class="image-credit">Photo by ${esc(c.photographer)} on ${c.provider === "unsplash" ? "Unsplash" : c.provider || "Stock"}</p>`;
}
const BENTO_ICONS = {
  check: '<polyline points="4 12.5 9.5 18 20 6.5"></polyline>',
  bolt: '<polygon points="13 2 4 14 11 14 9 22 20 9 13 9"></polygon>',
  shield: '<path d="M12 3l7 3v5c0 5-3.5 8-7 9-3.5-1-7-4-7-9V6z"></path>',
  star: '<polygon points="12 3 14.7 8.6 20.8 9.4 16.3 13.7 17.4 19.8 12 17 6.6 19.8 7.7 13.7 3.2 9.4 9.3 8.6"></polygon>',
  chart: '<line x1="6" y1="20" x2="6" y2="12"></line><line x1="12" y1="20" x2="12" y2="4"></line><line x1="18" y1="20" x2="18" y2="9"></line>',
  chat: '<path d="M4 5h16v11H9l-5 4z"></path>',
  clock: '<circle cx="12" cy="12" r="9"></circle><polyline points="12 7 12 12 15 14"></polyline>',
  leaf: '<path d="M5 19C5 10 12 4 20 4c0 9-5 15-13 15"></path><line x1="5" y1="19" x2="12" y2="12"></line>',
};
function bentoIcon(name) {
  const inner = BENTO_ICONS[name] || BENTO_ICONS.check;
  return `<svg class="bento-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${inner}</svg>`;
}

function sectionId(content) {
  return `feature-${esc((content.sectionId || "feature").toLowerCase().replace(/[^a-z0-9]+/g, "-"))}`;
}

export const type = "feature";
export const variants = {
  "image-left": {
    render(ctx) {
      const { content, density, radius: rad } = ctx;
      const heading = esc(content.heading || "");
      const body = esc(content.body || "");
      const imageId = content.imageId || "";
      const url = imgUrl(ctx, imageId);
      const alt = esc(content.imageAlt || "");
      const hasImage = Boolean(url && alt);
      const id = sectionId(content);
      return `
        <section class="feature image-left" style="--space-unit:${space(density)};--radius:${radius(rad)};" aria-labelledby="${id}-heading">
          <div class="feature-inner">
            ${hasImage ? `<div class="feature-image"><img src="${esc(url)}" alt="${alt}" loading="lazy" decoding="async">${imageCredit(ctx, imageId)}</div>` : ""}
            <div class="feature-text">
              <h2 id="${id}-heading">${heading}</h2>
              ${body ? `<p>${body}</p>` : ""}
            </div>
          </div>
        </section>
      `;
    },
    css: `
      .feature.image-left { padding:calc(var(--space-unit) * 3) 0; background:var(--bg); color:var(--ink); }
      .feature.image-left > * { max-width:1120px; margin:0 auto; padding:0 var(--space-unit); }
      .feature-inner { display:flex; flex-direction:column; gap:calc(var(--space-unit) * 2); align-items:center; }
      .feature-image { border-radius:var(--radius); overflow:hidden; background:var(--surface); width:100%; max-width:480px; }
      .feature-image img { width:100%; height:auto; display:block; border-radius:var(--radius); }
      .feature-text { text-align:center; }
      .feature-text h2 { font-family:var(--font-display); margin:0 0 calc(var(--space-unit) * 1); font-size:clamp(1.5rem,2vw + 0.75rem,2rem); color:var(--ink); }
      .feature-text p { font-family:var(--font-body); margin:0; font-size:clamp(1rem,1.25vw + 0.5rem,1.25rem); line-height:1.6; color:var(--ink); max-width:60ch; }
      .image-credit { font-family:var(--font-body); font-size:clamp(0.75rem,0.8vw + 0.2rem,0.8rem); color:var(--muted); margin-top:calc(var(--space-unit) * 0.5); }
      @media (min-width:700px) {
        .feature-inner { flex-direction:row; text-align:left; }
        .feature-text { max-width:55ch; }
      }
    `,
  },
  "image-right": {
    render(ctx) {
      const { content, density, radius: rad } = ctx;
      const heading = esc(content.heading || "");
      const body = esc(content.body || "");
      const imageId = content.imageId || "";
      const url = imgUrl(ctx, imageId);
      const alt = esc(content.imageAlt || "");
      const hasImage = Boolean(url && alt);
      const id = sectionId(content);
      return `
        <section class="feature image-right" style="--space-unit:${space(density)};--radius:${radius(rad)};" aria-labelledby="${id}-heading">
          <div class="feature-inner">
            <div class="feature-text">
              <h2 id="${id}-heading">${heading}</h2>
              ${body ? `<p>${body}</p>` : ""}
            </div>
            ${hasImage ? `<div class="feature-image"><img src="${esc(url)}" alt="${alt}" loading="lazy" decoding="async">${imageCredit(ctx, imageId)}</div>` : ""}
          </div>
        </section>
      `;
    },
    css: `
      .feature.image-right { padding:calc(var(--space-unit) * 3) 0; background:var(--surface); color:var(--ink); }
      .feature.image-right > * { max-width:1120px; margin:0 auto; padding:0 var(--space-unit); }
      .feature-inner { display:flex; flex-direction:column; gap:calc(var(--space-unit) * 2); align-items:center; }
      .feature-image { border-radius:var(--radius); overflow:hidden; background:var(--bg); width:100%; max-width:480px; }
      .feature-image img { width:100%; height:auto; display:block; border-radius:var(--radius); }
      .feature-text { text-align:center; }
      .feature-text h2 { font-family:var(--font-display); margin:0 0 calc(var(--space-unit) * 1); font-size:clamp(1.5rem,2vw + 0.75rem,2rem); color:var(--ink); }
      .feature-text p { font-family:var(--font-body); margin:0; font-size:clamp(1rem,1.25vw + 0.5rem,1.25rem); line-height:1.6; color:var(--ink); max-width:60ch; }
      .image-credit { font-family:var(--font-body); font-size:clamp(0.75rem,0.8vw + 0.2rem,0.8rem); color:var(--muted); margin-top:calc(var(--space-unit) * 0.5); }
      @media (min-width:700px) {
        .feature-inner { flex-direction:row-reverse; text-align:left; }
        .feature-text { max-width:55ch; }
      }
    `,
  },
  stacked: {
    render(ctx) {
      const { content, density, radius: rad } = ctx;
      const heading = esc(content.heading || "");
      const body = esc(content.body || "");
      const imageId = content.imageId || "";
      const url = imgUrl(ctx, imageId);
      const alt = esc(content.imageAlt || "");
      const hasImage = Boolean(url && alt);
      const id = sectionId(content);
      return `
        <section class="feature stacked" style="--space-unit:${space(density)};--radius:${radius(rad)};" aria-labelledby="${id}-heading">
          <div class="feature-inner">
            <div class="feature-text">
              <h2 id="${id}-heading">${heading}</h2>
              ${body ? `<p>${body}</p>` : ""}
            </div>
            ${hasImage ? `<div class="feature-image"><img src="${esc(url)}" alt="${alt}" loading="lazy" decoding="async">${imageCredit(ctx, imageId)}</div>` : ""}
          </div>
        </section>
      `;
    },
    css: `
      .feature.stacked { padding:calc(var(--space-unit) * 3) 0; background:var(--bg); color:var(--ink); }
      .feature.stacked > * { max-width:1120px; margin:0 auto; padding:0 var(--space-unit); }
      .feature-inner { display:flex; flex-direction:column; gap:calc(var(--space-unit) * 2); align-items:center; }
      .feature-image { border-radius:var(--radius); overflow:hidden; background:var(--surface); width:100%; max-width:480px; }
      .feature-image img { width:100%; height:auto; display:block; border-radius:var(--radius); }
      .feature-text { text-align:center; }
      .feature-text h2 { font-family:var(--font-display); margin:0 0 calc(var(--space-unit) * 1); font-size:clamp(1.5rem,2vw + 0.75rem,2rem); color:var(--ink); }
      .feature-text p { font-family:var(--font-body); margin:0; font-size:clamp(1rem,1.25vw + 0.5rem,1.25rem); line-height:1.6; color:var(--ink); max-width:60ch; }
      .image-credit { font-family:var(--font-body); font-size:clamp(0.75rem,0.8vw + 0.2rem,0.8rem); color:var(--muted); margin-top:calc(var(--space-unit) * 0.5); }
    `,
  },
  bento: {
    render(ctx) {
      const { content, density, radius: rad } = ctx;
      const items = Array.isArray(content.items) ? content.items.filter(Boolean) : [];
      if (items.length === 0) return "";
      const heading = esc(content.heading || "");
      const body = esc(content.body || "");
      const id = sectionId(content);
      const cells = items
        .map((item, i) => {
          const title = esc(item.heading || item.title || "");
          const text = esc(item.body || "");
          const imageId = item.imageId || (i === 0 ? content.imageId || "" : "");
          const url = imgUrl(ctx, imageId);
          const alt = esc(item.imageAlt || content.imageAlt || "");
          const hasImage = Boolean(url && alt);
          const large = i === 0 ? " bento-cell-large" : "";
          return `
          <article class="bento-cell${large}">
            ${hasImage ? `<div class="bento-image"><img src="${esc(url)}" alt="${alt}" loading="lazy" decoding="async">${imageCredit(ctx, imageId)}</div>` : `<div class="bento-icon-chip">${bentoIcon(item.icon)}</div>`}
            ${title ? `<h3>${title}</h3>` : ""}
            ${text ? `<p>${text}</p>` : ""}
          </article>`;
        })
        .join("");
      return `
        <section class="feature bento" style="--space-unit:${space(density)};--radius:${radius(rad)};" aria-labelledby="${id}-heading">
          <div class="bento-inner">
            ${heading ? `<h2 id="${id}-heading">${heading}</h2>` : ""}
            ${body ? `<p class="bento-body">${body}</p>` : ""}
            <div class="bento-grid">${cells}
            </div>
          </div>
        </section>
      `;
    },
    css: `
      .feature.bento { padding:calc(var(--space-unit) * 3) 0; background:var(--bg); color:var(--ink); }
      .feature.bento > * { max-width:1120px; margin:0 auto; padding:0 var(--space-unit); }
      .bento-inner h2 { font-family:var(--font-display); text-align:center; margin:0 0 calc(var(--space-unit) * 1); font-size:clamp(1.5rem,2vw + 0.75rem,2rem); color:var(--ink); }
      .bento-body { font-family:var(--font-body); text-align:center; margin:0 auto calc(var(--space-unit) * 2); max-width:60ch; line-height:1.6; color:var(--ink); font-size:clamp(1rem,1.25vw + 0.5rem,1.25rem); }
      .bento-grid { display:grid; grid-template-columns:1fr; gap:calc(var(--space-unit) * 1); }
      .bento-cell { background:var(--surface); border-radius:var(--radius); padding:calc(var(--space-unit) * 1.5); }
      .bento-cell h3 { font-family:var(--font-display); margin:0 0 calc(var(--space-unit) * 0.5); font-size:clamp(1.1rem,1.5vw + 0.5rem,1.35rem); color:var(--ink); }
      .bento-cell p { font-family:var(--font-body); margin:0; line-height:1.6; color:var(--ink); }
      .bento-icon-chip { width:2.75rem; height:2.75rem; display:flex; align-items:center; justify-content:center; background:var(--bg); color:var(--brand); border-radius:calc(var(--radius) * 0.5); margin-bottom:calc(var(--space-unit) * 1); }
      .bento-icon { width:1.5rem; height:1.5rem; }
      .bento-image { border-radius:calc(var(--radius) * 0.75); overflow:hidden; margin-bottom:calc(var(--space-unit) * 1); background:var(--bg); }
      .bento-image img { width:100%; height:auto; display:block; }
      .bento-cell .image-credit { font-family:var(--font-body); font-size:clamp(0.75rem,0.8vw + 0.2rem,0.8rem); color:var(--muted); margin-top:calc(var(--space-unit) * 0.5); }
      @media (min-width:700px) {
        .bento-grid { grid-template-columns:repeat(4, 1fr); }
        .bento-cell-large { grid-column:span 2; grid-row:span 2; }
        .bento-cell-large h3 { font-size:clamp(1.35rem,2vw + 0.5rem,1.75rem); }
      }
    `,
  },
  editorial: {
    // Editorial e-commerce layout, after Zakaria Ourhou: headline and
    // body copy set in columns, the main product image on the right,
    // a rail of small image cards on the left. Without cards it reads
    // as a magazine frame — one image, big title, lots of air.
    render(ctx) {
      const { content, density, radius: rad } = ctx;
      const heading = esc(content.heading || "");
      const body = esc(content.body || "");
      const imageId = content.imageId || "";
      const url = imgUrl(ctx, imageId);
      const alt = esc(content.imageAlt || "");
      const hasImage = Boolean(url && alt);
      const cards = (Array.isArray(content.items) ? content.items : []).filter((it) => imgUrl(ctx, it.imageId));
      if (!heading && !hasImage) return "";
      const id = sectionId(content);
      return `
        <section class="feature editorial" style="--space-unit:${space(density)};--radius:${radius(rad)};" aria-labelledby="${id}-heading">
          <div class="editorial-grid${cards.length ? "" : " no-rail"}">
            ${cards.length ? `<div class="editorial-rail">${cards.map((it) => `<figure class="editorial-card"><img src="${esc(imgUrl(ctx, it.imageId))}" alt="${esc(it.imageAlt || it.alt || "")}" loading="lazy" decoding="async">${it.name ? `<figcaption>${esc(it.name)}</figcaption>` : ""}</figure>`).join("")}</div>` : ""}
            <div class="editorial-text">
              <h2 id="${id}-heading">${heading}</h2>
              ${body ? `<p class="editorial-body">${body}</p>` : ""}
            </div>
            ${hasImage ? `<div class="editorial-image"><img src="${esc(url)}" alt="${alt}" loading="lazy" decoding="async">${imageCredit(ctx, imageId)}</div>` : ""}
          </div>
        </section>
      `;
    },
    css: `
      .feature.editorial { padding:calc(var(--space-unit) * 4) 0; background:var(--bg); color:var(--ink); }
      .feature.editorial > * { max-width:1240px; margin:0 auto; padding:0 var(--space-unit); }
      .editorial-grid { display:grid; grid-template-columns:1fr; gap:calc(var(--space-unit) * 2); align-items:start; }
      @media (min-width:1024px) {
        .editorial-grid { grid-template-columns:230px 1fr 1.05fr; }
        .editorial-grid.no-rail { grid-template-columns:1fr 1.05fr; }
      }
      .editorial-rail { display:flex; flex-direction:column; gap:calc(var(--space-unit) * 1); }
      .editorial-card { margin:0; border-radius:var(--radius); overflow:hidden; background:var(--surface); }
      .editorial-card img { width:100%; height:auto; display:block; }
      .editorial-card figcaption { font-family:var(--font-body); font-size:clamp(0.85rem,1vw + 0.25rem,0.95rem); color:var(--muted); margin:calc(var(--space-unit) * 0.5); }
      .editorial-text h2 { font-family:var(--font-display); margin:0 0 calc(var(--space-unit) * 1.5); font-size:clamp(2rem,3.5vw + 0.75rem,3.25rem); line-height:1.08; color:var(--ink); }
      .editorial-body { font-family:var(--font-body); font-size:clamp(1rem,1.15vw + 0.4rem,1.15rem); line-height:1.75; color:var(--ink); margin:0; }
      @media (min-width:700px) { .editorial-body { columns:2; column-gap:calc(var(--space-unit) * 2); } }
      .editorial-image img { width:100%; height:auto; display:block; border-radius:var(--radius); }
      .image-credit { font-family:var(--font-body); font-size:clamp(0.75rem,0.8vw + 0.2rem,0.8rem); color:var(--muted); margin-top:calc(var(--space-unit) * 0.5); }
    `,
  },
};
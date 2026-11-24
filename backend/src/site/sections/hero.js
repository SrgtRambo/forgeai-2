// Hero section.
// Variants: split-image (text left, image right), full-bleed (image background, text overlay with scrim), editorial (large heading, offset image, stat row).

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

export const type = "hero";
export const variants = {
  centered: {
    render(ctx) {
      const { content, density, radius: rad } = ctx;
      const heading = esc(content.heading || "Your business, online.");
      const body = esc(content.body || "");
      const imageId = content.imageId || "";
      const url = imgUrl(ctx, imageId);
      const alt = esc(content.imageAlt || "");
      const hasImage = Boolean(url && alt);
      return `
        <section class="hero centered" style="--space-unit:${space(density)};--radius:${radius(rad)};" aria-labelledby="hero-heading">
          <h1 id="hero-heading">${heading}</h1>
          ${body ? `<p class="hero-body">${body}</p>` : ""}
          ${hasImage ? `<div class="hero-image"><img src="${esc(url)}" alt="${alt}" loading="lazy" decoding="async">${imageCredit(ctx, imageId)}</div>` : ""}
        </section>
      `;
    },
    css: `
      .hero.centered { padding:calc(var(--space-unit) * 4) 0 calc(var(--space-unit) * 3); text-align:center; color:var(--ink); background:radial-gradient(ellipse 70% 55% at 50% -5%, color-mix(in srgb, var(--brand) 22%, transparent), transparent 70%), var(--bg); }
      .hero.centered > * { max-width:880px; margin:0 auto; padding:0 var(--space-unit); }
      .hero.centered h1 { font-family:var(--font-display); margin:0 0 calc(var(--space-unit) * 1.25); font-size:clamp(2.6rem,6vw,5rem); line-height:1.05; color:var(--ink); }
      .hero.centered .hero-body { margin:0 auto calc(var(--space-unit) * 2); max-width:56ch; }
      .hero.centered .hero-image { margin-top:calc(var(--space-unit) * 2); border-radius:var(--radius); overflow:hidden; background:var(--surface); }
      .hero.centered .hero-image img { width:100%; height:auto; display:block; border-radius:var(--radius); }
    `,
  },
  "split-image": {
    render(ctx) {
      const { content, palette, density, radius: rad, motion } = ctx;
      const heading = esc(content.heading || "Your business, online.");
      const body = esc(content.body || "");
      const imageId = content.imageId || "";
      const url = imgUrl(ctx, imageId);
      const alt = esc(content.imageAlt || "");
      const hasImage = Boolean(url && alt);
      return `
        <section class="hero split-image" style="--space-unit:${space(density)};--radius:${radius(rad)};" aria-labelledby="hero-heading">
          <h1 id="hero-heading">${heading}</h1>
          ${body ? `<p class="hero-body">${body}</p>` : ""}
          ${hasImage ? `<div class="hero-image"><img src="${esc(url)}" alt="${alt}" loading="lazy" decoding="async">${imageCredit(ctx, imageId)}</div>` : ""}
        </section>
      `;
    },
    css: `
      .hero.split-image { padding:calc(var(--space-unit) * 3) 0; background:var(--bg); color:var(--ink); }
      .hero.split-image > * { max-width:1120px; margin:0 auto; padding:0 var(--space-unit); }
      .hero h1 { font-family:var(--font-display); margin:0 0 calc(var(--space-unit) * 1.25); font-size:clamp(2.25rem,4.5vw + 1rem,4rem); line-height:1.08; color:var(--ink); }
      .hero-body { font-family:var(--font-body); margin:0 0 calc(var(--space-unit) * 2); font-size:clamp(1rem,1.25vw + 0.5rem,1.25rem); line-height:1.6; color:var(--ink); max-width:60ch; }
      .hero-image { margin-top:calc(var(--space-unit) * 2); border-radius:var(--radius); overflow:hidden; background:var(--surface); }
      .hero-image img { width:100%; height:auto; display:block; border-radius:var(--radius); }
      .image-credit { font-family:var(--font-body); font-size:clamp(0.75rem,0.8vw + 0.2rem,0.8rem); color:var(--muted); margin-top:calc(var(--space-unit) * 0.5); }
      @media (min-width:700px) {
        .hero.split-image { display:grid; grid-template-columns:1fr 1fr; gap:calc(var(--space-unit) * 2); align-items:center; }
        .hero-image { margin-top:0; }
      }
    `,
  },
  "full-bleed": {
    render(ctx) {
      const { content, palette, density, radius: rad, motion } = ctx;
      const heading = esc(content.heading || "Your business, online.");
      const body = esc(content.body || "");
      const imageId = content.imageId || "";
      const url = imgUrl(ctx, imageId);
      const alt = esc(content.imageAlt || "");
      const hasImage = Boolean(url && alt);
      return `
        <section class="hero full-bleed" style="--space-unit:${space(density)};--radius:${radius(rad)};" aria-labelledby="hero-heading">
          ${hasImage ? `<div class="hero-bg"><img src="${esc(url)}" alt="${alt}" loading="lazy" decoding="async"></div>` : ""}
          <div class="hero-content">
            ${imageCredit(ctx, imageId)}
            <h1 id="hero-heading">${heading}</h1>
            ${body ? `<p class="hero-body">${body}</p>` : ""}
          </div>
        </section>
      `;
    },
    css: `
      .hero.full-bleed { position:relative; padding:0; overflow:hidden; background:var(--surface); color:var(--ink); }
      .hero-bg { position:absolute; inset:0; z-index:0; }
      .hero-bg img { width:100%; height:100%; object-fit:cover; display:block; }
      .hero-bg::after { content:''; position:absolute; inset:0; background:rgba(0,0,0,0.35); }
      .hero-content { position:relative; z-index:1; padding:calc(var(--space-unit) * 4) var(--space-unit); max-width:1120px; margin:0 auto; text-align:center; }
      .hero-content h1 { font-family:var(--font-display); margin:0 0 calc(var(--space-unit) * 1.25); font-size:clamp(2.25rem,4.5vw + 1rem,4rem); line-height:1.08; color:#ffffff; }
      .hero-body { font-family:var(--font-body); margin:0 auto calc(var(--space-unit) * 2); font-size:clamp(1rem,1.25vw + 0.5rem,1.25rem); line-height:1.6; color:#ffffff; max-width:60ch; }
    `,
  },
  particles: {
    // Full-bleed hero plus a canvas layer of slow floating dust in the
    // brand/accent colors (app.js animates it). The canvas is emitted
    // only when the spec allows motion; otherwise this renders exactly
    // like full-bleed. Technique adapted from a Code Wars CSS reel.
    render(ctx) {
      const { content, density, radius: rad, motion } = ctx;
      const heading = esc(content.heading || "Your business, online.");
      const body = esc(content.body || "");
      const imageId = content.imageId || "";
      const url = imgUrl(ctx, imageId);
      const alt = esc(content.imageAlt || "");
      const hasImage = Boolean(url && alt);
      return `
        <section class="hero particles" style="--space-unit:${space(density)};--radius:${radius(rad)};" aria-labelledby="hero-heading">
          ${hasImage ? `<div class="hero-bg"><img src="${esc(url)}" alt="${alt}" loading="lazy" decoding="async"></div>` : ""}
          ${motion === "subtle" ? `<canvas class="hero-particles" aria-hidden="true"></canvas>` : ""}
          <div class="hero-content">
            ${imageCredit(ctx, imageId)}
            <h1 id="hero-heading">${heading}</h1>
            ${body ? `<p class="hero-body">${body}</p>` : ""}
          </div>
        </section>
      `;
    },
    css: `
      .hero.particles { position:relative; padding:0; overflow:hidden; background:var(--surface); color:var(--ink); }
      .hero.particles .hero-bg { position:absolute; inset:0; z-index:0; }
      .hero.particles .hero-bg img { width:100%; height:100%; object-fit:cover; display:block; }
      .hero.particles .hero-bg::after { content:''; position:absolute; inset:0; background:rgba(0,0,0,0.35); }
      .hero-particles { position:absolute; inset:0; z-index:1; width:100%; height:100%; pointer-events:none; }
      .hero.particles .hero-content { position:relative; z-index:2; padding:calc(var(--space-unit) * 4) var(--space-unit); max-width:1120px; margin:0 auto; text-align:center; }
      .hero.particles .hero-content h1 { font-family:var(--font-display); margin:0 0 calc(var(--space-unit) * 1.25); font-size:clamp(2.25rem,4.5vw + 1rem,4rem); line-height:1.08; color:#ffffff; text-shadow:0 2px 30px var(--glow); }
      .hero.particles .hero-body { font-family:var(--font-body); margin:0 auto; font-size:clamp(1rem,1.25vw + 0.5rem,1.25rem); line-height:1.6; color:#ffffff; max-width:60ch; }
    `,
  },
  editorial: {
    render(ctx) {
      const { content, palette, density, radius: rad } = ctx;
      const heading = esc(content.heading || "Your business, online.");
      const body = esc(content.body || "");
      const stat = esc(content.stat || "");
      const statLabel = esc(content.statLabel || "");
      const imageId = content.imageId || "";
      const url = imgUrl(ctx, imageId);
      const alt = esc(content.imageAlt || "");
      const hasImage = Boolean(url && alt);
      return `
        <section class="hero editorial" style="--space-unit:${space(density)};--radius:${radius(rad)};" aria-labelledby="hero-heading">
          <h1 id="hero-heading">${heading}</h1>
          ${body ? `<p class="hero-body">${body}</p>` : ""}
          ${stat ? `<div class="hero-stat"><strong>${stat}</strong><span>${statLabel}</span></div>` : ""}
          ${hasImage ? `<div class="hero-image"><img src="${esc(url)}" alt="${alt}" loading="lazy" decoding="async">${imageCredit(ctx, imageId)}</div>` : ""}
        </section>
      `;
    },
    css: `
      .hero.editorial { padding:calc(var(--space-unit) * 3) 0; background:var(--bg); color:var(--ink); }
      .hero.editorial > * { max-width:1120px; margin:0 auto; padding:0 var(--space-unit); }
      .hero h1 { font-family:var(--font-display); margin:0 0 calc(var(--space-unit) * 1.25); font-size:clamp(2.6rem,6vw,5rem); line-height:1.1; color:var(--ink); }
      .hero-body { font-family:var(--font-body); margin:0 0 calc(var(--space-unit) * 1.5); font-size:clamp(1rem,1.25vw + 0.5rem,1.25rem); line-height:1.6; color:var(--ink); max-width:55ch; }
      .hero-stat { margin:calc(var(--space-unit) * 2) 0; padding:calc(var(--space-unit) * 1.25); background:var(--surface); border-radius:var(--radius); text-align:center; }
      .hero-stat strong { font-family:var(--font-display); font-size:clamp(1.5rem,2vw + 0.75rem,2rem); color:var(--brand); display:block; }
      .hero-stat span { font-family:var(--font-body); color:var(--muted); font-size:clamp(0.85rem,1vw + 0.25rem,1rem); }
      .hero-image { margin-top:calc(var(--space-unit) * 2); border-radius:var(--radius); overflow:hidden; background:var(--surface); }
      .hero-image img { width:100%; height:auto; display:block; border-radius:var(--radius); }
      .image-credit { font-family:var(--font-body); font-size:clamp(0.75rem,0.8vw + 0.2rem,0.8rem); color:var(--muted); margin-top:calc(var(--space-unit) * 0.5); }
      @media (min-width:700px) {
        .hero.editorial { display:grid; grid-template-columns:1fr 320px; gap:calc(var(--space-unit) * 3); align-items:start; }
        .hero-image { margin-top:0; }
      }
    `,
  },
};

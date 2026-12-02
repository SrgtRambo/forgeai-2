// Gallery section.
// Variants: masonry, grid.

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
function itemCredit(ctx, id) {
  const c = (ctx.imageCredits && ctx.imageCredits[id]) || {};
  if (!c.photographer) return "";
  return `<p class="image-credit">Photo by ${esc(c.photographer)} on ${c.provider === "unsplash" ? "Unsplash" : c.provider || "Stock"}</p>`;
}
function sectionId(content) {
  return `gallery-${esc((content.sectionId || "gallery").toLowerCase().replace(/[^a-z0-9]+/g, "-"))}`;
}

export const type = "gallery";
export const variants = {
  masonry: {
    render(ctx) {
      const { content, images, density, radius: rad } = ctx;
      const heading = esc(content.heading || "Gallery");
      // No photo, no tile: an item whose photo never resolved renders
      // nothing — an <img src=""> is a broken frame, not a gallery
      // (the converter normally drops such items first; this is the
      // template's own guard for any spec that still carries one).
      const items = (Array.isArray(content.items) ? content.items : []).filter((item) => imgUrl(ctx, item.imageId));
      if (!items.length) return "";
      const id = sectionId(content);
      return `
        <section class="gallery masonry" style="--space-unit:${space(density)};--radius:${radius(rad)};" aria-labelledby="${id}-heading">
          <h2 id="${id}-heading">${heading}</h2>
          <div class="gallery-masonry">
            ${items
              .map((item) => {
                const url = imgUrl(ctx, item.imageId);
                const alt = esc(item.alt || "");
                return `<figure class="gallery-item"><img src="${esc(url)}" alt="${alt}" loading="lazy" decoding="async"><figcaption>${esc(item.caption || "")}</figcaption>${itemCredit(ctx, item.imageId)}</figure>`;
              })
              .join("")}
          </div>
        </section>
      `;
    },
    css: `
      .gallery.masonry { padding:calc(var(--space-unit) * 3) 0; background:var(--bg); color:var(--ink); }
      .gallery.masonry > * { max-width:1120px; margin:0 auto; padding:0 var(--space-unit); }
      .gallery h2 { font-family:var(--font-display); margin:0 0 calc(var(--space-unit) * 2); font-size:clamp(1.5rem,2vw + 0.75rem,2rem); color:var(--ink); text-align:center; }
      .gallery-masonry { column-count:2; column-gap:calc(var(--space-unit) * 1); }
      .gallery-item { display:inline-block; width:100%; margin-bottom:calc(var(--space-unit) * 1); break-inside:avoid; }
      /* Layout shift (design-terms reel): the frame is reserved at
         4:3 before the photo arrives, so the page never jumps. */
      .gallery-item img { width:100%; height:auto; display:block; border-radius:var(--radius); background:var(--surface); aspect-ratio:4 / 3; object-fit:cover; }
      .gallery-item figcaption { font-family:var(--font-body); margin:calc(var(--space-unit) * 0.5) 0 0; font-size:clamp(0.85rem,1vw + 0.25rem,0.95rem); color:var(--muted); }
      .image-credit { font-family:var(--font-body); font-size:clamp(0.75rem,0.8vw + 0.2rem,0.8rem); color:var(--muted); margin-top:calc(var(--space-unit) * 0.5); }
      @media (min-width:700px) { .gallery-masonry { column-count:3; } }
    `,
  },
  carousel: {
    render(ctx) {
      const { content, images, density, radius: rad } = ctx;
      const heading = esc(content.heading || "Gallery");
      // No photo, no tile (see masonry).
      const items = (Array.isArray(content.items) ? content.items : []).filter((item) => imgUrl(ctx, item.imageId));
      if (!items.length) return "";
      const id = sectionId(content);
      return `
        <section class="gallery carousel" style="--space-unit:${space(density)};--radius:${radius(rad)};" aria-labelledby="${id}-heading">
          <h2 id="${id}-heading">${heading}</h2>
          <div class="gallery-carousel">
            ${items
              .map((item) => {
                const url = imgUrl(ctx, item.imageId);
                const alt = esc(item.alt || "");
                return `<figure class="gallery-slide"><img src="${esc(url)}" alt="${alt}" loading="lazy" decoding="async"><figcaption>${esc(item.caption || "")}</figcaption>${itemCredit(ctx, item.imageId)}</figure>`;
              })
              .join("")}
          </div>
        </section>
      `;
    },
    css: `
      .gallery.carousel { padding:calc(var(--space-unit) * 3) 0; background:var(--bg); color:var(--ink); }
      .gallery.carousel > * { max-width:1120px; margin:0 auto; padding:0 var(--space-unit); }
      .gallery-carousel { display:flex; gap:calc(var(--space-unit) * 1); overflow-x:auto; overscroll-behavior-x:contain; scroll-snap-type:x mandatory; padding-bottom:calc(var(--space-unit) * 0.5); }
      .gallery-slide { flex:0 0 78%; scroll-snap-align:start; margin:0; }
      .gallery-slide img { width:100%; aspect-ratio:4/3; object-fit:cover; display:block; border-radius:var(--radius); background:var(--surface); }
      .gallery-slide figcaption { font-family:var(--font-body); margin:calc(var(--space-unit) * 0.5) 0 0; font-size:clamp(0.85rem,1vw + 0.25rem,0.95rem); color:var(--muted); }
      @media (min-width:700px) { .gallery-slide { flex-basis:46%; } }
      @media (min-width:1024px) { .gallery-slide { flex-basis:31%; } }
    `,
  },
  grid: {
    render(ctx) {
      const { content, images, density, radius: rad } = ctx;
      const heading = esc(content.heading || "Gallery");
      // No photo, no tile (see masonry).
      const items = (Array.isArray(content.items) ? content.items : []).filter((item) => imgUrl(ctx, item.imageId));
      if (!items.length) return "";
      const id = sectionId(content);
      return `
        <section class="gallery grid" style="--space-unit:${space(density)};--radius:${radius(rad)};" aria-labelledby="${id}-heading">
          <h2 id="${id}-heading">${heading}</h2>
          <div class="gallery-grid">
            ${items
              .map((item) => {
                const url = imgUrl(ctx, item.imageId);
                const alt = esc(item.alt || "");
                return `<figure class="gallery-item"><img src="${esc(url)}" alt="${alt}" loading="lazy" decoding="async"><figcaption>${esc(item.caption || "")}</figcaption>${itemCredit(ctx, item.imageId)}</figure>`;
              })
              .join("")}
          </div>
        </section>
      `;
    },
    css: `
      .gallery.grid { padding:calc(var(--space-unit) * 3) 0; background:var(--surface); color:var(--ink); }
      .gallery.grid > * { max-width:1120px; margin:0 auto; padding:0 var(--space-unit); }
      .gallery h2 { font-family:var(--font-display); margin:0 0 calc(var(--space-unit) * 2); font-size:clamp(1.5rem,2vw + 0.75rem,2rem); color:var(--ink); text-align:center; }
      .gallery-grid { display:grid; grid-template-columns:repeat(auto-fill,minmax(200px,1fr)); gap:calc(var(--space-unit) * 1); }
      .gallery-item { border-radius:var(--radius); overflow:hidden; background:var(--bg); }
      .gallery-item img { width:100%; height:auto; display:block; border-radius:var(--radius); aspect-ratio:4 / 3; object-fit:cover; }
      .gallery-item figcaption { font-family:var(--font-body); margin:calc(var(--space-unit) * 0.5) 0 0; font-size:clamp(0.85rem,1vw + 0.25rem,0.95rem); color:var(--muted); }
      .image-credit { font-family:var(--font-body); font-size:clamp(0.75rem,0.8vw + 0.2rem,0.8rem); color:var(--muted); margin-top:calc(var(--space-unit) * 0.5); }
    `,
  },
  arc: {
    // Warped gallery, after Zakaria Ourhou's "premium studio" formula:
    // a CSS-only perspective fan — items rotate and rise toward the
    // center. Flattens to a plain row on mobile, under reduced motion,
    // or when the spec's motion is off. Zero JS.
    render(ctx) {
      const { content, density, radius: rad, motion } = ctx;
      const heading = esc(content.heading || "Gallery");
      const items = (Array.isArray(content.items) ? content.items : []).filter((it) => imgUrl(ctx, it.imageId));
      if (!items.length) return "";
      const id = sectionId(content);
      return `
        <section class="gallery arc${motion === "subtle" ? "" : " arc-flat"}" style="--space-unit:${space(density)};--radius:${radius(rad)};" aria-labelledby="${id}-heading">
          <h2 id="${id}-heading">${heading}</h2>
          <div class="gallery-arc-row">
            ${items.map((item) => `<figure class="gallery-item"><img src="${esc(imgUrl(ctx, item.imageId))}" alt="${esc(item.alt || "")}" loading="lazy" decoding="async"><figcaption>${esc(item.caption || "")}</figcaption>${itemCredit(ctx, item.imageId)}</figure>`).join("")}
          </div>
        </section>
      `;
    },
    css: `
      .gallery.arc { padding:calc(var(--space-unit) * 3) 0; background:var(--bg); color:var(--ink); overflow:hidden; }
      .gallery.arc > * { max-width:1240px; margin:0 auto; padding:0 var(--space-unit); }
      .gallery.arc h2 { font-family:var(--font-display); margin:0 0 calc(var(--space-unit) * 2); font-size:clamp(1.5rem,2vw + 0.75rem,2rem); color:var(--ink); text-align:center; }
      .gallery-arc-row { display:flex; gap:calc(var(--space-unit) * 1); justify-content:center; align-items:flex-start; flex-wrap:wrap; perspective:900px; }
      .gallery.arc .gallery-item { flex:0 1 210px; border-radius:var(--radius); overflow:hidden; background:var(--surface); margin:0; }
      .gallery.arc .gallery-item img { width:100%; height:auto; display:block; border-radius:var(--radius); aspect-ratio:4 / 3; object-fit:cover; }
      .gallery.arc .gallery-item figcaption { font-family:var(--font-body); margin:calc(var(--space-unit) * 0.5); font-size:clamp(0.85rem,1vw + 0.25rem,0.95rem); color:var(--muted); }
      @media (min-width:900px) and (prefers-reduced-motion: no-preference) {
        .gallery.arc:not(.arc-flat) .gallery-item:nth-child(5n+1) { transform:translateY(16px) rotate(-5deg); }
        .gallery.arc:not(.arc-flat) .gallery-item:nth-child(5n+2) { transform:translateY(6px) rotate(-2.5deg); }
        .gallery.arc:not(.arc-flat) .gallery-item:nth-child(5n+4) { transform:translateY(6px) rotate(2.5deg); }
        .gallery.arc:not(.arc-flat) .gallery-item:nth-child(5n) { transform:translateY(16px) rotate(5deg); }
      }
    `,
  },
  horizontal: {
    render(ctx) {
      const { content, density, radius: rad } = ctx;
      const heading = esc(content.heading || "Gallery");
      const items = (Array.isArray(content.items) ? content.items : []).filter((item) => imgUrl(ctx, item.imageId));
      if (!items.length) return "";
      const id = sectionId(content);
      const animated = ctx.motion === "subtle" && items.length > 1;
      return `
        <section class="gallery horizontal${animated ? "" : " hscroll-static"}" style="--space-unit:${space(density)};--radius:${radius(rad)};--panels:${items.length};" aria-labelledby="${id}-heading">
          <div class="hscroll-sticky">
            <h2 id="${id}-heading">${heading}</h2>
            <div class="hscroll-track">
              ${items.map((item) => `<figure class="hscroll-item"><img src="${esc(imgUrl(ctx, item.imageId))}" alt="${esc(item.alt || "")}" loading="lazy" decoding="async"><figcaption>${esc(item.caption || "")}</figcaption>${itemCredit(ctx, item.imageId)}</figure>`).join("")}
            </div>
          </div>
        </section>
      `;
    },
    css: `
      .gallery.horizontal { background:var(--bg); color:var(--ink); height:calc(var(--panels) * 90vh); padding:0; }
      .gallery.horizontal .hscroll-sticky { position:sticky; top:0; height:100vh; overflow:hidden; display:flex; flex-direction:column; justify-content:center; gap:calc(var(--space-unit) * 1.5); }
      .gallery.horizontal h2 { font-family:var(--font-display); margin:0; padding:0 var(--space-unit); font-size:clamp(1.5rem,2vw + 0.75rem,2rem); color:var(--ink); text-align:center; }
      .hscroll-track { display:flex; gap:calc(var(--space-unit) * 1.5); padding:0 8vw; will-change:transform; }
      .hscroll-item { flex:0 0 min(74vw, 540px); margin:0; }
      .hscroll-item img { width:100%; height:58vh; object-fit:cover; display:block; border-radius:var(--radius); background:var(--surface); }
      .hscroll-item figcaption { font-family:var(--font-body); margin:calc(var(--space-unit) * 0.5) 0 0; font-size:clamp(0.85rem,1vw + 0.25rem,0.95rem); color:var(--muted); }
      .gallery.horizontal.hscroll-static { height:auto; padding:calc(var(--space-unit) * 3) 0; }
      .hscroll-static .hscroll-sticky { position:static; height:auto; overflow:visible; }
      .hscroll-static .hscroll-track { overflow-x:auto; scroll-snap-type:x mandatory; will-change:auto; padding-bottom:calc(var(--space-unit) * 0.5); }
      .hscroll-static .hscroll-item { scroll-snap-align:center; }
      .hscroll-static .hscroll-item img { height:auto; aspect-ratio:4/3; }
    `,
  }

};
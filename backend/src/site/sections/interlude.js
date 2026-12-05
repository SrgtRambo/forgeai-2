// Full-bleed photo interlude.
// Variant: fullbleed — a near-full-screen photo that fills the viewport
// as you scroll in, with a review (or the business tagline) arriving
// after it. The sequence is PINNED (fx-kit.js, module 7, ScrollTrigger):
// the page stops while the photo rises into view, and only on continued
// scroll does the quote come up over it — photo first, quote second,
// never together. The pin timeline owns every transform: the CSS hides
// nothing, so without JS (or under reduced motion) the photo and quote
// simply render in place, fully readable. Synthesised by the converter
// mid-way down the home page from the plan's own gallery photo + first
// testimonial — never invented, never a stock stand-in. No photo, no
// interlude.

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

export const type = "interlude";
export const variants = {
  fullbleed: {
    render(ctx) {
      const { content, density, radius: rad } = ctx;
      const imageId = content.imageId || "";
      const url = imgUrl(ctx, imageId);
      const alt = esc(content.imageAlt || "");
      const quote = esc(content.quote || "");
      const attribution = esc(content.attribution || "");
      if (!url) return "";
      return `
        <section class="interlude fullbleed" data-reveal="interlude" style="--space-unit:${space(density)};--radius:${radius(rad)};" aria-labelledby="interlude-quote">
          <div class="interlude-media"><img src="${esc(url)}" alt="${alt}" loading="lazy" decoding="async"></div>
          <div class="interlude-overlay">
            ${quote ? `<blockquote id="interlude-quote" class="interlude-quote">&ldquo;${quote}&rdquo;</blockquote>` : ""}
            ${attribution ? `<p class="interlude-by">&mdash; ${attribution}</p>` : ""}
          </div>
          ${imageCredit(ctx, imageId)}
        </section>
      `;
    },
    css: `
      .interlude.fullbleed { position:relative; min-height:88vh; padding:0; overflow:hidden; display:flex; align-items:center; justify-content:center; background:var(--ink); color:#ffffff; }
      .interlude-media { position:absolute; inset:0; z-index:0; }
      /* The photo fills the band exactly: the pin timeline in fx-kit.js
         (module 7) moves .interlude-media up from below and settles the
         img's scale — no parallax drift here, or the two transforms
         would fight over the same image. */
      .interlude-media img { position:absolute; top:0; left:0; width:100%; height:100%; object-fit:cover; display:block; }
      .interlude-media::after { content:''; position:absolute; inset:0; background:linear-gradient(rgba(0,0,0,0.2), rgba(0,0,0,0.55)); }
      .interlude-overlay { position:relative; z-index:1; max-width:820px; margin:0 auto; padding:calc(var(--space-unit) * 4) var(--space-unit); text-align:center; }
      .interlude-quote { font-family:var(--font-display); margin:0; font-size:clamp(1.6rem,3vw + 0.75rem,2.6rem); line-height:1.25; color:#ffffff; }
      .interlude-by { margin:calc(var(--space-unit) * 1) 0 0; font-family:var(--font-mono, monospace); font-size:11px; letter-spacing:0.12em; text-transform:uppercase; color:rgba(255,255,255,0.8); }
      .interlude .image-credit { position:absolute; z-index:1; left:calc(var(--space-unit) * 1); bottom:calc(var(--space-unit) * 1); margin:0; color:rgba(255,255,255,0.75); }
      /* No hidden states in CSS: the pin timeline sets the photo and
         quote starting positions in JS only when ScrollTrigger runs.
         Without JS, or under reduced motion, both render in place. */
    `,
  },
};

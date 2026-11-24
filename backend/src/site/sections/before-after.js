// Before/after section: an image comparison slider (drag to reveal).
// Variants: slider. For businesses that visibly transform things.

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
function sectionId(content) {
  return `before-after-${esc((content.sectionId || "before-after").toLowerCase().replace(/[^a-z0-9]+/g, "-"))}`;
}

export const type = "before-after";
export const variants = {
  slider: {
    render(ctx) {
      const { content, density, radius: rad } = ctx;
      const heading = esc(content.heading || "Before & after");
      const body = esc(content.body || "");
      const beforeId = content.beforeImageId || content.imageId || "";
      const afterId = content.afterImageId || (Array.isArray(content.items) && content.items[1] && content.items[1].imageId) || beforeId;
      const beforeUrl = imgUrl(ctx, beforeId);
      const afterUrl = imgUrl(ctx, afterId);
      if (!beforeUrl && !afterUrl) return "";
      const id = sectionId(content);
      return `
        <section class="before-after slider" style="--space-unit:${space(density)};--radius:${radius(rad)};" aria-labelledby="${id}-heading">
          <h2 id="${id}-heading">${heading}</h2>
          ${body ? `<p class="ba-body">${body}</p>` : ""}
          <div class="ba-wrap" style="--pos:50%">
            <img class="ba-img" src="${esc(beforeUrl || afterUrl)}" alt="${esc(content.beforeAlt || "Before")}" loading="lazy" decoding="async">
            <img class="ba-img ba-after" src="${esc(afterUrl || beforeUrl)}" alt="${esc(content.afterAlt || "After")}" loading="lazy" decoding="async">
            <span class="ba-chip ba-chip-before">Before</span>
            <span class="ba-chip ba-chip-after">After</span>
            <input class="ba-range" type="range" min="0" max="100" value="50" aria-label="Reveal the after photo">
          </div>
        </section>
      `;
    },
    css: `
      .before-after.slider { padding:calc(var(--space-unit) * 3) 0; background:var(--bg); color:var(--ink); }
      .before-after.slider > * { max-width:1120px; margin:0 auto; padding:0 var(--space-unit); }
      .before-after h2 { font-family:var(--font-display); margin:0 0 calc(var(--space-unit) * 1); font-size:clamp(1.5rem,2vw + 0.75rem,2rem); color:var(--ink); text-align:center; }
      .ba-body { font-family:var(--font-body); text-align:center; color:var(--muted); max-width:60ch; margin:0 auto calc(var(--space-unit) * 2); }
      .ba-wrap { position:relative; border-radius:var(--radius); overflow:hidden; background:var(--surface); }
      .ba-img { width:100%; height:100%; aspect-ratio:16/10; object-fit:cover; display:block; }
      .ba-after { position:absolute; inset:0; clip-path:inset(0 0 0 var(--pos,50%)); }
      .ba-wrap::after { content:""; position:absolute; top:0; bottom:0; left:var(--pos,50%); width:2px; background:var(--bg); opacity:0.9; transform:translateX(-1px); pointer-events:none; }
      .ba-chip { position:absolute; top:calc(var(--space-unit) * 0.75); font-family:var(--font-body); font-size:0.8rem; font-weight:600; padding:0.25rem 0.6rem; border-radius:999px; background:var(--ink); color:var(--bg); opacity:0.85; pointer-events:none; }
      .ba-chip-before { left:calc(var(--space-unit) * 0.75); }
      .ba-chip-after { right:calc(var(--space-unit) * 0.75); }
      .ba-range { position:absolute; left:0; right:0; bottom:calc(var(--space-unit) * 0.75); width:calc(100% - var(--space-unit) * 3); margin:0 auto; accent-color:var(--brand); cursor:pointer; }
    `,
  },
};

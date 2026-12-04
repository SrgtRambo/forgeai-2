// CTA section.
// Variants: band, card, split-image.

import { isRealHref } from "../cta-targets.js";

const space = (d) => ({ compact: "0.85rem", regular: "1rem", airy: "1.25rem" })[d] || "1rem";
const radius = (r) => ({ sharp: "0.25rem", soft: "0.75rem", round: "1.5rem" })[r] || "0.75rem";
function esc(s) {
  return String(s ?? "").replace(
    /[&<>"']/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c],
  );
}
function sectionId(content) {
  return `cta-${esc((content.sectionId || "cta").toLowerCase().replace(/[^a-z0-9]+/g, "-"))}`;
}

// The section button: the content's own link when real, else the
// page's primary-action target. No label or no destination means no
// button — never a link to "#".
function ctaButton(ctx) {
  const { content } = ctx;
  if (!content.buttonLabel) return "";
  const fromContent = isRealHref(content.buttonHref);
  const href = fromContent ? content.buttonHref : (ctx.navCta ? ctx.navCta.href : "");
  if (!href) return "";
  // A booking target opens the booking modal instead of scrolling
  // (app.js); only when the href came from the resolved primary
  // action — a content-written href keeps its plain link behaviour.
  const opensBooking = !fromContent && ctx.navCta?.focusForm;
  return `<a href="${esc(href)}" class="btn"${opensBooking ? ` data-open-booking` : ""}>${esc(content.buttonLabel)}</a>`;
}

function imgUrl(ctx, id) {
  return (ctx.images && ctx.images[id]) || "";
}
function imageCredit(ctx, id) {
  const c = (ctx.imageCredits && ctx.imageCredits[id]) || {};
  if (!c.photographer) return "";
  return `<p class="image-credit">Photo by ${esc(c.photographer)} on ${c.provider === "unsplash" ? "Unsplash" : c.provider || "Stock"}</p>`;
}

export const type = "cta";
export const variants = {
  band: {
    render(ctx) {
      const { content, density, radius: rad } = ctx;
      const heading = esc(content.heading || "Get started today");
      const body = esc(content.body || "");
      const id = sectionId(content);
      return `
        <section class="cta band" style="--space-unit:${space(density)};--radius:${radius(rad)};" aria-labelledby="${id}-heading">
          <div class="cta-inner">
            <div class="cta-text">
              <h2 id="${id}-heading">${heading}</h2>
              ${body ? `<p>${body}</p>` : ""}
            </div>
            ${ctaButton(ctx)}
          </div>
        </section>
      `;
    },
    css: `
      .cta.band { padding:calc(var(--space-unit) * 2.5) 0; background:var(--brand); color:#ffffff; }
      .cta.band > * { max-width:1120px; margin:0 auto; padding:0 var(--space-unit); }
      .cta-inner { display:flex; flex-direction:column; gap:calc(var(--space-unit) * 1.5); align-items:center; text-align:center; }
      .cta-text h2 { font-family:var(--font-display); margin:0 0 calc(var(--space-unit) * 0.75); font-size:clamp(1.5rem,2vw + 0.75rem,2rem); color:#ffffff; }
      .cta-text p { font-family:var(--font-body); margin:0; font-size:clamp(1rem,1.25vw + 0.5rem,1.25rem); line-height:1.6; color:rgba(255,255,255,0.9); }
      /* The band button is white on the brand band — white text on a
         brand pill is unreadable when the brand is a mid-tone (the
         audit's dark-on-dark-teal button). This rule is .cta.band .btn
         (specificity 0,2,0) so it wins over the base .btn in buildCss
         "App overrides", which otherwise repaints it brand-on-brand. */
      .cta.band .btn { display:inline-block; background:#ffffff; color:var(--brand); text-decoration:none; padding:0.6rem calc(var(--space-unit) * 1.5); border-radius:var(--radius); font-family:var(--font-body); font-weight:600; font-size:clamp(0.9rem,1vw + 0.3rem,1rem); box-shadow:0 10px 24px -10px rgba(0,0,0,0.35); }
      .cta.band .btn:active { transform:scale(0.97); box-shadow:0 3px 10px -4px rgba(0,0,0,0.35); }
      .cta.band .btn:focus-visible { outline:2px solid #ffffff; outline-offset:2px; }
    `,
  },
  card: {
    render(ctx) {
      const { content, density, radius: rad } = ctx;
      const heading = esc(content.heading || "Get started today");
      const body = esc(content.body || "");
      const id = sectionId(content);
      return `
        <section class="cta card" style="--space-unit:${space(density)};--radius:${radius(rad)};" aria-labelledby="${id}-heading">
          <div class="cta-card">
            <h2 id="${id}-heading">${heading}</h2>
            ${body ? `<p>${body}</p>` : ""}
            ${ctaButton(ctx)}
          </div>
        </section>
      `;
    },
    css: `
      .cta.card { padding:calc(var(--space-unit) * 3) 0; background:var(--bg); color:var(--ink); }
      .cta.card > * { max-width:1120px; margin:0 auto; padding:0 var(--space-unit); }
      .cta-card { background:var(--surface); border:1px solid var(--muted); border-radius:var(--radius); padding:calc(var(--space-unit) * 2); text-align:center; max-width:560px; margin:0 auto; }
      .cta-card h2 { font-family:var(--font-display); margin:0 0 calc(var(--space-unit) * 0.75); font-size:clamp(1.5rem,2vw + 0.75rem,2rem); color:var(--ink); }
      .cta-card p { font-family:var(--font-body); margin:0 0 calc(var(--space-unit) * 1.5); font-size:clamp(1rem,1.25vw + 0.5rem,1.25rem); line-height:1.6; color:var(--ink); }
      .btn { display:inline-block; background:var(--brand); color:#ffffff; text-decoration:none; padding:0.6rem calc(var(--space-unit) * 1.5); border-radius:var(--radius); font-family:var(--font-body); font-weight:600; font-size:clamp(0.9rem,1vw + 0.3rem,1rem); }
      .btn:focus-visible { outline:2px solid var(--brand); outline-offset:2px; }
    `,
  },
  "split-image": {
    render(ctx) {
      const { content, density, radius: rad } = ctx;
      const heading = esc(content.heading || "Get started today");
      const body = esc(content.body || "");
      const id = sectionId(content);
      const imageId = content.imageId || "";
      const url = imgUrl(ctx, imageId);
      const alt = esc(content.imageAlt || "");
      return `
        <section class="cta split-image" style="--space-unit:${space(density)};--radius:${radius(rad)};" aria-labelledby="${id}-heading">
          <div class="cta-split">
            <div class="cta-text">
              <h2 id="${id}-heading">${heading}</h2>
              ${body ? `<p>${body}</p>` : ""}
              ${ctaButton(ctx)}
            </div>
            ${url ? `<div class="cta-image"><img src="${esc(url)}" alt="${alt}" loading="lazy" decoding="async">${imageCredit(ctx, imageId)}</div>` : ""}
          </div>
        </section>
      `;
    },
    css: `
      .cta.split-image { padding:calc(var(--space-unit) * 3) 0; background:var(--bg); color:var(--ink); }
      .cta.split-image > * { max-width:1120px; margin:0 auto; padding:0 var(--space-unit); }
      .cta-split { display:grid; grid-template-columns:1fr; gap:calc(var(--space-unit) * 2); align-items:center; }
      @media (min-width: 768px) { .cta-split { grid-template-columns:1.1fr 1fr; } }
      .cta.split-image .cta-text h2 { font-family:var(--font-display); margin:0 0 calc(var(--space-unit) * 0.75); font-size:clamp(1.5rem,2vw + 0.75rem,2.25rem); color:var(--ink); }
      .cta.split-image .cta-text p { font-family:var(--font-body); margin:0 0 calc(var(--space-unit) * 1.5); font-size:clamp(1rem,1.25vw + 0.5rem,1.25rem); line-height:1.6; color:var(--ink); }
      .cta-image img { width:100%; height:100%; max-height:420px; object-fit:cover; border-radius:var(--radius); }
      .cta.split-image .btn { display:inline-block; background:var(--brand); color:#ffffff; text-decoration:none; padding:0.6rem calc(var(--space-unit) * 1.5); border-radius:var(--radius); font-family:var(--font-body); font-weight:600; font-size:clamp(0.9rem,1vw + 0.3rem,1rem); }
      .cta.split-image .btn:focus-visible { outline:2px solid var(--brand); outline-offset:2px; }
    `,
  },
  glass: {
    // Frosted-glass card over a photo (or a brand gradient without one):
    // translucent surface + backdrop blur, glow-tinted shadow. Technique
    // adapted from a Code Wars CSS reel.
    render(ctx) {
      const { content, density, radius: rad } = ctx;
      const heading = esc(content.heading || "Get started today");
      const body = esc(content.body || "");
      const id = sectionId(content);
      const imageId = content.imageId || "";
      const url = imgUrl(ctx, imageId);
      const alt = esc(content.imageAlt || "");
      return `
        <section class="cta glass" style="--space-unit:${space(density)};--radius:${radius(rad)};" aria-labelledby="${id}-heading">
          ${url ? `<div class="cta-glass-bg"><img src="${esc(url)}" alt="${alt}" loading="lazy" decoding="async"></div>` : ""}
          <div class="cta-glass-card">
            <h2 id="${id}-heading">${heading}</h2>
            ${body ? `<p>${body}</p>` : ""}
            ${ctaButton(ctx)}
            ${imageCredit(ctx, imageId)}
          </div>
        </section>
      `;
    },
    css: `
      .cta.glass { position:relative; padding:calc(var(--space-unit) * 4) var(--space-unit); overflow:hidden; background:linear-gradient(135deg, color-mix(in srgb, var(--brand) 82%, #000000), color-mix(in srgb, var(--accent) 70%, #000000)); color:var(--ink); }
      .cta-glass-bg { position:absolute; inset:0; z-index:0; }
      .cta-glass-bg img { width:100%; height:100%; object-fit:cover; display:block; }
      .cta-glass-card { position:relative; z-index:1; max-width:560px; margin:0 auto; text-align:center; padding:calc(var(--space-unit) * 2); border-radius:var(--radius); background:color-mix(in srgb, var(--surface) 76%, transparent); -webkit-backdrop-filter:blur(14px) saturate(1.3); backdrop-filter:blur(14px) saturate(1.3); border:1px solid color-mix(in srgb, var(--surface) 65%, transparent); box-shadow:0 24px 60px -24px var(--glow); }
      .cta-glass-card h2 { font-family:var(--font-display); margin:0 0 calc(var(--space-unit) * 0.75); font-size:clamp(1.5rem,2vw + 0.75rem,2.25rem); color:var(--ink); }
      .cta-glass-card p { font-family:var(--font-body); margin:0 0 calc(var(--space-unit) * 1.5); font-size:clamp(1rem,1.25vw + 0.5rem,1.25rem); line-height:1.6; color:var(--ink); }
      .cta-glass-card .btn { display:inline-block; background:var(--brand); color:#ffffff; text-decoration:none; padding:0.6rem calc(var(--space-unit) * 1.5); border-radius:var(--radius); font-family:var(--font-body); font-weight:600; font-size:clamp(0.9rem,1vw + 0.3rem,1rem); }
      .cta-glass-card .btn:focus-visible { outline:2px solid var(--brand); outline-offset:2px; }
    `,
  },
  backdrop: {
    // Blurred-photo backdrop, from Charles Liu's background list:
    // the section's own photo, blurred and darkened behind the pitch —
    // the glass CTA's backdrop generalized to a full section. Without
    // a photo it falls back to the brand gradient.
    render(ctx) {
      const { content, density, radius: rad } = ctx;
      const heading = esc(content.heading || "Get started today");
      const body = esc(content.body || "");
      const imageId = content.imageId || "";
      const url = imgUrl(ctx, imageId);
      const id = sectionId(content);
      return `
        <section class="cta backdrop" style="--space-unit:${space(density)};--radius:${radius(rad)};" aria-labelledby="${id}-heading">
          ${url ? `<div class="cta-backdrop-bg"><img src="${esc(url)}" alt=""${ctx.motion === "subtle" ? " data-parallax" : ""} loading="lazy" decoding="async"></div>` : ""}
          <div class="cta-inner backdrop-inner">
            <h2 id="${id}-heading">${heading}</h2>
            ${body ? `<p>${body}</p>` : ""}
            ${ctaButton(ctx)}
          </div>
        </section>
      `;
    },
    css: `
      .cta.backdrop { position:relative; overflow:hidden; padding:calc(var(--space-unit) * 4) 0; background:linear-gradient(140deg, color-mix(in srgb, var(--brand) 82%, #000000), color-mix(in srgb, var(--accent) 68%, #000000)); color:#ffffff; text-align:center; }
      .cta-backdrop-bg { position:absolute; inset:0; }
      .cta-backdrop-bg img { width:100%; height:100%; object-fit:cover; display:block; filter:blur(7px) brightness(0.66); transform:scale(1.12); }
      .cta.backdrop .backdrop-inner { position:relative; z-index:1; max-width:760px; margin:0 auto; padding:0 var(--space-unit); display:flex; flex-direction:column; align-items:center; gap:calc(var(--space-unit) * 1.25); }
      .cta.backdrop h2 { font-family:var(--font-display); margin:0; font-size:clamp(1.75rem,3vw + 0.75rem,2.75rem); color:#ffffff; }
      .cta.backdrop p { font-family:var(--font-body); margin:0; font-size:clamp(1rem,1.25vw + 0.5rem,1.25rem); line-height:1.6; color:#ffffff; opacity:0.92; }
      .cta.backdrop .btn { background:#ffffff; color:var(--brand); }
    `,
  },
};
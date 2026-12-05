// Navigation section.
// Variants: split (logo left, links + CTA right), centered (logo above links), minimal (logo + one CTA).
// A link or CTA only renders when its destination is real: links
// without a destination are dropped, and the CTA falls back to the
// page's primary-action target (resolved in buildPage) instead of "#".
//
// Mobile (768px and below): every variant collapses to a hamburger
// toggle. The toggle button (class .nav-toggle, base styles in the
// template's base CSS) opens the links as a dropdown panel; app.js
// toggles .nav-open on the section. The desktop row never wraps or
// overflows: the menu is hidden until opened, so the top row is just
// the brand and the toggle.

import { isRealHref } from "../cta-targets.js";

const space = (d) => ({ compact: "0.85rem", regular: "1rem", airy: "1.25rem" })[d] || "1rem";
const radius = (r) => ({ sharp: "0.25rem", soft: "0.75rem", round: "1.5rem" })[r] || "0.75rem";

/** The nav CTA: the content's own link when real, else the resolved primary-action target. */
function navCta(ctx) {
  const { content } = ctx;
  const href = isRealHref(content.ctaHref) ? content.ctaHref : (ctx.navCta ? ctx.navCta.href : "");
  const label = content.ctaLabel || (ctx.navCta ? ctx.navCta.label : "");
  if (!label || !href) return "";
  // A booking target opens the booking modal instead of scrolling
  // (app.js); only when the href came from the resolved primary
  // action — a content-written href keeps its plain link behaviour.
  const opensBooking = !isRealHref(content.ctaHref) && ctx.navCta?.focusForm;
  return `<a href="${esc(href)}" class="nav-cta"${opensBooking ? ` data-open-booking` : ""}>${esc(label)}</a>`;
}

/** The hamburger: hidden on desktop by the base CSS, shown at 768px and below. */
function navToggle() {
  return `<button type="button" class="nav-toggle" aria-expanded="false" aria-controls="nav-menu" aria-label="Open menu"><span aria-hidden="true"></span><span aria-hidden="true"></span><span aria-hidden="true"></span></button>`;
}

/** The cart button, on shop sites only: opens the cart drawer
 *  (store.js wires [data-cart-open]). The count badge is filled by
 *  store.js from localStorage; without JS it reads 0 and still opens
 *  nothing — the drawer itself is rendered by buildPage. */
function cartButton(ctx) {
  if (!ctx.store) return "";
  return `<button type="button" class="cart-open" data-cart-open aria-label="Open shopping cart">Cart (<span data-cart-count>0</span>)</button>`;
}

function navLinks(ctx) {
  const { content, palette } = ctx;
  const links = (Array.isArray(content.links) ? content.links : [])
    .filter((l) => l && l.label && isRealHref(l.href));
  return `
    <div class="nav-menu" id="nav-menu">
      <nav class="nav-links" aria-label="Primary navigation">
        ${links.map((l) => `<a href="${esc(l.href)}">${esc(l.label)}</a>`).join("")}
      </nav>
      ${navCta(ctx)}
    </div>
  `;
}

function esc(s) {
  return String(s ?? "").replace(
    /[&<>"']/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c],
  );
}

export const type = "nav";
export const variants = {
  split: {
    render(ctx) {
      const { content, palette, density, radius: rad } = ctx;
      const brand = esc(content.brand || ctx.content.businessName || "Forge AI");
      return `
        <section class="nav-section split fx-header" style="--space-unit:${space(density)};--radius:${radius(rad)};" aria-labelledby="nav-heading">
          <h2 id="nav-heading" class="sr-only">Primary navigation</h2>
          <div class="nav-inner">
            <div class="nav-brand">${brand}</div>
            ${navToggle()}
            ${cartButton(ctx)}
            ${navLinks(ctx)}
          </div>
        </section>
      `;
    },
    css: `
      .nav-section { display:flex; align-items:center; padding:calc(var(--space-unit) * 1.5) 0; border-bottom:1px solid var(--muted); background:var(--surface); position:relative; }
      .nav-inner { display:flex; align-items:center; justify-content:space-between; width:100%; max-width:1120px; margin:0 auto; padding:0 var(--space-unit); gap:var(--space-unit); }
      .nav-brand { font-family:var(--font-display); font-weight:700; color:var(--ink); font-size:clamp(1.25rem,1.5vw + 0.5rem,1.75rem); text-decoration:none; min-width:0; }
      .nav-menu { display:flex; align-items:center; gap:calc(var(--space-unit) * 1.5); min-width:0; }
      .nav-links { display:flex; gap:calc(var(--space-unit) * 1.5); align-items:center; list-style:none; margin:0; padding:0; }
      .nav-links a { color:var(--ink); text-decoration:none; font-family:var(--font-body); font-size:clamp(0.9rem,1vw + 0.5rem,1.05rem); }
      .nav-links a:focus-visible { outline:2px solid var(--brand); outline-offset:2px; border-radius:var(--radius); }
      .nav-cta { background:var(--brand); color:#ffffff; padding:0.5rem calc(var(--space-unit) * 1.5); border-radius:var(--radius); text-decoration:none; font-family:var(--font-body); font-weight:600; font-size:clamp(0.85rem,1vw + 0.25rem,1rem); white-space:nowrap; }
      .nav-cta:focus-visible { outline:2px solid var(--brand); outline-offset:2px; }
      .cart-open { background:transparent; color:var(--ink); border:1px solid var(--muted); padding:0.5rem calc(var(--space-unit) * 1); border-radius:var(--radius); font-family:var(--font-body); font-weight:600; font-size:clamp(0.85rem,1vw + 0.25rem,1rem); cursor:pointer; white-space:nowrap; }
      .cart-open:focus-visible { outline:2px solid var(--brand); outline-offset:2px; }
      @media (max-width: 768px) {
        .nav-section { padding:calc(var(--space-unit) * 1) 0; }
        /* Full-screen menu (Brand Motion phone-first): the menu is a
           fixed overlay covering the viewport, not a dropdown under
           the header. Links are large and centred and arrive one
           after another under html.motion-ready; reduced motion or
           no JS shows them at once. The toggle stays visible above
           the overlay (it morphs to an X) so the menu always closes. */
        .nav-menu { display:none; position:fixed; inset:0; z-index:60; flex-direction:column; align-items:center; justify-content:center; gap:calc(var(--space-unit) * 0.5); background:var(--surface); padding:calc(var(--space-unit) * 4) var(--space-unit); }
        .nav-section.nav-open .nav-menu { display:flex; }
        .nav-section.nav-open .nav-toggle { position:relative; z-index:61; }
        .nav-menu .nav-links { flex-direction:column; align-items:center; gap:0; }
        .nav-menu .nav-links a { font-family:var(--font-display); font-size:clamp(1.75rem, 6vw, 2.5rem); font-weight:700; padding:calc(var(--space-unit) * 0.5) 0; border-bottom:0; }
        .nav-menu .nav-cta { margin-top:calc(var(--space-unit) * 1.5); padding:0.75rem calc(var(--space-unit) * 2); text-align:center; white-space:normal; }
        html.motion-ready .nav-section.nav-open .nav-menu .nav-links a { animation:fx-nav-link-in 500ms var(--spring-touch, cubic-bezier(0.22, 1.36, 0.36, 1)) both; }
        html.motion-ready .nav-section.nav-open .nav-menu .nav-links a:nth-child(2) { animation-delay:60ms; }
        html.motion-ready .nav-section.nav-open .nav-menu .nav-links a:nth-child(3) { animation-delay:120ms; }
        html.motion-ready .nav-section.nav-open .nav-menu .nav-links a:nth-child(4) { animation-delay:180ms; }
        html.motion-ready .nav-section.nav-open .nav-menu .nav-links a:nth-child(5) { animation-delay:240ms; }
        html.motion-ready .nav-section.nav-open .nav-menu .nav-links a:nth-child(6) { animation-delay:300ms; }
        html.motion-ready .nav-section.nav-open .nav-menu .nav-cta { animation:fx-nav-link-in 500ms var(--spring-touch, cubic-bezier(0.22, 1.36, 0.36, 1)) 320ms both; }
      }
      @keyframes fx-nav-link-in { from { opacity:0; transform:translateY(16px); } to { opacity:1; transform:none; } }
    `,
  },
  centered: {
    render(ctx) {
      const { content, density, radius: rad } = ctx;
      const brand = esc(content.brand || ctx.content.businessName || "Forge AI");
      return `
        <section class="nav-section centered fx-header" style="--space-unit:${space(density)};--radius:${radius(rad)};" aria-labelledby="nav-heading">
          <h2 id="nav-heading" class="sr-only">Primary navigation</h2>
          <div class="nav-inner centered-inner">
            <div class="nav-brand">${brand}</div>
            ${navToggle()}
            ${cartButton(ctx)}
          </div>
          ${navLinks(ctx)}
        </section>
      `;
    },
    css: `
      .nav-section.centered { text-align:center; padding:calc(var(--space-unit) * 1.5) 0; border-bottom:1px solid var(--muted); background:var(--surface); position:relative; }
      .centered-inner { width:100%; max-width:1120px; margin:0 auto calc(var(--space-unit) * 1.5); padding:0 var(--space-unit); position:relative; }
      .nav-brand { font-family:var(--font-display); font-weight:700; color:var(--ink); font-size:clamp(1.25rem,1.5vw + 0.5rem,1.75rem); margin-bottom:calc(var(--space-unit) * 0.75); display:block; }
      .centered-inner .nav-toggle { position:absolute; right:var(--space-unit); top:50%; transform:translateY(-50%); }
      .nav-menu { display:flex; align-items:center; justify-content:center; gap:calc(var(--space-unit) * 1.5); }
      .nav-links { display:flex; justify-content:center; gap:calc(var(--space-unit) * 1.5); flex-wrap:wrap; align-items:center; list-style:none; margin:0; padding:0; }
      .nav-links a { color:var(--ink); text-decoration:none; font-family:var(--font-body); font-size:clamp(0.9rem,1vw + 0.5rem,1.05rem); }
      .nav-links a:focus-visible { outline:2px solid var(--brand); outline-offset:2px; border-radius:var(--radius); }
      .nav-cta { background:var(--brand); color:#ffffff; padding:0.5rem calc(var(--space-unit) * 1.5); border-radius:var(--radius); text-decoration:none; font-family:var(--font-body); font-weight:600; font-size:clamp(0.85rem,1vw + 0.25rem,1rem); white-space:nowrap; }
      .nav-cta:focus-visible { outline:2px solid var(--brand); outline-offset:2px; }
      .cart-open { background:transparent; color:var(--ink); border:1px solid var(--muted); padding:0.5rem calc(var(--space-unit) * 1); border-radius:var(--radius); font-family:var(--font-body); font-weight:600; font-size:clamp(0.85rem,1vw + 0.25rem,1rem); cursor:pointer; white-space:nowrap; }
      .cart-open:focus-visible { outline:2px solid var(--brand); outline-offset:2px; }
      @media (max-width: 768px) {
        /* Full-screen menu (Brand Motion phone-first): same overlay
           as the split variant — fixed, covering the viewport, links
           large and centred, arriving one after another under
           html.motion-ready. The toggle is already absolutely
           positioned in this variant, so it only needs the z-index
           to stay above the overlay. */
        .nav-menu { display:none; position:fixed; inset:0; z-index:60; flex-direction:column; align-items:center; justify-content:center; gap:calc(var(--space-unit) * 0.5); background:var(--surface); padding:calc(var(--space-unit) * 4) var(--space-unit); }
        .nav-section.nav-open .nav-menu { display:flex; }
        .nav-section.nav-open .nav-toggle { z-index:61; }
        .nav-menu .nav-links { flex-direction:column; align-items:center; gap:0; }
        .nav-menu .nav-links a { font-family:var(--font-display); font-size:clamp(1.75rem, 6vw, 2.5rem); font-weight:700; padding:calc(var(--space-unit) * 0.5) 0; border-bottom:0; }
        .nav-menu .nav-cta { margin-top:calc(var(--space-unit) * 1.5); padding:0.75rem calc(var(--space-unit) * 2); text-align:center; white-space:normal; }
        html.motion-ready .nav-section.nav-open .nav-menu .nav-links a { animation:fx-nav-link-in 500ms var(--spring-touch, cubic-bezier(0.22, 1.36, 0.36, 1)) both; }
        html.motion-ready .nav-section.nav-open .nav-menu .nav-links a:nth-child(2) { animation-delay:60ms; }
        html.motion-ready .nav-section.nav-open .nav-menu .nav-links a:nth-child(3) { animation-delay:120ms; }
        html.motion-ready .nav-section.nav-open .nav-menu .nav-links a:nth-child(4) { animation-delay:180ms; }
        html.motion-ready .nav-section.nav-open .nav-menu .nav-links a:nth-child(5) { animation-delay:240ms; }
        html.motion-ready .nav-section.nav-open .nav-menu .nav-links a:nth-child(6) { animation-delay:300ms; }
        html.motion-ready .nav-section.nav-open .nav-menu .nav-cta { animation:fx-nav-link-in 500ms var(--spring-touch, cubic-bezier(0.22, 1.36, 0.36, 1)) 320ms both; }
      }
      @keyframes fx-nav-link-in { from { opacity:0; transform:translateY(16px); } to { opacity:1; transform:none; } }
    `,
  },
  minimal: {
    render(ctx) {
      const { content, density, radius: rad } = ctx;
      const brand = esc(content.brand || ctx.content.businessName || "Forge AI");
      return `
        <section class="nav-section minimal fx-header" style="--space-unit:${space(density)};--radius:${radius(rad)};" aria-labelledby="nav-heading">
          <h2 id="nav-heading" class="sr-only">Primary navigation</h2>
          <div class="nav-inner minimal-inner">
            <div class="nav-brand">${brand}</div>
            ${navCta(ctx)}
          </div>
        </section>
      `;
    },
    css: `
      .nav-section.minimal { padding:calc(var(--space-unit) * 1.25) 0; border-bottom:1px solid var(--muted); background:var(--surface); }
      .minimal-inner { display:flex; align-items:center; justify-content:space-between; flex-wrap:wrap; width:100%; max-width:1120px; margin:0 auto; padding:0 var(--space-unit); gap:var(--space-unit); }
      .nav-brand { font-family:var(--font-display); font-weight:700; color:var(--ink); font-size:clamp(1.25rem,1.5vw + 0.5rem,1.75rem); text-decoration:none; min-width:0; }
      .nav-cta { color:var(--brand); text-decoration:none; font-family:var(--font-body); font-weight:600; font-size:clamp(0.9rem,1vw + 0.5rem,1rem); border:1px solid var(--brand); padding:0.4rem calc(var(--space-unit) * 1.25); border-radius:var(--radius); white-space:nowrap; }
      .nav-cta:focus-visible { outline:2px solid var(--brand); outline-offset:2px; }
    `,
  },
};

// Pricing section.
// Variants: three-tier, single-plan, compare.
// A plan button only renders when its destination is real: the plan's
// own link when it is one, else the page's primary-action target.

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
  return `pricing-${esc((content.sectionId || "pricing").toLowerCase().replace(/[^a-z0-9]+/g, "-"))}`;
}

// A plan button: the plan's own link when real, else the page's
// primary-action target. No destination means no button — never "#".
//
// Payments (design doc §2C): when the build says payments are
// configured (ctx.paymentsConfigured === true) and the plan's price
// parses to a one-time amount, the button starts a Stripe Checkout
// session instead of linking anywhere — app.js wires
// [data-forge-checkout]. When payments are explicitly NOT configured
// (=== false) on a real keyed site, a buy-like label is an honest
// "not set up yet" note, never a fake checkout button. When
// paymentsConfigured is undefined (a section rendered without a
// build, e.g. in unit tests) or there is no site key (a local-only
// build that was never deployed), the legacy link behaviour is kept
// so existing renders do not change.
function parsePriceToCents(price) {
  if (typeof price !== "string") return null;
  const raw = price.trim();
  if (!raw) return null;
  if (/\/\s*(mo|month|yr|year)\b|per\s+(month|year)|monthly|annual|subscription/i.test(raw)) return null;
  const cleaned = raw.replace(/[$€£¥\s,]/g, "");
  if (!/^\d+(\.\d{1,2})?$/.test(cleaned)) return null;
  const cents = Math.round(parseFloat(cleaned) * 100);
  if (!Number.isFinite(cents) || cents < 50 || cents > 10000000) return null;
  return cents;
}

const PURCHASE_LABEL_RE = /buy|purchase|checkout|\bpay\b|pay now|order|subscribe/i;
function isPurchaseLabel(label) {
  return PURCHASE_LABEL_RE.test(String(label || ""));
}

function planButton(ctx, plan) {
  if (!plan.buttonLabel) return "";
  if (ctx.paymentsConfigured === true) {
    const cents = parsePriceToCents(plan.price);
    if (cents !== null) {
      return `<button type="button" class="btn forge-checkout-btn" data-forge-checkout data-plan-name="${esc(plan.name || "")}" data-amount-cents="${cents}">${esc(plan.buttonLabel)}</button><p class="forge-checkout-message" data-checkout-message hidden></p>`;
    }
  }
  if (ctx.paymentsConfigured === false && ctx.siteKey && isPurchaseLabel(plan.buttonLabel)) {
    return `<p class="payments-off-note">Payments aren't set up yet — contact us to arrange payment.</p>`;
  }
  const href = isRealHref(plan.buttonHref) ? plan.buttonHref : (ctx.navCta ? ctx.navCta.href : "");
  if (!href) return "";
  return `<a href="${esc(href)}" class="btn">${esc(plan.buttonLabel)}</a>`;
}

export const type = "pricing";
export const variants = {
  "three-tier": {
    render(ctx) {
      const { content, density, radius: rad } = ctx;
      const heading = esc(content.heading || "Pricing");
      const plans = Array.isArray(content.plans) ? content.plans : [];
      const id = sectionId(content);
      return `
        <section class="pricing three-tier" style="--space-unit:${space(density)};--radius:${radius(rad)};" aria-labelledby="${id}-heading">
          <h2 id="${id}-heading">${heading}</h2>
          <div class="pricing-grid">
            ${plans
              .map(
                (plan) => `
              <div class="pricing-card${plan.featured ? " featured" : ""}">
                <h3>${esc(plan.name || "")}</h3>
                <div class="price">${esc(plan.price || "")}</div>
                <p>${esc(plan.description || "")}</p>
                <ul class="plan-features">
                  ${Array.isArray(plan.features) ? plan.features.map((f) => `<li>✓ ${esc(f)}</li>`).join("") : ""}
                </ul>
                ${planButton(ctx, plan)}
              </div>
            `,
              )
              .join("")}
          </div>
        </section>
      `;
    },
    css: `
      .pricing.three-tier { padding:calc(var(--space-unit) * 3) 0; background:var(--bg); color:var(--ink); }
      .pricing.three-tier > * { max-width:1120px; margin:0 auto; padding:0 var(--space-unit); }
      .pricing h2 { font-family:var(--font-display); margin:0 0 calc(var(--space-unit) * 2); font-size:clamp(1.5rem,2vw + 0.75rem,2rem); color:var(--ink); text-align:center; }
      .pricing-grid { display:grid; grid-template-columns:repeat(auto-fit,minmax(240px,1fr)); gap:calc(var(--space-unit) * 1.5); }
      .pricing-card { background:var(--surface); border:1px solid var(--muted); border-radius:var(--radius); padding:calc(var(--space-unit) * 1.5); text-align:center; }
      .pricing-card.featured { border-color:var(--brand); box-shadow:0 0 20px rgba(0,0,0,0.08); }
      .pricing-card h3 { font-family:var(--font-display); margin:0 0 calc(var(--space-unit) * 0.75); font-size:clamp(1.25rem,1.5vw + 0.5rem,1.5rem); color:var(--ink); }
      .price { font-family:var(--font-display); font-variant-numeric:tabular-nums; font-weight:700; font-size:clamp(1.75rem,3vw + 0.5rem,2.5rem); color:var(--brand); margin:0 0 calc(var(--space-unit) * 1); }
      .pricing-card p { font-family:var(--font-body); margin:0 0 calc(var(--space-unit) * 1); font-size:clamp(0.95rem,1.1vw + 0.4rem,1.1rem); line-height:1.5; color:var(--ink); }
      .plan-features { list-style:none; margin:0 0 calc(var(--space-unit) * 1.5); padding:0; text-align:left; }
      .plan-features li { font-family:var(--font-body); font-size:clamp(0.9rem,1vw + 0.3rem,1rem); margin:0 0 calc(var(--space-unit) * 0.5); color:var(--ink); }
      .btn { display:inline-block; background:var(--brand); color:#ffffff; text-decoration:none; padding:0.6rem calc(var(--space-unit) * 1.5); border-radius:var(--radius); font-family:var(--font-body); font-weight:600; font-size:clamp(0.9rem,1vw + 0.3rem,1rem); }
      .btn:focus-visible { outline:2px solid var(--brand); outline-offset:2px; }
      .payments-off-note { font-family:var(--font-body); font-size:0.9rem; color:var(--ink); margin:0 0 calc(var(--space-unit) * 1.5); }
      .forge-checkout-message { font-family:var(--font-body); font-size:0.9rem; margin:calc(var(--space-unit) * 0.75) 0 0; }
    `,
  },
  "single-plan": {
    render(ctx) {
      const { content, density, radius: rad } = ctx;
      const heading = esc(content.heading || "Pricing");
      const plan = content.plan || {};
      const id = sectionId(content);
      return `
        <section class="pricing single-plan" style="--space-unit:${space(density)};--radius:${radius(rad)};" aria-labelledby="${id}-heading">
          <h2 id="${id}-heading">${heading}</h2>
          <div class="single-pricing">
            <h3>${esc(plan.name || "")}</h3>
            <div class="price">${esc(plan.price || "")}</div>
            <p>${esc(plan.description || "")}</p>
            <ul class="plan-features">
              ${Array.isArray(plan.features) ? plan.features.map((f) => `<li>✓ ${esc(f)}</li>`).join("") : ""}
            </ul>
            ${planButton(ctx, plan)}
          </div>
        </section>
      `;
    },
    css: `
      .pricing.single-plan { padding:calc(var(--space-unit) * 3) 0; background:var(--surface); color:var(--ink); }
      .pricing.single-plan > * { max-width:1120px; margin:0 auto; padding:0 var(--space-unit); }
      .pricing h2 { font-family:var(--font-display); margin:0 0 calc(var(--space-unit) * 2); font-size:clamp(1.5rem,2vw + 0.75rem,2rem); color:var(--ink); text-align:center; }
      .single-pricing { background:var(--bg); border:1px solid var(--muted); border-radius:var(--radius); padding:calc(var(--space-unit) * 2); text-align:center; max-width:520px; margin-left:auto; margin-right:auto; }
      .single-pricing h3 { font-family:var(--font-display); margin:0 0 calc(var(--space-unit) * 0.75); font-size:clamp(1.5rem,2vw + 0.75rem,2rem); color:var(--ink); }
      .price { font-family:var(--font-display); font-variant-numeric:tabular-nums; font-weight:700; font-size:clamp(2rem,4vw + 1rem,3rem); color:var(--brand); margin:0 0 calc(var(--space-unit) * 1); }
      .single-pricing p { font-family:var(--font-body); margin:0 0 calc(var(--space-unit) * 1); font-size:clamp(1rem,1.25vw + 0.5rem,1.25rem); line-height:1.6; color:var(--ink); }
      .plan-features { list-style:none; margin:0 0 calc(var(--space-unit) * 1.5); padding:0; text-align:left; display:inline-block; }
      .plan-features li { font-family:var(--font-body); font-size:clamp(0.9rem,1vw + 0.3rem,1rem); margin:0 0 calc(var(--space-unit) * 0.5); color:var(--ink); }
      .btn { display:inline-block; background:var(--brand); color:#ffffff; text-decoration:none; padding:0.6rem calc(var(--space-unit) * 1.5); border-radius:var(--radius); font-family:var(--font-body); font-weight:600; font-size:clamp(0.9rem,1vw + 0.3rem,1rem); }
      .btn:focus-visible { outline:2px solid var(--brand); outline-offset:2px; }
      .payments-off-note { font-family:var(--font-body); font-size:0.9rem; color:var(--ink); margin:0 0 calc(var(--space-unit) * 1.5); }
      .forge-checkout-message { font-family:var(--font-body); font-size:0.9rem; margin:calc(var(--space-unit) * 0.75) 0 0; }
    `,
  },
  compare: {
    // Comparison grid drafted with a free Claude (Haiku, via Duck.ai) in a
    // parallel-coder experiment, then adapted to this module's content
    // shape (plans / featured / buttonLabel) and house CSS conventions.
    render(ctx) {
      const { content, density, radius: rad } = ctx;
      const heading = esc(content.heading || "Pricing");
      const plans = (Array.isArray(content.plans) ? content.plans : []).filter((p) => p && p.name);
      if (!plans.length) return "";
      const id = sectionId(content);
      return `
        <section class="pricing compare" style="--space-unit:${space(density)};--radius:${radius(rad)};" aria-labelledby="${id}-heading">
          <h2 id="${id}-heading">${heading}</h2>
          ${content.body ? `<p class="compare-body">${esc(content.body)}</p>` : ""}
          <div class="compare-grid">
            ${plans
              .map(
                (plan) => `
              <div class="compare-card${plan.featured ? " featured" : ""}" data-tilt>
                ${plan.featured ? `<span class="compare-badge">Most popular</span>` : ""}
                <h3>${esc(plan.name)}</h3>
                <div class="price">${esc(plan.price || "")}${plan.period ? `<span class="period">${esc(plan.period)}</span>` : ""}</div>
                ${plan.description ? `<p>${esc(plan.description)}</p>` : ""}
                <ul class="plan-features">
                  ${Array.isArray(plan.features) ? plan.features.map((f) => `<li>✓ ${esc(f)}</li>`).join("") : ""}
                </ul>
                ${planButton(ctx, plan)}
              </div>
            `,
              )
              .join("")}
          </div>
        </section>
      `;
    },
    css: `
      .pricing.compare { padding:calc(var(--space-unit) * 3) 0; background:var(--bg); color:var(--ink); }
      .pricing.compare > * { max-width:1120px; margin:0 auto; padding:0 var(--space-unit); }
      .pricing h2 { font-family:var(--font-display); margin:0 0 calc(var(--space-unit) * 2); font-size:clamp(1.5rem,2vw + 0.75rem,2rem); color:var(--ink); text-align:center; }
      .pricing.compare .compare-body { text-align:center; color:var(--muted); font-family:var(--font-body); font-size:clamp(0.95rem,1.1vw + 0.4rem,1.1rem); margin-top:calc(var(--space-unit) * -1); margin-bottom:calc(var(--space-unit) * 2); }
      .compare-grid { display:grid; grid-template-columns:repeat(auto-fit,minmax(230px,1fr)); gap:calc(var(--space-unit) * 1.5); align-items:stretch; }
      .compare-card { position:relative; background:var(--surface); border:1px solid var(--muted); border-radius:var(--radius); padding:calc(var(--space-unit) * 1.5); text-align:center; display:flex; flex-direction:column; }
      .compare-card.featured { border:2px solid transparent; background:linear-gradient(var(--surface), var(--surface)) padding-box, conic-gradient(from var(--angle), var(--brand), var(--accent), var(--brand)) border-box; box-shadow:0 18px 44px -18px var(--glow); animation:compare-angle 7s linear infinite; }
      .compare-badge { position:absolute; top:-0.75rem; right:var(--space-unit); background:var(--brand); color:#ffffff; font-family:var(--font-body); font-size:0.75rem; font-weight:700; letter-spacing:0.05em; text-transform:uppercase; padding:0.2rem 0.6rem; border-radius:var(--radius); }
      .compare-card h3 { font-family:var(--font-display); margin:0 0 calc(var(--space-unit) * 0.75); font-size:clamp(1.25rem,1.5vw + 0.5rem,1.5rem); color:var(--ink); }
      .compare-card .price { font-family:var(--font-display); font-weight:700; font-size:clamp(1.75rem,3vw + 0.5rem,2.5rem); color:var(--brand); margin:0 0 calc(var(--space-unit) * 1); }
      .compare-card .period { font-size:1rem; font-weight:400; color:var(--muted); }
      .compare-card p { font-family:var(--font-body); margin:0 0 calc(var(--space-unit) * 1); font-size:clamp(0.95rem,1.1vw + 0.4rem,1.1rem); line-height:1.5; color:var(--ink); }
      .compare-card .plan-features { list-style:none; margin:0 0 calc(var(--space-unit) * 1.5); padding:0; text-align:left; flex:1; }
      .compare-card .plan-features li { font-family:var(--font-body); font-size:clamp(0.9rem,1vw + 0.3rem,1rem); margin:0 0 calc(var(--space-unit) * 0.5); color:var(--ink); }
      .compare-card .btn { margin-top:auto; }
      .btn { display:inline-block; background:var(--brand); color:#ffffff; text-decoration:none; padding:0.6rem calc(var(--space-unit) * 1.5); border-radius:var(--radius); font-family:var(--font-body); font-weight:600; font-size:clamp(0.9rem,1vw + 0.3rem,1rem); }
      .btn:focus-visible { outline:2px solid var(--brand); outline-offset:2px; }
      .payments-off-note { font-family:var(--font-body); font-size:0.9rem; color:var(--ink); margin:0 0 calc(var(--space-unit) * 1.5); }
      .forge-checkout-message { font-family:var(--font-body); font-size:0.9rem; margin:calc(var(--space-unit) * 0.75) 0 0; }
      @property --angle { syntax:'<angle>'; initial-value:0deg; inherits:false; }
      @keyframes compare-angle { to { --angle:360deg; } }
      @media (min-width:1024px) { .compare-card.featured { transform:scale(1.04); } }
    `,
  },
};

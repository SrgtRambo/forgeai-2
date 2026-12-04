// Store checkout section.
// Variant: form — customer details + order summary, validated and
// confirmed by js/store.js on the visitor's own device. This checkout
// takes NO payment: the confirmation says so plainly, and the form
// never POSTs anywhere (data-form-type="store" keeps app.js's generic
// submissions handler off it — see build.js). The owner connects
// Stripe later for real payments; until then the order is saved
// locally and the owner confirms shipping and payment with the
// customer.

const space = (d) => ({ compact: "0.85rem", regular: "1rem", airy: "1.25rem" })[d] || "1rem";
const radius = (r) => ({ sharp: "0.25rem", soft: "0.75rem", round: "1.5rem" })[r] || "0.75rem";
function esc(s) {
  return String(s ?? "").replace(
    /[&<>"']/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c],
  );
}
function sectionId(content) {
  return `checkout-${esc((content.sectionId || "checkout").toLowerCase().replace(/[^a-z0-9]+/g, "-"))}`;
}

const FIELDS = [
  { name: "customerName", label: "Full name", type: "text", required: true, autocomplete: "name" },
  { name: "customerEmail", label: "Email", type: "email", required: true, autocomplete: "email" },
  { name: "customerPhone", label: "Phone (optional)", type: "tel", required: false, autocomplete: "tel" },
  { name: "customerAddress", label: "Street address", type: "text", required: true, autocomplete: "street-address" },
  { name: "customerCity", label: "City", type: "text", required: true, autocomplete: "address-level2" },
  { name: "customerPostcode", label: "Postcode", type: "text", required: true, autocomplete: "postal-code" },
  { name: "customerNotes", label: "Notes for the shop (optional)", type: "textarea", required: false },
];

export const type = "store-checkout";
export const variants = {
  form: {
    render(ctx) {
      const { content, density, radius: rad } = ctx;
      const heading = esc(content.heading || "Checkout");
      const body = esc(content.body || "");
      const id = sectionId(content);
      const formId = "store-checkout-form";
      return `
        <section class="store-checkout form" style="--space-unit:${space(density)};--radius:${radius(rad)};" aria-labelledby="${id}-heading">
          <h2 id="${id}-heading">${heading}</h2>
          ${body ? `<p class="checkout-body">${body}</p>` : ""}
          <div class="checkout-layout">
            <form id="${formId}" data-form-type="store" novalidate>
              ${FIELDS.map((f, i) => {
                const enterKeyHint = i === FIELDS.length - 1 ? ` enterkeyhint="send"` : "";
                const input = f.type === "textarea"
                  ? `<textarea id="${formId}-${f.name}" name="${f.name}"${f.required ? " required" : ""}${enterKeyHint}></textarea>`
                  : `<input type="${f.type}" id="${formId}-${f.name}" name="${f.name}"${f.required ? " required" : ""} autocomplete="${f.autocomplete || "off"}"${enterKeyHint}>`;
                return `<div class="form-field"><label for="${formId}-${f.name}">${esc(f.label)}</label>${input}</div>`;
              }).join("")}
              <p class="checkout-honest">This checkout does not take payment. Place the order and the shop owner will confirm it and arrange payment with you.</p>
              <button type="submit" class="btn">Place order</button>
              <p id="${formId}-message" class="form-message" role="status" aria-live="polite"></p>
            </form>
            <aside class="checkout-summary" aria-label="Order summary">
              <h3>Your order</h3>
              <div data-checkout-summary></div>
              <p class="checkout-empty" data-checkout-empty hidden>Your cart is empty — <a href="shop.html">browse the shop</a> first.</p>
              <p class="checkout-total">Total <strong data-checkout-total>$0.00</strong></p>
              ${content.shippingNote ? `<p class="checkout-note">${esc(content.shippingNote)}</p>` : ""}
              ${content.returnsNote ? `<p class="checkout-note">${esc(content.returnsNote)}</p>` : ""}
            </aside>
          </div>
          <div class="checkout-confirmation" data-checkout-confirmation hidden>
            <h3>Order placed</h3>
            <p>Order number <strong data-order-number></strong></p>
            <p data-order-summary></p>
            <p id="${formId}-success" class="success-message" hidden>Your order is saved on this device. No payment was taken — the shop owner will confirm your order and arrange payment with you.</p>
            <p><a class="btn" href="shop.html">Continue shopping</a></p>
          </div>
        </section>
      `;
    },
    css: `
      .store-checkout.form { padding:calc(var(--space-unit) * 3) 0; background:var(--bg); color:var(--ink); }
      .store-checkout.form > * { max-width:1120px; margin:0 auto; padding:0 var(--space-unit); }
      .store-checkout h2 { font-family:var(--font-display); margin:0 0 calc(var(--space-unit) * 1); font-size:clamp(1.5rem,2vw + 0.75rem,2rem); color:var(--ink); text-align:center; }
      .checkout-body { font-family:var(--font-body); margin:0 auto calc(var(--space-unit) * 2); font-size:clamp(1rem,1.25vw + 0.5rem,1.25rem); line-height:1.6; color:var(--ink); max-width:60ch; text-align:center; }
      .checkout-layout { display:grid; grid-template-columns:1fr; gap:calc(var(--space-unit) * 2); align-items:start; }
      @media (min-width: 768px) { .checkout-layout { grid-template-columns:1.2fr 1fr; } }
      .store-checkout form { background:var(--surface); border:1px solid color-mix(in srgb, var(--muted) 35%, transparent); border-radius:var(--radius); padding:calc(var(--space-unit) * 1.5); }
      .form-field { display:flex; flex-direction:column; gap:calc(var(--space-unit) * 0.35); margin-bottom:calc(var(--space-unit) * 1); }
      .form-field label { font-family:var(--font-body); font-weight:600; font-size:clamp(0.9rem,1vw + 0.3rem,1rem); color:var(--ink); }
      .form-field input, .form-field select, .form-field textarea { font:inherit; padding:0.55rem; border:1px solid var(--muted); border-radius:var(--radius); background:var(--bg); color:var(--ink); font-size:16px; }
      .form-field input:focus-visible, .form-field select:focus-visible, .form-field textarea:focus-visible { outline:2px solid var(--brand); outline-offset:2px; }
      .form-field textarea { min-height:96px; resize:vertical; }
      .checkout-honest { font-family:var(--font-body); font-size:clamp(0.9rem,1vw + 0.3rem,1rem); color:var(--muted); margin:0 0 calc(var(--space-unit) * 1); }
      .store-checkout form .btn { width:100%; }
      .checkout-summary { background:var(--surface); border:1px solid color-mix(in srgb, var(--muted) 35%, transparent); border-radius:var(--radius); padding:calc(var(--space-unit) * 1.5); }
      .checkout-summary h3 { font-family:var(--font-display); margin:0 0 calc(var(--space-unit) * 1); font-size:clamp(1.25rem,1.5vw + 0.5rem,1.5rem); color:var(--ink); }
      .checkout-line { display:flex; justify-content:space-between; gap:calc(var(--space-unit) * 1); font-family:var(--font-body); font-size:clamp(0.9rem,1vw + 0.3rem,1rem); margin:0 0 calc(var(--space-unit) * 0.5); }
      .checkout-line .line-price { font-variant-numeric:tabular-nums; font-weight:600; white-space:nowrap; }
      .checkout-total { display:flex; justify-content:space-between; font-family:var(--font-body); font-size:clamp(1.05rem,1.25vw + 0.5rem,1.25rem); border-top:1px solid color-mix(in srgb, var(--muted) 35%, transparent); padding-top:calc(var(--space-unit) * 1); margin:calc(var(--space-unit) * 1) 0 0; }
      .checkout-total strong { font-variant-numeric:tabular-nums; }
      .checkout-note { font-family:var(--font-body); font-size:clamp(0.9rem,1vw + 0.3rem,1rem); color:var(--muted); margin:calc(var(--space-unit) * 0.75) 0 0; }
      .checkout-empty { font-family:var(--font-body); color:var(--muted); }
      .checkout-confirmation { background:var(--surface); border:1px solid var(--brand); border-radius:var(--radius); padding:calc(var(--space-unit) * 1.5); margin-top:calc(var(--space-unit) * 2); text-align:center; }
      .checkout-confirmation h3 { font-family:var(--font-display); margin:0 0 calc(var(--space-unit) * 0.75); color:var(--ink); }
      .checkout-confirmation p { font-family:var(--font-body); margin:0 0 calc(var(--space-unit) * 0.75); }
    `,
  },
};

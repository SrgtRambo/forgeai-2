// Proof section: a strip of names the business is associated with
// (publications, partners, brands carried). Only names the customer supplied.
// Variants: strip.

const space = (d) => ({ compact: "0.85rem", regular: "1rem", airy: "1.25rem" })[d] || "1rem";
const radius = (r) => ({ sharp: "0.25rem", soft: "0.75rem", round: "1.5rem" })[r] || "0.75rem";
function esc(s) {
  return String(s ?? "").replace(
    /[&<>"']/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c],
  );
}
function sectionId(content) {
  return `proof-${esc((content.sectionId || "proof").toLowerCase().replace(/[^a-z0-9]+/g, "-"))}`;
}

export const type = "proof";
export const variants = {
  strip: {
    render(ctx) {
      const { content, density, radius: rad } = ctx;
      const heading = esc(content.heading || "Trusted by");
      const items = Array.isArray(content.items) ? content.items : [];
      const names = items.map((item) => esc(item.heading || item.name || item.label || "")).filter(Boolean);
      if (!names.length) return "";
      const id = sectionId(content);
      return `
        <section class="proof strip" style="--space-unit:${space(density)};--radius:${radius(rad)};" aria-labelledby="${id}-heading">
          <h2 id="${id}-heading" class="proof-label">${heading}</h2>
          <div class="proof-row">
            ${names.map((name) => `<span class="proof-mark">${name}</span>`).join("")}
          </div>
        </section>
      `;
    },
    css: `
      .proof.strip { padding:calc(var(--space-unit) * 2) 0; background:var(--bg); color:var(--muted); }
      .proof.strip > * { max-width:1120px; margin:0 auto; padding:0 var(--space-unit); }
      .proof-label { font-family:var(--font-body); font-size:0.85rem; font-weight:600; letter-spacing:0.12em; text-transform:uppercase; text-align:center; color:var(--muted); margin:0 0 calc(var(--space-unit) * 1.25); }
      .proof-row { display:flex; flex-wrap:wrap; justify-content:center; align-items:center; gap:calc(var(--space-unit) * 1.5) calc(var(--space-unit) * 2.5); }
      .proof-mark { font-family:var(--font-display); font-size:clamp(1.05rem,1.5vw + 0.5rem,1.35rem); font-weight:700; color:var(--ink); opacity:0.55; white-space:nowrap; }
    `,
  },
};

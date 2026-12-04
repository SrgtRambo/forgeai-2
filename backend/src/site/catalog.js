// Section catalog: every section type and the variants it supports.
// Used by spec validation (Phase 1), section rendering (Phase 2), and the builder (Phase 6).
// Variants are intentional design choices, not free-form layout.

export const SECTION_CATALOG = {
  nav: ["split", "centered", "minimal"],
  hero: ["split-image", "full-bleed", "editorial", "centered", "title", "particles", "scenes", "display", "shader", "depth"],
  services: ["grid-cards", "numbered-list", "alternating-rows"],
  feature: ["image-left", "image-right", "stacked", "bento", "editorial"],
  testimonials: ["quote-large", "cards", "rating", "carousel"],
  stats: ["row", "band"],
  process: ["steps-horizontal", "steps-vertical", "steps-stacked"],
  team: ["initial-cards", "photo-cards"],
  gallery: ["masonry", "grid", "carousel", "arc", "horizontal"],
  "before-after": ["slider"],
  proof: ["strip"],
  logos: ["marquee"],
  menu: ["categories-tabs", "two-column-list", "showcase"],
  pricing: ["three-tier", "single-plan", "compare"],
  faq: ["accordion"],
  interlude: ["fullbleed"],
  contact: ["form-split", "form-centered"],
  booking: ["inline-form"],
  "store-grid": ["catalog", "featured"],
  "store-product": ["detail"],
  "store-checkout": ["form"],
  cta: ["band", "card", "split-image", "glass", "backdrop"],
  footer: ["columns", "minimal", "large-type"],
};

export const SECTION_TYPES = Object.keys(SECTION_CATALOG);

export function sectionVariants(type) {
  return SECTION_CATALOG[type] || [];
}

export function isValidSection(type, variant) {
  const variants = SECTION_CATALOG[type];
  return Boolean(variants && variants.includes(variant));
}

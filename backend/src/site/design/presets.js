// Design presets: complete, contrast-validated design bundles expressed in
// the spec's own vocabulary (palette roles from palette.js, font pairing ids
// from fonts.js, radius and density from tokens.js).
// Used when a customer brings no brand colors of their own, so a generation
// starts from a designed base instead of free-form model guesses.
// Every palette passes validatePalette() in palette.js (WCAG contrast rules).
// See DESIGN_PRESETS.md at the repo root for rationale and section mapping.

export const DESIGN_PRESETS = {
  // Consumer brands, food/drink, fitness, creators: dark and bold.
  "midnight-bold": {
    palette: { bg: "#0a0a0b", surface: "#141416", ink: "#fafaf9", muted: "#a3a3ab", brand: "#c8f04a", accent: "#57c7ff" },
    fonts: { display: "modern-grotesk", body: "Inter" },
    radius: "round",
    density: "airy",
    motion: "subtle",
    imageStyle: "moody",
    texture: "grain",
  },
  // Professional services, clinics, finance, B2B: light and trustworthy.
  "clean-studio": {
    palette: { bg: "#ffffff", surface: "#f6f6f3", ink: "#131311", muted: "#5c5c58", brand: "#1e4d3b", accent: "#b07d2b" },
    fonts: { display: "editorial-serif", body: "Inter" },
    radius: "soft",
    density: "airy",
    motion: "subtle",
    imageStyle: "bright",
    texture: "none",
  },
  // Cafes, bakeries, salons, shops, trades: warm cream instead of white.
  "warm-local": {
    palette: { bg: "#faf6ef", surface: "#ffffff", ink: "#22392e", muted: "#6b6a5e", brand: "#c4502b", accent: "#315c46" },
    fonts: { display: "warm-serif", body: "Source Sans 3" },
    radius: "round",
    density: "regular",
    motion: "subtle",
    imageStyle: "warm",
    texture: "paper",
  },
  // Dashboards and CRUD tools: dense, dark, functional, mono for numbers.
  "app-dashboard": {
    palette: { bg: "#0f1115", surface: "#171a21", ink: "#eef0f4", muted: "#8b93a3", brand: "#6e8cff", accent: "#3fb97c" },
    fonts: { display: "refined-sans", body: "Manrope", mono: "jetbrains-mono" },
    radius: "sharp",
    density: "compact",
    motion: "subtle",
    imageStyle: "natural",
    texture: "blueprint",
  },
  // Retail/ecommerce distilled from best-in-class product sites
  // (Allbirds-style): warm bone ground, deep navy + clay, restraint.
  "bone-studio": {
    palette: { bg: "#ece9e2", surface: "#ffffff", ink: "#242729", muted: "#67635a", brand: "#263144", accent: "#9b433f" },
    fonts: { display: "modern-grotesk", body: "Inter" },
    radius: "soft",
    density: "airy",
    motion: "subtle",
    imageStyle: "natural",
    texture: "none",
  },
  // SaaS consensus (Linear/Vercel/Notion-style): off-white ground,
  // near-black ink, one blue accent, sharp corners, dot grid.
  "mono-saas": {
    palette: { bg: "#fafafa", surface: "#ffffff", ink: "#0a0a0a", muted: "#5c5c60", brand: "#171717", accent: "#0b76e0" },
    fonts: { display: "modern-grotesk", body: "Inter" },
    radius: "sharp",
    density: "regular",
    motion: "subtle",
    imageStyle: "natural",
    texture: "dotgrid",
  },
  // Editorial (variety direction, 2026-12-03): warm paper ground, one
  // deep-teal signal colour (brand and accent are the same hue, two
  // depths), serif display, generous air. For stories, studios and
  // makers who sell the craft, not the discount.
  "paper-editorial": {
    palette: { bg: "#f7f3ea", surface: "#fffdf7", ink: "#1c1a17", muted: "#6f6a5e", brand: "#0f766e", accent: "#115e59" },
    fonts: { display: "editorial-serif", body: "Source Sans 3" },
    radius: "soft",
    density: "airy",
    motion: "subtle",
    imageStyle: "warm",
    texture: "paper",
  },
  // Market pop (variety direction, 2026-12-03): warm cream ground, one
  // amber signal colour (brand and accent are the same hue, two
  // depths), grotesk display, tight and loud. For shops and stalls
  // that want the shelf to shout.
  "market-pop": {
    palette: { bg: "#fdf8ef", surface: "#ffffff", ink: "#1f1a15", muted: "#6e6257", brand: "#b45309", accent: "#92400e" },
    fonts: { display: "modern-grotesk", body: "Inter" },
    radius: "round",
    density: "regular",
    motion: "subtle",
    imageStyle: "warm",
    texture: "none",
  },
  // Sage calm (variety direction, 2026-12-03): pale sage ground, one
  // sage signal colour (brand and accent are the same hue, two
  // depths), warm serif display. For care, wellness and home — quiet,
  // unhurried, one clear action.
  "sage-calm": {
    palette: { bg: "#f2f4ee", surface: "#ffffff", ink: "#20261f", muted: "#5f6a5c", brand: "#4d7c6f", accent: "#3a5f54" },
    fonts: { display: "warm-serif", body: "Source Sans 3" },
    radius: "soft",
    density: "airy",
    motion: "subtle",
    imageStyle: "natural",
    texture: "paper",
  },
};

export const PRESET_IDS = Object.keys(DESIGN_PRESETS);

export function getPreset(id) {
  return DESIGN_PRESETS[id] || null;
}

/** Default preset for a business when no brand colors were provided. */
export function defaultPresetFor({ businessType, archetype } = {}) {
  if (archetype === "saas" || businessType === "tech") return DESIGN_PRESETS["app-dashboard"];
  if (businessType === "restaurant") return DESIGN_PRESETS["warm-local"];
  if (businessType === "professional" || businessType === "health") return DESIGN_PRESETS["clean-studio"];
  if (businessType === "fitness" || businessType === "creative") return DESIGN_PRESETS["midnight-bold"];
  if (businessType === "retail" || businessType === "clothing" || businessType === "ecommerce") return DESIGN_PRESETS["bone-studio"];
  return DESIGN_PRESETS["warm-local"];
}

/** The design a preset contributes to a spec, as a fresh copy. */
export function presetDesign(preset) {
  return {
    palette: { ...preset.palette },
    fonts: { ...preset.fonts },
    radius: preset.radius,
    density: preset.density,
    motion: preset.motion || "subtle",
    imageStyle: preset.imageStyle,
    texture: preset.texture || "none",
  };
}

/** True when the customer actually supplied brand colors of their own. */
export function hasBrandColors(brandColors) {
  if (!brandColors || typeof brandColors !== "object") return false;
  if (Array.isArray(brandColors)) return brandColors.length > 0;
  return Object.keys(brandColors).length > 0;
}

/**
 * Presets rule by default. Unless the customer supplied brand colors, the
 * spec's design is replaced with the business type's preset design, whatever
 * the model proposed — a model-chosen palette is how generated sites end up
 * default-blue. Returns the original spec when brand colors are present.
 */
/**
 * Two alternate design directions for a brief (the Safe / Bold /
 * Wildcard pattern, minus the decks): the presets that are NOT the
 * brief's current design. Deterministic, no model calls — the Studio
 * can offer them as one-tap swaps through the talk route's preset
 * change, which already rebuilds.
 */
export function alternateDesigns(spec, { businessType } = {}) {
  const palette = spec?.design?.palette || {};
  let currentId = PRESET_IDS.find((id) => {
    const p = DESIGN_PRESETS[id].palette;
    return p.bg === palette.bg && p.brand === palette.brand;
  });
  if (!currentId) {
    const def = defaultPresetFor({ businessType });
    currentId = PRESET_IDS.find((id) => DESIGN_PRESETS[id] === def);
  }
  return PRESET_IDS.filter((id) => id !== currentId)
    .slice(0, 2)
    .map((id) => ({ id, design: presetDesign(getPreset(id)) }));
}

export function enforcePresetDesign(spec, { businessType, brandColors } = {}) {
  if (hasBrandColors(brandColors)) return spec;
  if (!spec || typeof spec !== "object" || !spec.design) return spec;
  const preset = defaultPresetFor({ businessType: businessType || spec.meta?.businessType });
  return { ...spec, design: presetDesign(preset) };
}

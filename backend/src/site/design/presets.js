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
  },
  // Professional services, clinics, finance, B2B: light and trustworthy.
  "clean-studio": {
    palette: { bg: "#ffffff", surface: "#f6f6f3", ink: "#131311", muted: "#5c5c58", brand: "#1e4d3b", accent: "#b07d2b" },
    fonts: { display: "editorial-serif", body: "Inter" },
    radius: "soft",
    density: "airy",
    motion: "subtle",
    imageStyle: "bright",
  },
  // Cafes, bakeries, salons, shops, trades: warm cream instead of white.
  "warm-local": {
    palette: { bg: "#faf6ef", surface: "#ffffff", ink: "#22392e", muted: "#6b6a5e", brand: "#c4502b", accent: "#315c46" },
    fonts: { display: "warm-serif", body: "Source Sans 3" },
    radius: "round",
    density: "regular",
    motion: "subtle",
    imageStyle: "warm",
  },
  // Dashboards and CRUD tools: dense, dark, functional, mono for numbers.
  "app-dashboard": {
    palette: { bg: "#0f1115", surface: "#171a21", ink: "#eef0f4", muted: "#8b93a3", brand: "#6e8cff", accent: "#3fb97c" },
    fonts: { display: "refined-sans", body: "Manrope", mono: "jetbrains-mono" },
    radius: "sharp",
    density: "compact",
    motion: "subtle",
    imageStyle: "natural",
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
  return DESIGN_PRESETS["warm-local"];
}

// Design tokens for Forge AI websites.
// These become the :root CSS variables in css/site.css.

import { findFontPairing } from "./fonts.js";

export const TOKEN_NAMES = [
  "--bg",
  "--surface",
  "--ink",
  "--muted",
  "--brand",
  "--accent",
  "--radius-sm",
  "--radius-md",
  "--radius-lg",
  "--shadow",
  "--font-display",
  "--font-body",
  "--font-mono",
  "--space-unit",
];

export const RADIUS_MAP = { sharp: "0.25rem", soft: "0.75rem", round: "1.5rem" };
export const SPACE_MAP = { compact: "0.85rem", regular: "1rem", airy: "1.25rem" };

// Fallback colors when a spec palette is incomplete: the warm-local design
// preset (design/presets.js), never a default-blue template look.
export const FALLBACK_PALETTE = {
  bg: "#faf6ef",
  surface: "#ffffff",
  ink: "#22392e",
  muted: "#6b6a5e",
  brand: "#c4502b",
  accent: "#315c46",
};

export function radiusToken(radius) {
  return RADIUS_MAP[radius] || RADIUS_MAP.soft;
}
export function spaceToken(density) {
  return SPACE_MAP[density] || SPACE_MAP.regular;
}

/** Differentiated radius scale around the base radius: sm = base/2, lg = base*2. */
export function radiusScale(radius) {
  const base = parseFloat(radiusToken(radius));
  const fmt = (n) => `${parseFloat(n.toFixed(3))}rem`;
  return { sm: fmt(base * 0.5), md: fmt(base), lg: fmt(base * 2) };
}

function hexLuminance(hex) {
  const m = /^#?([0-9a-f]{6})$/i.exec(String(hex || ""));
  if (!m) return 1;
  const n = parseInt(m[1], 16);
  const chan = (v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * chan((n >> 16) & 255) + 0.7152 * chan((n >> 8) & 255) + 0.0722 * chan(n & 255);
}

/** Shadow depth follows the palette: dark designs get a deeper shadow. */
export function shadowToken(palette) {
  if (palette && hexLuminance(palette.bg) < 0.18) return "0 20px 50px rgba(0,0,0,0.45)";
  return "0 4px 12px rgba(0,0,0,0.08)";
}

const MONO_STACKS = {
  "jetbrains-mono": '"JetBrains Mono", ui-monospace, monospace',
  "ibm-plex-mono": '"IBM Plex Mono", ui-monospace, monospace',
  "system-mono": "ui-monospace, SFMono-Regular, Menlo, monospace",
};
export function monoToken(id) {
  return MONO_STACKS[id] || MONO_STACKS["system-mono"];
}

/** Build the :root CSS custom properties block for a spec's design. */
export function rootVariables(design) {
  const { palette, fonts, radius, density } = design || {};
  const lines = [];
  if (palette) {
    lines.push(`  --bg: ${palette.bg || FALLBACK_PALETTE.bg};`);
    lines.push(`  --surface: ${palette.surface || FALLBACK_PALETTE.surface};`);
    lines.push(`  --ink: ${palette.ink || FALLBACK_PALETTE.ink};`);
    lines.push(`  --muted: ${palette.muted || FALLBACK_PALETTE.muted};`);
    lines.push(`  --brand: ${palette.brand || FALLBACK_PALETTE.brand};`);
    lines.push(`  --accent: ${palette.accent || FALLBACK_PALETTE.accent};`);
    lines.push(`  --glow: color-mix(in srgb, var(--brand) 45%, transparent);`);
  }
  if (radius) {
    const scale = radiusScale(radius);
    lines.push(`  --radius-sm: ${scale.sm};`);
    lines.push(`  --radius-md: ${scale.md};`);
    lines.push(`  --radius-lg: ${scale.lg};`);
  }
  lines.push(`  --shadow: ${shadowToken(palette)};`);
  if (fonts) {
    lines.push(`  --font-display: ${fontStack(fonts.display)};`);
    lines.push(`  --font-body: ${bodyStack(fonts)};`);
    if (fonts.mono) lines.push(`  --font-mono: ${monoToken(fonts.mono)};`);
  }
  if (density) lines.push(`  --space-unit: ${spaceToken(density)};`);
  return ":root {\n" + lines.join("\n") + "\n}";
}

function fontStack(id) {
  const stacks = {
    "editorial-serif": '"Fraunces", Georgia, serif',
    "warm-serif": '"Playfair Display", Georgia, serif',
    "modern-grotesk": "Space Grotesk, system-ui, sans-serif",
    "humanist-sans": "Work Sans, system-ui, sans-serif",
    geometric: "Outfit, system-ui, sans-serif",
    "condensed-bold": "Oswald, system-ui, sans-serif",
    "refined-sans": "Manrope, system-ui, sans-serif",
    "classic-book": '"Cormorant Garamond", Georgia, serif',
    "tech-mono-accent": '"JetBrains Mono", ui-monospace, monospace',
    "soft-rounded": "Nunito, system-ui, sans-serif",
  };
  return stacks[id] || "system-ui, sans-serif";
}

const BODY_STACKS = {
  Inter: "Inter, system-ui, sans-serif",
  "Source Sans 3": '"Source Sans 3", system-ui, sans-serif',
  Lora: "Lora, Georgia, serif",
  "DM Sans": '"DM Sans", system-ui, sans-serif',
  "Open Sans": '"Open Sans", system-ui, sans-serif',
  Manrope: "Manrope, system-ui, sans-serif",
  Nunito: "Nunito, system-ui, sans-serif",
  "Nunito Sans": '"Nunito Sans", system-ui, sans-serif',
  "IBM Plex Sans": '"IBM Plex Sans", system-ui, sans-serif',
};

// design.fonts.body is a font NAME ("Inter"), not a pairing id. Resolve it to
// a real stack; a pairing id in the body slot resolves to that pairing's body.
function bodyStack(fonts) {
  if (!fonts || !fonts.body) return "system-ui, sans-serif";
  if (BODY_STACKS[fonts.body]) return BODY_STACKS[fonts.body];
  const byId = findFontPairing(fonts.body);
  if (byId) return byId.bodyFallback;
  const pairing = findFontPairing(fonts.display);
  if (pairing) return pairing.bodyFallback;
  return "system-ui, sans-serif";
}

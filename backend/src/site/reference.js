// Reference-site design extraction: point the analyze route at a site
// the customer admires and Forge borrows its look — palette roles and
// font pairing — instead of shipping a generic template design. The
// idea follows the "Extract Design System" skill pattern (and an
// independent head-to-head that found copying a real reference beats
// design-skill prompts alone). Everything here is deterministic: the
// page is fetched server-side behind the same SSRF guard as customer
// image URLs, colors run through the palette repair pass so contrast
// rules still hold, and fonts map onto Forge's curated pairings.
// Any failure returns null and the caller keeps the preset design —
// a dead reference link never fails an analysis.

import { isPrivateAddress } from "../images/resolve.js";
import { derivePalette } from "./design/palette.js";
import { FONT_PAIRINGS, findFontPairing } from "./design/fonts.js";

const MAX_HTML_BYTES = 512 * 1024;
const MAX_CSS_BYTES = 256 * 1024;
const MAX_STYLESHEETS = 3;
const FETCH_TIMEOUT_MS = 10000;

export function parseReferenceUrl(value) {
  if (typeof value !== "string" || !value.trim()) return null;
  let url;
  try {
    url = new URL(value.trim());
  } catch {
    return null;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return null;
  const host = url.hostname.toLowerCase();
  if (host === "localhost" || host.endsWith(".localhost")) return null;
  if (isPrivateAddress(url.hostname)) return null;
  return url;
}

function hexToRgb(hex) {
  const h = hex.replace("#", "");
  const full = h.length === 3 ? h.split("").map((c) => c + c).join("") : h;
  return {
    r: parseInt(full.slice(0, 2), 16),
    g: parseInt(full.slice(2, 4), 16),
    b: parseInt(full.slice(4, 6), 16),
  };
}

function rgbToHex(r, g, b) {
  const p = (n) => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, "0");
  return `#${p(r)}${p(g)}${p(b)}`;
}

function hexToHsl(hex) {
  const { r, g, b } = hexToRgb(hex);
  const rn = r / 255, gn = g / 255, bn = b / 255;
  const max = Math.max(rn, gn, bn), min = Math.min(rn, gn, bn);
  const l = (max + min) / 2;
  if (max === min) return { h: 0, s: 0, l };
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h;
  if (max === rn) h = ((gn - bn) / d + (gn < bn ? 6 : 0)) / 6;
  else if (max === gn) h = ((bn - rn) / d + 2) / 6;
  else h = ((rn - gn) / d + 4) / 6;
  return { h: h * 360, s, l };
}

/** Pull color/font evidence out of a page and its stylesheets. Pure. */
export function extractDesignEvidence(html, cssTexts = []) {
  const text = [html, ...cssTexts].join("\n");
  const colorCounts = new Map();
  const bump = (hex) => colorCounts.set(hex, (colorCounts.get(hex) || 0) + 1);
  for (const m of text.matchAll(/#(?:[0-9a-fA-F]{6}|[0-9a-fA-F]{3})\b/g)) {
    const { r, g, b } = hexToRgb(m[0]);
    bump(rgbToHex(r, g, b));
  }
  for (const m of text.matchAll(/rgb\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})\s*\)/g)) {
    bump(rgbToHex(+m[1], +m[2], +m[3]));
  }
  const colors = [...colorCounts.entries()]
    .map(([hex, count]) => ({ hex, count, ...hexToHsl(hex) }))
    .sort((a, b) => b.count - a.count);

  const themeMatch = html.match(/<meta[^>]+name=["']theme-color["'][^>]+content=["']([^"']+)["']/i)
    || html.match(/<meta[^>]+content=["']([^"']+)["'][^>]+name=["']theme-color["']/i);
  const themeColor = themeMatch && /^#[0-9a-fA-F]{6}$/.test(themeMatch[1].trim())
    ? themeMatch[1].trim().toLowerCase()
    : null;

  const fonts = [];
  const seenFonts = new Set();
  const addFont = (name) => {
    const clean = String(name || "").replace(/["']/g, "").trim();
    if (!clean) return;
    const key = clean.toLowerCase();
    if (seenFonts.has(key)) return;
    if (/^(sans-serif|serif|monospace|system-ui|inherit|initial|cursive|fantasy|ui-[a-z-]+|-apple-system|blinkmacsegoeui|roboto)$/.test(key)) return;
    seenFonts.add(key);
    fonts.push(clean);
  };
  for (const m of html.matchAll(/family=([a-zA-Z0-9+ ]+)/g)) {
    addFont(m[1].replace(/\+/g, " ").split(":")[0]);
  }
  for (const m of text.matchAll(/font-family\s*:\s*([^;}]+)/g)) {
    addFont(m[1].split(",")[0]);
  }
  // Brand-named CSS variables (--brand, --primary, --accent) are the
  // site's own declaration of its brand colors: stronger evidence than
  // raw frequency, which also counts illustrations and partner logos.
  const named = {};
  for (const m of text.matchAll(/--(brand|primary|accent|color-primary|color-accent|theme-primary)[a-z0-9-]*\s*:\s*(#[0-9a-fA-F]{6})\b/gi)) {
    const role = /accent/.test(m[1].toLowerCase()) ? "accent" : "brand";
    if (!named[role]) named[role] = m[2].toLowerCase();
  }
  return { colors, fonts, themeColor, named };
}

/** Map extracted colors onto the six palette roles, or null. Pure. */
export function paletteFromEvidence({ colors, themeColor, named }) {
  const saturated = colors.filter((c) => c.s >= 0.25 && c.l >= 0.15 && c.l <= 0.85);
  if (!saturated.length) return null;
  const lights = colors.filter((c) => c.l >= 0.9 && c.s < 0.35);
  const darks = colors.filter((c) => c.l <= 0.18);
  const grays = colors.filter((c) => c.s < 0.15 && c.l > 0.3 && c.l < 0.75);
  const brand = saturated[0].hex;
  const brandHue = saturated[0].h;
  const accent = (saturated.find((c) => {
    const d = Math.abs(c.h - brandHue);
    return Math.min(d, 360 - d) > 35;
  }) || saturated[1] || saturated[0]).hex;
  const themeHsl = themeColor ? hexToHsl(themeColor) : null;
  const bg = themeColor && themeHsl.l >= 0.85 ? themeColor : (lights[0]?.hex || "#ffffff");
  const ink = darks[0]?.hex || "#1a1a1a";
  let surface = (lights.find((c) => c.hex !== bg) || lights[0])?.hex || bg;
  if (surface.toLowerCase() === bg.toLowerCase()) {
    // bg and surface must differ (palette rule): nudge surface toward ink.
    const aRgb = hexToRgb(bg);
    const bRgb = hexToRgb(ink);
    surface = rgbToHex(
      aRgb.r + (bRgb.r - aRgb.r) * 0.05,
      aRgb.g + (bRgb.g - aRgb.g) * 0.05,
      aRgb.b + (bRgb.b - aRgb.b) * 0.05,
    );
  }
  const muted = grays[0]?.hex || "#6b6b6b";
  // A brand-named variable outranks frequency when it is a real color.
  let finalBrand = brand;
  let finalAccent = accent;
  const namedBrand = named?.brand ? hexToHsl(named.brand) : null;
  if (namedBrand && namedBrand.s >= 0.15 && namedBrand.l >= 0.1 && namedBrand.l <= 0.9) finalBrand = named.brand;
  const namedAccent = named?.accent ? hexToHsl(named.accent) : null;
  if (namedAccent && namedAccent.s >= 0.15) finalAccent = named.accent;
  const derived = derivePalette({ bg, surface, ink, muted, brand: finalBrand, accent: finalAccent });
  const palette = {};
  for (const role of ["bg", "surface", "ink", "muted", "brand", "accent"]) {
    palette[role] = derived[role];
  }
  return palette;
}

/** Map extracted font names onto the nearest curated pairing, or null. */
export function fontsFromEvidence(fonts) {
  if (!Array.isArray(fonts) || !fonts.length) return null;
  const wanted = fonts.map((f) => f.toLowerCase());
  for (const pairing of FONT_PAIRINGS) {
    if (wanted.includes(pairing.display.toLowerCase())) {
      return { display: pairing.id, body: pairing.body };
    }
  }
  for (const pairing of FONT_PAIRINGS) {
    if (wanted.includes(pairing.body.toLowerCase())) {
      return { display: pairing.id, body: pairing.body };
    }
  }
  return null;
}

async function fetchCapped(fetchImpl, url, cap) {
  const res = await fetchImpl(url, {
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    headers: { "user-agent": "ForgeAI reference design extractor" },
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const reader = res.body?.getReader?.();
  if (!reader) {
    const text = await res.text();
    return text.slice(0, cap);
  }
  const chunks = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    total += value.length;
    if (total >= cap) {
      await reader.cancel().catch(() => {});
      break;
    }
  }
  return new TextDecoder().decode(Buffer.concat(chunks)).slice(0, cap);
}

/** Fetch a reference site and return { palette, fonts } or null. */
export async function fetchReferenceDesign(referenceUrl, { fetchImpl = fetch } = {}) {
  const url = parseReferenceUrl(referenceUrl);
  if (!url) return null;
  try {
    const html = await fetchCapped(fetchImpl, url.href, MAX_HTML_BYTES);
    const cssTexts = [];
    const sheetHrefs = [...html.matchAll(/<link[^>]+rel=["']stylesheet["'][^>]+href=["']([^"']+)["']/gi)]
      .map((m) => m[1])
      .slice(0, MAX_STYLESHEETS);
    for (const href of sheetHrefs) {
      try {
        const sheetUrl = new URL(href, url);
        if (sheetUrl.origin !== url.origin) continue;
        cssTexts.push(await fetchCapped(fetchImpl, sheetUrl.href, MAX_CSS_BYTES));
      } catch {
        // One dead stylesheet shouldn't sink the extraction.
      }
    }
    const evidence = extractDesignEvidence(html, cssTexts);
    const palette = paletteFromEvidence(evidence);
    const fonts = fontsFromEvidence(evidence.fonts);
    if (!palette && !fonts) return null;
    return { palette, fonts };
  } catch {
    return null;
  }
}

/**
 * Overlay a reference site's design onto a spec. Returns the spec
 * unchanged when the reference can't be read — never throws.
 */
export async function applyReferenceDesign(spec, referenceUrl, deps = {}) {
  if (!spec || typeof spec !== "object" || !spec.design) return spec;
  const rd = await fetchReferenceDesign(referenceUrl, deps);
  if (!rd) return spec;
  return {
    ...spec,
    design: {
      ...spec.design,
      ...(rd.palette ? { palette: rd.palette } : {}),
      ...(rd.fonts ? { fonts: rd.fonts } : {}),
    },
    referenceDesign: { url: String(referenceUrl), palette: Boolean(rd.palette), fonts: Boolean(rd.fonts) },
  };
}

export { findFontPairing };

// Conversational aspect edits for site briefs: change how a site looks —
// preset, palette, fonts, radius, density, motion, section variants —
// without regenerating it. applyAspectChange is pure and throws on
// invalid input. parseAspectInstruction maps common chat phrasings to a
// change so the talk endpoint can apply simple requests deterministically
// (no model call, no regeneration) and only fall back to the AI revision
// path for free-form instructions.

import { getPreset, presetDesign, PRESET_IDS } from "./design/presets.js";
import { derivePalette } from "./design/palette.js";
import { findFontPairing } from "./design/fonts.js";
import { isValidSection } from "./catalog.js";

const PALETTE_ROLES = ["bg", "surface", "ink", "muted", "brand", "accent"];
const HEX_RE = /^#[0-9a-fA-F]{6}$/;
const RADIUS = new Set(["sharp", "soft", "round"]);
const DENSITY = new Set(["compact", "regular", "airy"]);
const MOTION = new Set(["none", "subtle"]);
const TEXTURE = new Set(["none", "grain", "paper", "halftone", "dotgrid", "blueprint", "contour", "fluted"]);

function clone(spec) {
  return JSON.parse(JSON.stringify(spec));
}

export function applyAspectChange(spec, change) {
  if (!spec || typeof spec !== "object" || !spec.design) {
    throw new Error("Spec has no design to change.");
  }
  if (!change || typeof change !== "object" || !change.kind) {
    throw new Error("A change with a kind is required.");
  }
  const next = clone(spec);
  switch (change.kind) {
    case "preset": {
      const preset = getPreset(change.preset);
      if (!preset) {
        throw new Error(`Unknown preset "${change.preset}". Valid presets: ${PRESET_IDS.join(", ")}.`);
      }
      next.design = presetDesign(preset);
      return { spec: next, applied: `Design preset set to ${change.preset}.` };
    }
    case "palette": {
      const partial = change.palette || {};
      const merged = { ...next.design.palette };
      for (const role of PALETTE_ROLES) {
        if (partial[role] !== undefined) {
          if (!HEX_RE.test(partial[role])) {
            throw new Error(`Palette ${role} must be a #rrggbb hex color.`);
          }
          merged[role] = partial[role];
        }
      }
      // derivePalette fills missing roles with black, so always hand it
      // the complete merged palette; strip its repair markers afterwards
      // so the stored palette stays exactly the six roles.
      const repaired = derivePalette(merged) || merged;
      const clean = {};
      for (const role of PALETTE_ROLES) clean[role] = repaired[role];
      next.design.palette = clean;
      return { spec: next, applied: "Palette updated (contrast-checked)." };
    }
    case "fonts": {
      const pairing = findFontPairing(change.pairing);
      if (!pairing) throw new Error(`Unknown font pairing "${change.pairing}".`);
      next.design.fonts = { ...next.design.fonts, display: pairing.id, body: pairing.body };
      return { spec: next, applied: `Fonts set to ${pairing.id}.` };
    }
    case "radius":
    case "density":
    case "motion":
    case "texture": {
      const valid = change.kind === "radius" ? RADIUS : change.kind === "density" ? DENSITY : change.kind === "texture" ? TEXTURE : MOTION;
      const value = change[change.kind];
      if (!valid.has(value)) {
        throw new Error(`${change.kind} must be one of: ${[...valid].join(", ")}.`);
      }
      next.design[change.kind] = value;
      return { spec: next, applied: `${change.kind} set to ${value}.` };
    }
    case "section-variant": {
      const { type, variant } = change;
      if (!isValidSection(type, variant)) {
        throw new Error(`"${variant}" is not a valid variant of ${type}.`);
      }
      let count = 0;
      for (const page of next.pages || []) {
        for (const section of page.sections || []) {
          if (section.type === type) {
            section.variant = variant;
            count++;
          }
        }
      }
      if (!count) throw new Error(`This site has no ${type} section to change.`);
      return { spec: next, applied: `${type} variant set to ${variant} (${count} section${count > 1 ? "s" : ""}).` };
    }
    default:
      throw new Error(`Unknown change kind "${change.kind}".`);
  }
}

export function parseAspectInstruction(text) {
  const t = String(text || "").toLowerCase();
  if (!t) return null;
  const hex = t.match(/#([0-9a-f]{6})\b/);
  if (hex) return { kind: "palette", palette: { brand: `#${hex[1]}` } };
  if (/\b(midnight|dark mode|make it dark|darker|dark theme)\b/.test(t)) {
    return { kind: "preset", preset: "midnight-bold" };
  }
  if (/\b(warm|cosy|cozy|rustic)\b/.test(t)) return { kind: "preset", preset: "warm-local" };
  if (/\b(clean|professional|corporate)\b/.test(t)) return { kind: "preset", preset: "clean-studio" };
  if (/\b(dashboard|app style|tech look)\b/.test(t)) return { kind: "preset", preset: "app-dashboard" };
  for (const id of PRESET_IDS) {
    if (t.includes(id)) return { kind: "preset", preset: id };
  }
  if (/\b(rounder|more rounded|round corners)\b/.test(t)) return { kind: "radius", radius: "round" };
  if (/\b(sharper|sharp corners|square corners)\b/.test(t)) return { kind: "radius", radius: "sharp" };
  if (/\b(softer|soft corners)\b/.test(t)) return { kind: "radius", radius: "soft" };
  if (/\b(airy|more space|spacious)\b/.test(t)) return { kind: "density", density: "airy" };
  if (/\b(grain|grainy|film grain)\b/.test(t)) return { kind: "texture", texture: "grain" };
  if (/\b(paper texture|paper)\b/.test(t)) return { kind: "texture", texture: "paper" };
  if (/\b(halftone)\b/.test(t)) return { kind: "texture", texture: "halftone" };
  if (/\b(dot ?grid|dotted)\b/.test(t)) return { kind: "texture", texture: "dotgrid" };
  if (/\b(blueprint)\b/.test(t)) return { kind: "texture", texture: "blueprint" };
  if (/\b(contour|topographic)\b/.test(t)) return { kind: "texture", texture: "contour" };
  if (/\b(fluted|ribbed)\b/.test(t)) return { kind: "texture", texture: "fluted" };
  if (/\b(no texture|flat background|plain background)\b/.test(t)) return { kind: "texture", texture: "none" };
  if (/\b(compact|tighter|denser)\b/.test(t)) return { kind: "density", density: "compact" };
  if (/\b(no animation|no motion|stop the motion)\b/.test(t)) return { kind: "motion", motion: "none" };
  return null;
}

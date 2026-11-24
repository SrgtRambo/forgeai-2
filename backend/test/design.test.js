import { test } from "node:test";
import assert from "node:assert/strict";

import {
  contrastRatio,
  parseHex,
  validatePalette,
  repairPalette,
  derivePalette,
} from "../src/site/design/palette.js";
import { findBannedPhrase, isCleanCopy, scanBanned } from "../src/site/design/banned.js";
import { isValidFontPairing, findFontPairing, FONT_PAIRING_IDS, isValidMonoFont } from "../src/site/design/fonts.js";
import { rootVariables, radiusToken, spaceToken, radiusScale } from "../src/site/design/tokens.js";
import { DESIGN_PRESETS, defaultPresetFor, presetDesign, hasBrandColors, enforcePresetDesign } from "../src/site/design/presets.js";

test("contrast ratio: black on white is 21:1", () => {
  const ratio = contrastRatio("#000000", "#ffffff");
  assert.equal(ratio.toFixed(2), "21.00");
});

test("contrast ratio: white on black is 21:1", () => {
  const ratio = contrastRatio("#ffffff", "#000000");
  assert.equal(ratio.toFixed(2), "21.00");
});

test("contrast ratio: #777 on white is below 4.5:1", () => {
  const ratio = contrastRatio("#777777", "#ffffff");
  assert.ok(ratio < 4.5, `#777 on white should be below 4.5:1, got ${ratio}`);
});

test("contrast ratio: same color is 1:1", () => {
  const ratio = contrastRatio("#ff0000", "#ff0000");
  assert.equal(ratio.toFixed(2), "1.00");
});

test("parseHex returns null for invalid input", () => {
  assert.equal(parseHex("not-a-color"), null);
  assert.equal(parseHex("#gggggg"), null);
  assert.deepEqual(parseHex("#ffffff"), [1, 1, 1]);
  assert.deepEqual(parseHex("#000000"), [0, 0, 0]);
});

test("validatePalette: valid palette passes", () => {
  const result = validatePalette({
    bg: "#ffffff",
    surface: "#f5f5f5",
    ink: "#111111",
    muted: "#666666",
    brand: "#0066cc",
    accent: "#ff9900",
  });
  assert.equal(result.ok, true);
  assert.deepEqual(result.errors, []);
});

test("validatePalette: invalid hex fails", () => {
  const result = validatePalette({
    bg: "not-hex",
    surface: "#f5f5f5",
    ink: "#111111",
    muted: "#666666",
    brand: "#0066cc",
    accent: "#ff9900",
  });
  assert.equal(result.ok, false);
  assert.ok(result.errors.some((e) => e.includes("bg")));
});

test("validatePalette: ink on bg below 4.5:1 fails", () => {
  const result = validatePalette({
    bg: "#ffffff",
    surface: "#f5f5f5",
    ink: "#aaaaaa",
    muted: "#666666",
    brand: "#0066cc",
    accent: "#ff9900",
  });
  assert.equal(result.ok, false);
  assert.ok(result.errors.some((e) => e.includes("4.5")));
});

test("validatePalette: brand on bg below 3:1 fails", () => {
  const result = validatePalette({
    bg: "#ffffff",
    surface: "#f5f5f5",
    ink: "#111111",
    muted: "#666666",
    brand: "#eeeeee",
    accent: "#ff9900",
  });
  assert.equal(result.ok, false);
  assert.ok(result.errors.some((e) => e.includes("3:1")));
});

test("validatePalette: bg and surface identical fails", () => {
  const result = validatePalette({
    bg: "#ffffff",
    surface: "#ffffff",
    ink: "#111111",
    muted: "#666666",
    brand: "#0066cc",
    accent: "#ff9900",
  });
  assert.equal(result.ok, false);
  assert.ok(result.errors.some((e) => e.includes("identical")));
});

test("repairPalette: fixes failing contrast", () => {
  const { palette, changed } = repairPalette({
    bg: "#ffffff",
    surface: "#f5f5f5",
    ink: "#eeeeee",
    muted: "#666666",
    brand: "#eeeeee",
    accent: "#ff9900",
  });
  const result = validatePalette(palette);
  assert.equal(result.ok, true);
  assert.equal(changed, true);
});

test("repairPalette: valid palette unchanged", () => {
  const { palette, changed } = repairPalette({
    bg: "#ffffff",
    surface: "#f5f5f5",
    ink: "#111111",
    muted: "#666666",
    brand: "#0066cc",
    accent: "#ff9900",
  });
  assert.equal(changed, false);
  assert.deepEqual(palette.ink, "#111111");
});

test("derivePalette: no customer colors returns null", () => {
  assert.equal(derivePalette(null), null);
  assert.equal(derivePalette({}), null);
});

test("derivePalette: customer colors with adjustment note", () => {
  const palette = derivePalette({ bg: "#ffffff", ink: "#eeeeee", brand: "#eeeeee" });
  assert.ok(palette, "should return a palette");
  assert.ok(palette._adjusted, "should be marked as adjusted");
  assert.ok(palette._adjustmentNote, "should have adjustment note");
});

test("font pairing: valid pairing returns true", () => {
  assert.equal(isValidFontPairing("modern-grotesk", "Inter"), true);
  assert.equal(isValidFontPairing("editorial-serif", "Inter"), true);
});

test("font pairing: mismatched pairing returns false", () => {
  assert.equal(isValidFontPairing("modern-grotesk", "Lora"), false);
});

test("font pairing: unknown pairing returns false", () => {
  assert.equal(isValidFontPairing("not-a-font", "Inter"), false);
});

test("FONT_PAIRING_IDS has 10 entries", () => {
  assert.equal(FONT_PAIRING_IDS.size, 10);
});

test("findFontPairing returns the pairing object", () => {
  const p = findFontPairing("warm-serif");
  assert.ok(p);
  assert.equal(p.display, "Playfair Display");
  assert.equal(p.body, "Source Sans 3");
});

test("banned phrase: catches lorem ipsum", () => {
  assert.equal(findBannedPhrase("Lorem ipsum dolor sit amet"), "lorem ipsum");
});

test("banned phrase: catches unlock", () => {
  assert.equal(findBannedPhrase("Unlock your potential"), "unlock");
});

test("banned phrase: catches game changer", () => {
  assert.equal(findBannedPhrase("A game changer for your business"), "game changer");
});

test("banned phrase: clean copy returns null", () => {
  assert.equal(findBannedPhrase("Fast plumbing repairs for local homeowners."), null);
});

test("banned phrase: case insensitive", () => {
  assert.equal(findBannedPhrase("LOREM IPSUM"), "lorem ipsum");
  assert.equal(findBannedPhrase("Revolutionary"), "revolutionary");
});

test("isCleanCopy: true for clean text", () => {
  assert.equal(isCleanCopy("Reliable service you can trust."), true);
});

test("isCleanCopy: false for banned text", () => {
  assert.equal(isCleanCopy("Click here to unlock savings."), false);
});

test("scanBanned: returns hits with paths", () => {
  const hits = scanBanned({ heading: "Click here now", body: "Clean text here." });
  assert.equal(hits.length, 1);
  assert.equal(hits[0].phrase, "click here");
});

test("rootVariables: generates CSS custom properties", () => {
  const css = rootVariables({
    palette: {
      bg: "#ffffff",
      surface: "#f5f5f5",
      ink: "#111111",
      muted: "#666666",
      brand: "#0066cc",
      accent: "#ff9900",
    },
    fonts: { display: "modern-grotesk", body: "Inter" },
    radius: "soft",
    density: "regular",
  });
  assert.ok(css.includes("--bg: #ffffff;"));
  assert.ok(css.includes("--brand: #0066cc;"));
  assert.ok(css.includes("--font-display:"));
  assert.ok(css.includes("--space-unit: 1rem;"));
});

test("radiusToken: maps radius values", () => {
  assert.equal(radiusToken("sharp"), "0.25rem");
  assert.equal(radiusToken("soft"), "0.75rem");
  assert.equal(radiusToken("round"), "1.5rem");
  assert.equal(radiusToken("unknown"), "0.75rem");
});

test("spaceToken: maps density values", () => {
  assert.equal(spaceToken("compact"), "0.85rem");
  assert.equal(spaceToken("regular"), "1rem");
  assert.equal(spaceToken("airy"), "1.25rem");
  assert.equal(spaceToken("unknown"), "1rem");
});

test("design presets: every preset palette passes validatePalette", () => {
  for (const [id, preset] of Object.entries(DESIGN_PRESETS)) {
    const result = validatePalette(preset.palette);
    assert.equal(result.ok, true, `${id}: ${(result.errors || []).join("; ")}`);
    assert.equal(isValidFontPairing(preset.fonts.display, preset.fonts.body), true, `${id} fonts`);
  }
});

test("design presets: defaultPresetFor picks by business type", () => {
  assert.equal(defaultPresetFor({ businessType: "restaurant" }), DESIGN_PRESETS["warm-local"]);
  assert.equal(defaultPresetFor({ businessType: "health" }), DESIGN_PRESETS["clean-studio"]);
  assert.equal(defaultPresetFor({ archetype: "saas" }), DESIGN_PRESETS["app-dashboard"]);
  assert.equal(defaultPresetFor({ businessType: "fitness" }), DESIGN_PRESETS["midnight-bold"]);
  assert.equal(defaultPresetFor({}), DESIGN_PRESETS["warm-local"]);
});

test("radiusScale: differentiates sm/md/lg around the base radius", () => {
  assert.deepEqual(radiusScale("soft"), { sm: "0.375rem", md: "0.75rem", lg: "1.5rem" });
  assert.deepEqual(radiusScale("sharp"), { sm: "0.125rem", md: "0.25rem", lg: "0.5rem" });
});

test("rootVariables: radius tokens differ and body font name resolves to a stack", () => {
  const css = rootVariables({
    palette: { bg: "#ffffff", surface: "#f6f6f3", ink: "#131311", muted: "#5c5c58", brand: "#1e4d3b", accent: "#b07d2b" },
    fonts: { display: "modern-grotesk", body: "Inter" },
    radius: "soft",
    density: "regular",
  });
  assert.ok(css.includes("--radius-sm: 0.375rem;"));
  assert.ok(css.includes("--radius-md: 0.75rem;"));
  assert.ok(css.includes("--radius-lg: 1.5rem;"));
  assert.ok(css.includes("--font-body: Inter, system-ui, sans-serif;"));
});

test("rootVariables: emits --font-mono only when fonts.mono is set", () => {
  const withMono = rootVariables({ fonts: { display: "refined-sans", body: "Manrope", mono: "jetbrains-mono" } });
  assert.ok(withMono.includes("--font-mono:"));
  assert.ok(withMono.includes("JetBrains Mono"));
  const without = rootVariables({ fonts: { display: "refined-sans", body: "Manrope" } });
  assert.ok(!without.includes("--font-mono:"));
});

test("isValidMonoFont: known ids only", () => {
  assert.equal(isValidMonoFont("jetbrains-mono"), true);
  assert.equal(isValidMonoFont("system-mono"), true);
  assert.equal(isValidMonoFont("comic-mono"), false);
});

test("enforcePresetDesign replaces a model palette with the type preset", () => {
  const spec = {
    meta: { businessType: "service" },
    design: {
      palette: { bg: "#1e3a8a", surface: "#1d4ed8", ink: "#ffffff", muted: "#bfdbfe", brand: "#2563eb", accent: "#60a5fa" },
      fonts: { display: "geometric", body: "Outfit" },
      radius: "sharp",
      density: "compact",
      motion: "none",
      imageStyle: "bright",
    },
  };
  const out = enforcePresetDesign(spec, { businessType: "service" });
  assert.deepEqual(out.design, presetDesign(DESIGN_PRESETS["warm-local"]));
});

test("enforcePresetDesign keeps the design when brand colors were supplied", () => {
  const spec = { meta: { businessType: "service" }, design: { palette: { brand: "#123456" } } };
  const out = enforcePresetDesign(spec, {
    businessType: "service",
    brandColors: { brand: "#123456" },
  });
  assert.equal(out, spec);
});

test("presetDesign returns a copy and hasBrandColors reads the shapes", () => {
  const d = presetDesign(DESIGN_PRESETS["warm-local"]);
  d.palette.brand = "#000000";
  assert.notEqual(DESIGN_PRESETS["warm-local"].palette.brand, "#000000");
  assert.equal(hasBrandColors(null), false);
  assert.equal(hasBrandColors({}), false);
  assert.equal(hasBrandColors([]), false);
  assert.equal(hasBrandColors({ brand: "#123456" }), true);
  assert.equal(hasBrandColors(["#123456"]), true);
});

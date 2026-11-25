// Good-sites batch: brand-named CSS variables in reference extraction,
// and two presets distilled from award-tier sites (Allbirds / the
// Linear-Vercel-Notion consensus).
import test from "node:test";
import assert from "node:assert/strict";

import { extractDesignEvidence, paletteFromEvidence } from "../src/site/reference.js";
import { DESIGN_PRESETS, defaultPresetFor, presetDesign } from "../src/site/design/presets.js";
import { validatePalette } from "../src/site/design/palette.js";

test("extractor reads brand-named CSS variables", () => {
  const evidence = extractDesignEvidence(
    "<html><head></head><body></body></html>",
    [":root { --brand: #1e4d3b; --accent: #b07d2b; --gap: #ff0000; } body { color: #222222; background: #ffffff; }"],
  );
  assert.equal(evidence.named.brand, "#1e4d3b");
  assert.equal(evidence.named.accent, "#b07d2b");
});

test("named brand variable outranks color frequency", () => {
  const evidence = extractDesignEvidence(
    "<html><body></body></html>",
    [":root { --brand: #1e4d3b; } .a { color: #ff5500; } .b { color: #ff5500; } .c { color: #ff5500; background: #ffffff; } .d { color: #111111; }"],
  );
  const palette = paletteFromEvidence(evidence);
  assert.ok(palette);
  assert.equal(palette.brand, "#1e4d3b");
});

test("the two distilled presets pass palette validation untouched", () => {
  for (const id of ["bone-studio", "mono-saas"]) {
    const result = validatePalette(DESIGN_PRESETS[id].palette);
    assert.equal(result.ok, true, `${id}: ${result.errors?.join("; ")}`);
  }
});

test("retail routes to bone-studio; mono-saas carries the dot grid", () => {
  assert.equal(defaultPresetFor({ businessType: "retail" }), DESIGN_PRESETS["bone-studio"]);
  assert.equal(defaultPresetFor({ businessType: "ecommerce" }), DESIGN_PRESETS["bone-studio"]);
  assert.equal(presetDesign(DESIGN_PRESETS["mono-saas"]).texture, "dotgrid");
  assert.equal(DESIGN_PRESETS["bone-studio"].palette.brand, "#263144"); // Allbirds navy
});

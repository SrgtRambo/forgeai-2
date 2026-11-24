import { test } from "node:test";
import assert from "node:assert/strict";
import { buildSpecFromAnalysis } from "../src/site/build-spec-from-analysis.js";
import { applyAspectChange, parseAspectInstruction } from "../src/site/revise.js";
import { validateSpec } from "../src/site/spec.js";

function baseSpec() {
  return buildSpecFromAnalysis({
    businessType: "restaurant",
    businessName: "Testaurant",
    businessSummary: "A neighborhood restaurant.",
  });
}

test("preset change swaps the whole design and stays valid", () => {
  const { spec, applied } = applyAspectChange(baseSpec(), { kind: "preset", preset: "midnight-bold" });
  assert.equal(spec.design.palette.brand, "#c8f04a");
  assert.match(applied, /midnight-bold/);
  assert.equal(validateSpec(spec).ok, true);
});

test("palette change sets the brand color and keeps exactly six roles", () => {
  const { spec } = applyAspectChange(baseSpec(), { kind: "palette", palette: { brand: "#1e4d3b" } });
  assert.deepEqual(Object.keys(spec.design.palette).sort(), ["accent", "bg", "brand", "ink", "muted", "surface"]);
  assert.equal(validateSpec(spec).ok, true);
});

test("fonts change applies the pairing's display id and body font", () => {
  const { spec } = applyAspectChange(baseSpec(), { kind: "fonts", pairing: "warm-serif" });
  assert.equal(spec.design.fonts.display, "warm-serif");
  assert.equal(spec.design.fonts.body, "Source Sans 3");
});

test("section-variant change applies to matching sections", () => {
  const { spec, applied } = applyAspectChange(baseSpec(), { kind: "section-variant", type: "hero", variant: "centered" });
  const hero = spec.pages.flatMap((p) => p.sections).find((s) => s.type === "hero");
  assert.equal(hero.variant, "centered");
  assert.match(applied, /centered/);
});

test("invalid changes throw with a useful message", () => {
  assert.throws(() => applyAspectChange(baseSpec(), { kind: "preset", preset: "nope" }), /Unknown preset/);
  assert.throws(() => applyAspectChange(baseSpec(), { kind: "radius", radius: "blob" }), /radius must be one of/);
  assert.throws(() => applyAspectChange(baseSpec(), { kind: "palette", palette: { brand: "blue" } }), /#rrggbb/);
});

test("parser maps common phrasings and returns null for free-form edits", () => {
  assert.deepEqual(parseAspectInstruction("make it dark"), { kind: "preset", preset: "midnight-bold" });
  assert.deepEqual(parseAspectInstruction("use #1e4d3b as our main color"), { kind: "palette", palette: { brand: "#1e4d3b" } });
  assert.deepEqual(parseAspectInstruction("rounder corners please"), { kind: "radius", radius: "round" });
  assert.deepEqual(parseAspectInstruction("give it more space"), { kind: "density", density: "airy" });
  assert.equal(parseAspectInstruction("rewrite the headline to say Fresh Daily"), null);
});

import { test } from "node:test";
import assert from "node:assert/strict";
import { variants as heroVariants } from "../src/site/sections/hero.js";
import { variants as galleryVariants } from "../src/site/sections/gallery.js";
import { variants as featureVariants } from "../src/site/sections/feature.js";
import { variants as footerVariants } from "../src/site/sections/footer.js";
import { variants as ctaVariants } from "../src/site/sections/cta.js";
import { buildSpecFromAnalysis } from "../src/site/build-spec-from-analysis.js";
import { buildSite } from "../src/site/build.js";
import { validateSpec } from "../src/site/spec.js";
import { presetDesign, getPreset } from "../src/site/design/presets.js";
import { summarizeTapTargets } from "../src/qa/index.js";
import { applyAspectChange, parseAspectInstruction } from "../src/site/revise.js";

const ctx = (over = {}) => ({
  content: {},
  images: { "a.jpg": "assets/images/a.jpg", "b.jpg": "assets/images/b.jpg" },
  imageCredits: {},
  palette: {},
  fonts: {},
  density: "regular",
  radius: "soft",
  motion: "subtle",
  imageStyle: "natural",
  ...over,
});

test("hero display: giant headline over one image", () => {
  const html = heroVariants.display.render(ctx({ content: { heading: "MOVEN", body: "Carbon bikes.", imageId: "a.jpg", imageAlt: "Bike" } }));
  assert.ok(html.includes("hero display"));
  assert.ok(html.includes("display-image"));
  assert.ok(heroVariants.display.css.includes("12.5vw"));
});

test("gallery arc: fans with motion, flat without, empty without images", () => {
  const items = [{ imageId: "a.jpg", alt: "A" }, { imageId: "b.jpg", alt: "B" }];
  const fanned = galleryVariants.arc.render(ctx({ content: { items } }));
  assert.ok(fanned.includes("gallery arc") && !fanned.includes("arc-flat"));
  const flat = galleryVariants.arc.render(ctx({ motion: "none", content: { items } }));
  assert.ok(flat.includes("arc-flat"));
  assert.equal(galleryVariants.arc.render(ctx({ content: { items: [] } })), "");
});

test("feature editorial: rail + columns + image; frame layout without cards", () => {
  const full = featureVariants.editorial.render(ctx({ content: { heading: "brün", body: "Oak and wool.", imageId: "a.jpg", imageAlt: "Chair", items: [{ name: "Stool", imageId: "b.jpg", imageAlt: "Stool" }] } }));
  assert.ok(full.includes("editorial-rail") && full.includes("editorial-image"));
  const frame = featureVariants.editorial.render(ctx({ content: { heading: "brün", imageId: "a.jpg", imageAlt: "Chair" } }));
  assert.ok(frame.includes("no-rail") && !frame.includes("editorial-rail"));
});

test("footer large-type: giant brand across the base", () => {
  const html = footerVariants["large-type"].render(ctx({ content: { brand: "Tumble", notice: "© 2026" } }));
  assert.ok(html.includes("footer-giant"));
  assert.ok(html.includes("Tumble"));
  assert.ok(footerVariants["large-type"].css.includes("11.5vw"));
});

test("cta backdrop: blurred photo layer, gradient fallback without one", () => {
  const withImg = ctaVariants.backdrop.render(ctx({ content: { heading: "Go", imageId: "a.jpg" } }));
  assert.ok(withImg.includes("cta-backdrop-bg"));
  assert.ok(ctaVariants.backdrop.css.includes("blur(7px)"));
  const noImg = ctaVariants.backdrop.render(ctx({ content: { heading: "Go" } }));
  assert.ok(!noImg.includes("cta-backdrop-bg"));
});

test("textures: presets map, spec validates, build applies design default + section override", async () => {
  assert.equal(presetDesign(getPreset("warm-local")).texture, "paper");
  assert.equal(presetDesign(getPreset("app-dashboard")).texture, "blueprint");
  const spec = buildSpecFromAnalysis({ businessType: "restaurant", businessName: "Tex", businessSummary: "Food." });
  spec.design.texture = "grain";
  assert.ok(validateSpec(spec).ok);
  spec.design.texture = "sparkle";
  assert.ok(!validateSpec(spec).ok);
  spec.design.texture = "grain";
  const hero = spec.pages[0].sections.find((s) => s.type === "hero");
  hero.texture = "halftone";
  const { files } = await buildSite(spec, [], {});
  assert.ok(files["index.html"].includes("tex-grain"));
  assert.ok(files["index.html"].includes("tex-halftone"));
  assert.ok(files["css/site.css"].includes(".tex-grain.tex-grain"));
  assert.ok(files["css/site.css"].includes("feTurbulence"));
});

test("revise: texture changes apply and parse from plain words", () => {
  const spec = buildSpecFromAnalysis({ businessType: "restaurant", businessName: "Rev", businessSummary: "Food." });
  const out = applyAspectChange(spec, { kind: "texture", texture: "blueprint" });
  assert.equal(out.spec.design.texture, "blueprint");
  assert.deepEqual(parseAspectInstruction("make it grainy"), { kind: "texture", texture: "grain" });
  assert.deepEqual(parseAspectInstruction("plain background please"), { kind: "texture", texture: "none" });
});

test("summarizeTapTargets flags sub-44px controls and caps the list", () => {
  const boxes = [
    { tag: "button", text: "OK", width: 60, height: 48 },
    { tag: "button", text: "x", width: 28, height: 28 },
    { tag: "input", text: "", width: 200, height: 30 },
  ];
  const out = summarizeTapTargets(boxes);
  assert.equal(out.length, 2);
  assert.equal(out[0].width, 28);
});

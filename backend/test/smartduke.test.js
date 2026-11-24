import { test } from "node:test";
import assert from "node:assert/strict";
import { variants as heroVariants } from "../src/site/sections/hero.js";
import { variants as menuVariants } from "../src/site/sections/menu.js";
import { buildSpecFromAnalysis } from "../src/site/build-spec-from-analysis.js";
import { buildSite, dedupeIds } from "../src/site/build.js";
import { validateSpec } from "../src/site/spec.js";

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

test("hero scenes: scrub renders every stage, first active, with dots", () => {
  const html = heroVariants.scenes.render(ctx({
    content: { items: [
      { heading: "Beans in", imageId: "a.jpg", imageAlt: "Beans" },
      { heading: "Espresso out", imageId: "b.jpg", imageAlt: "Pour" },
    ] },
  }));
  assert.ok(html.includes("hero scenes scrub"));
  assert.equal((html.match(/<div class="scene[" ]/g) || []).length, 2);
  assert.ok(html.includes("scene-dot"));
  assert.ok(html.includes("--stages:2"));
});

test("hero scenes: motion off renders a single static scene", () => {
  const html = heroVariants.scenes.render(ctx({
    motion: "none",
    content: { items: [{ heading: "One" }, { heading: "Two" }] },
  }));
  assert.ok(!html.includes("scrub"));
  assert.ok(html.includes("One"));
  assert.ok(!html.includes("Two"));
});

test("menu showcase: tabs and panels per item, empty items render nothing", () => {
  const html = menuVariants.showcase.render(ctx({
    content: { heading: "Flavors", items: [
      { name: "Wildflower", price: "$12", description: "Light.", imageId: "a.jpg", imageAlt: "Jar" },
      { name: "Buckwheat", price: "$14" },
    ] },
  }));
  assert.equal((html.match(/<button[^>]*showcase-tab/g) || []).length, 2);
  assert.equal((html.match(/class="showcase-panel"/g) || []).length, 2);
  assert.ok(html.includes('data-index="1" hidden'));
  assert.equal(menuVariants.showcase.render(ctx({ content: { items: [] } })), "");
});

test("built site: tone class + data-motion land on sections, engines ship in app.js", async () => {
  const spec = buildSpecFromAnalysis({ businessType: "restaurant", businessName: "Tone Test", businessSummary: "Food." });
  const cta = spec.pages[0].sections.find((s) => s.type === "cta");
  if (cta) { cta.tone = "brand"; cta.motion = "none"; }
  const { files } = await buildSite(spec, [], {});
  if (cta) {
    assert.ok(files["index.html"].includes('class="tone-brand'));
    assert.ok(files["index.html"].includes('data-motion="none"'));
  }
  assert.ok(files["css/site.css"].includes(".tone-brand"));
  assert.ok(files["js/app.js"].includes("hero.scenes"));
  assert.ok(files["js/app.js"].includes("showcase-tab"));
  assert.ok(files["js/app.js"].includes("aria-label', text") || files["js/app.js"].includes("aria-label"));
});

test("spec validation rejects bad tone/motion, accepts good ones", () => {
  const spec = buildSpecFromAnalysis({ businessType: "restaurant", businessName: "V", businessSummary: "Food." });
  const s0 = spec.pages[0].sections[0];
  s0.tone = "neon";
  assert.ok(!validateSpec(spec).ok);
  s0.tone = "dark";
  assert.ok(validateSpec(spec).ok);
  s0.motion = "wild";
  assert.ok(!validateSpec(spec).ok);
  s0.motion = "none";
  assert.ok(validateSpec(spec).ok);
});

test("dedupeIds renames repeated ids and their paired references", () => {
  const html = '<section aria-labelledby="menu-menu-heading"><h2 id="menu-menu-heading">Menu</h2></section>' +
    '<section aria-labelledby="menu-menu-heading"><h2 id="menu-menu-heading">Roasts</h2></section>' +
    '<p id="unique">x</p>';
  const out = dedupeIds(html);
  assert.ok(out.includes('id="menu-menu-heading-2"'));
  assert.ok(out.includes('aria-labelledby="menu-menu-heading-2"'));
  assert.ok(out.includes('id="unique"'));
  assert.equal((out.match(/id="menu-menu-heading"/g) || []).length, 1);
});

test("built page with two menu sections has no duplicate ids", async () => {
  const spec = buildSpecFromAnalysis({ businessType: "restaurant", businessName: "Dupes", businessSummary: "Food." });
  spec.pages[0].sections.push({ type: "menu", variant: "showcase", content: { heading: "Roasts", items: [{ name: "Light", price: "$14" }] } });
  const { files } = await buildSite(spec, [], {});
  const ids = [...files["index.html"].matchAll(/\bid="([^"]+)"/g)].map((m) => m[1]);
  assert.equal(new Set(ids).size, ids.length);
});

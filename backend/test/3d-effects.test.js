import { test } from "node:test";
import assert from "node:assert/strict";
import { variants as heroVariants } from "../src/site/sections/hero.js";
import { variants as servicesVariants } from "../src/site/sections/services.js";
import { variants as pricingVariants } from "../src/site/sections/pricing.js";
import { isValidSection, sectionVariants } from "../src/site/catalog.js";
import { buildSpecFromAnalysis } from "../src/site/build-spec-from-analysis.js";
import { buildSite } from "../src/site/build.js";

const baseCtx = (over = {}) => ({
  content: { heading: "Shine On", body: "We polish things.", imageId: "hero-1", imageAlt: "Shop front", stat: "12+", statLabel: "years in town" },
  images: { "hero-1": "assets/images/hero-1.jpg" },
  imageCredits: {},
  palette: {},
  fonts: {},
  density: "regular",
  radius: "soft",
  motion: "subtle",
  imageStyle: "natural",
  ...over,
});

test("catalog: shader and depth are valid hero variants", () => {
  assert.ok(sectionVariants("hero").includes("shader"));
  assert.ok(sectionVariants("hero").includes("depth"));
  assert.ok(isValidSection("hero", "shader"));
  assert.ok(isValidSection("hero", "depth"));
});

test("hero shader: WebGL canvas only when motion is subtle, headline always", () => {
  const withMotion = heroVariants.shader.render(baseCtx());
  assert.ok(withMotion.includes('class="hero-shader"'));
  assert.ok(withMotion.includes("Shine On"));
  const noMotion = heroVariants.shader.render(baseCtx({ motion: "none" }));
  assert.ok(!noMotion.includes("hero-shader"));
  assert.ok(noMotion.includes("Shine On"));
  // The CSS gradient fallback is part of the variant CSS either way.
  assert.ok(heroVariants.shader.css.includes("linear-gradient(140deg"));
});

test("hero depth: layered stage with data-depth planes and a floating stat card", () => {
  const html = heroVariants.depth.render(baseCtx());
  assert.ok(html.includes("depth-stage"));
  assert.ok(html.includes('data-depth="0.35"'));
  assert.ok(html.includes('data-depth="0.8"'));
  assert.ok(html.includes("depth-card"));
  assert.ok(html.includes("12+"));
  const noStat = heroVariants.depth.render(baseCtx({ content: { heading: "Hi", body: "There." } }));
  assert.ok(!noStat.includes("depth-card"));
  assert.ok(noStat.includes("depth-initial"));
  assert.ok(heroVariants.depth.css.includes("perspective:1100px"));
  assert.ok(heroVariants.depth.css.includes("translateZ(70px)"));
});

test("tilt hooks: service and pricing cards carry data-tilt", () => {
  const services = servicesVariants["grid-cards"].render(baseCtx({
    content: { heading: "Services", items: [{ heading: "Wash", body: "Fast." }] },
  }));
  assert.ok(services.includes("service-card\" data-tilt"));
  const pricing = pricingVariants.compare.render(baseCtx({
    content: { heading: "Pricing", plans: [{ name: "Pro", price: "$9", featured: true, features: ["A"] }] },
  }));
  assert.ok(pricing.includes('data-tilt'));
});

test("built site: 3D engines and fold reveal ship with subtle motion", async () => {
  const spec = buildSpecFromAnalysis({ businessType: "restaurant", businessName: "Depth Diner", businessSummary: "Food." });
  spec.pages[0].sections[1] = {
    type: "hero",
    variant: "shader",
    content: { heading: "Depth Diner", body: "Food." },
  };
  const { files } = await buildSite(spec, [], {});
  assert.ok(files["js/app.js"].includes("hero-shader"));
  assert.ok(files["js/app.js"].includes("depth-stage"));
  assert.ok(files["js/app.js"].includes("[data-tilt]"));
  // The fold reveal, retuned to Cudic: 28 px at 650 ms on the touch
  // spring, no 3D tilt for ordinary content (was 12 px at 400 ms —
  // 2026-12-01: the old rise read as nothing on a phone).
  assert.ok(files["css/site.css"].includes("translateY(28px)"));
  assert.ok(files["css/site.css"].includes("650ms var(--spring-touch)"));
  assert.ok(files["css/site.css"].includes("[data-tilt]"));
  assert.ok(files["index.html"].includes('class="hero-shader"'));
});

test("built site: motion none keeps the tilt styles out", async () => {
  const spec = buildSpecFromAnalysis({ businessType: "restaurant", businessName: "Flat Diner", businessSummary: "Food." });
  spec.design.motion = "none";
  const { files } = await buildSite(spec, [], {});
  assert.ok(!files["css/site.css"].includes("[data-tilt]"));
  assert.ok(!files["css/site.css"].includes("html.motion-ready main section"));
});

test("kinetic headline splitter survives the app.js template literal", async () => {
  const spec = buildSpecFromAnalysis({ businessType: "restaurant", businessName: "Split Diner", businessSummary: "Food." });
  const { files } = await buildSite(spec, [], {});
  assert.ok(files["js/app.js"].includes("split(/\\s+/)"));
});

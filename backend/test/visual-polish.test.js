import { test } from "node:test";
import assert from "node:assert/strict";
import { variants as heroVariants } from "../src/site/sections/hero.js";
import { variants as ctaVariants } from "../src/site/sections/cta.js";
import { variants as pricingVariants } from "../src/site/sections/pricing.js";
import { buildSpecFromAnalysis } from "../src/site/build-spec-from-analysis.js";
import { buildSite } from "../src/site/build.js";

const baseCtx = (over = {}) => ({
  content: { heading: "Shine On", body: "We polish things.", imageId: "hero-1", imageAlt: "Shop front" },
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

test("hero particles: canvas only when motion is subtle", () => {
  const withMotion = heroVariants.particles.render(baseCtx());
  assert.ok(withMotion.includes('class="hero-particles"'));
  const noMotion = heroVariants.particles.render(baseCtx({ motion: "none" }));
  assert.ok(!noMotion.includes("hero-particles"));
  assert.ok(noMotion.includes("Shine On"));
});

test("cta glass: frosted card with backdrop blur, with and without a photo", () => {
  const ctx = baseCtx({ content: { heading: "Visit us", buttonLabel: "Book", buttonHref: "#contact", imageId: "hero-1", imageAlt: "Cafe" } });
  const html = ctaVariants.glass.render(ctx);
  assert.ok(html.includes("cta-glass-card"));
  assert.ok(ctaVariants.glass.css.includes("backdrop-filter:blur(14px)"));
  const noPhoto = ctaVariants.glass.render(baseCtx({ content: { heading: "Visit us" }, images: {} }));
  assert.ok(noPhoto.includes("cta-glass-card"));
  assert.ok(!noPhoto.includes("cta-glass-bg"));
});

test("pricing compare: featured card gets the animated conic border", () => {
  assert.ok(pricingVariants.compare.css.includes("conic-gradient(from var(--angle)"));
  assert.ok(pricingVariants.compare.css.includes("@property --angle"));
  const html = pricingVariants.compare.render(baseCtx({
    content: { heading: "Pricing", plans: [{ name: "Pro", price: "$9", featured: true, features: ["A"] }] },
  }));
  assert.ok(html.includes("compare-card featured"));
});

test("built site carries the glow token and the particle engine", async () => {
  const spec = buildSpecFromAnalysis({ businessType: "restaurant", businessName: "Glow Diner", businessSummary: "Food." });
  const { files } = await buildSite(spec, [], {});
  assert.ok(files["css/site.css"].includes("--glow: color-mix(in srgb, var(--brand) 45%, transparent)"));
  assert.ok(files["js/app.js"].includes("hero-particles"));
});

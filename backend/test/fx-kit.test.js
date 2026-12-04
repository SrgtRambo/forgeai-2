// Effects kit integration tests: the trimmed kit files ship in the ZIP
// only when the spec allows motion, the new carousel / steps-stacked
// variants render their kit hooks, and the nav carries the header class.
import { test } from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import { variants as testimonialsVariants } from "../src/site/sections/testimonials.js";
import { variants as processVariants } from "../src/site/sections/process.js";
import { variants as navVariants } from "../src/site/sections/nav.js";
import { variants as statsVariants } from "../src/site/sections/stats.js";
import { variants as menuVariants } from "../src/site/sections/menu.js";
import { variants as pricingVariants } from "../src/site/sections/pricing.js";
import { isValidSection, sectionVariants } from "../src/site/catalog.js";
import { buildSpecFromAnalysis } from "../src/site/build-spec-from-analysis.js";
import { buildSite, buildFxCss, buildFxJs, fxEnabled, moduleDir, setFxKitAssets } from "../src/site/build.js";

const FIXTURE_DIR = path.join(process.cwd(), "test", "fixtures");

const baseCtx = (over = {}) => ({
  content: {
    heading: "What people say",
    quotes: [
      { text: "Great work.", name: "Sam", role: "Owner" },
      { text: "Fast and friendly.", name: "Jo", role: "Manager" },
      { text: "Would hire again.", name: "Alex", role: "Director" },
    ],
  },
  images: {},
  imageCredits: {},
  palette: {},
  fonts: {},
  density: "regular",
  radius: "soft",
  motion: "subtle",
  imageStyle: "natural",
  ...over,
});

function fixtureSpec() {
  const analysis = JSON.parse(fs.readFileSync(path.join(FIXTURE_DIR, "plumber.json"), "utf8"));
  return buildSpecFromAnalysis(analysis);
}

test("catalog: carousel and steps-stacked are valid variants", () => {
  assert.ok(sectionVariants("testimonials").includes("carousel"));
  assert.ok(sectionVariants("process").includes("steps-stacked"));
  assert.ok(isValidSection("testimonials", "carousel"));
  assert.ok(isValidSection("process", "steps-stacked"));
});

test("testimonials carousel: fx-carousel skeleton with slides, controls and dots container", () => {
  const html = testimonialsVariants.carousel.render(baseCtx());
  assert.ok(html.includes('class="fx-carousel"'));
  assert.ok(html.includes('class="fx-carousel-track"'));
  assert.equal((html.match(/fx-carousel-slide/g) || []).length, 3);
  assert.ok(html.includes("Great work."));
  assert.ok(html.includes("Would hire again."));
  assert.ok(html.includes("fx-carousel-prev"));
  assert.ok(html.includes("fx-carousel-next"));
  assert.ok(html.includes("fx-carousel-dots"));
  // Base layout lives in the variant CSS so the slides never render as
  // a broken row when the kit is absent (motion "none").
  assert.ok(testimonialsVariants.carousel.css.includes(".fx-carousel { overflow:hidden; }"));
  assert.ok(testimonialsVariants.carousel.css.includes(".fx-carousel-slide { flex:0 0 100%"));

  const empty = testimonialsVariants.carousel.render(
    baseCtx({ content: { heading: "What people say", quotes: [] } }),
  );
  assert.equal(empty, "");
});

test("process steps-stacked: fx-stack wrapper with a card per step", () => {
  const html = processVariants["steps-stacked"].render(
    baseCtx({
      content: {
        heading: "How it works",
        steps: [
          { heading: "Call", body: "Tell us what broke." },
          { heading: "Quote", body: "Fixed price, no surprises." },
          { heading: "Fix", body: "We come and fix it." },
        ],
      },
    }),
  );
  assert.ok(html.includes('class="fx-stack"'));
  assert.ok(html.includes('data-cards="3"'));
  assert.equal((html.match(/fx-stack-card/g) || []).length, 3);
  assert.ok(html.includes("How it works"));
  assert.ok(html.includes("Fixed price"));
  assert.ok(processVariants["steps-stacked"].css.includes("min-height:220px"));
});

test("nav: all three variants carry the fx-header class for the kit header shadow", () => {
  for (const name of ["split", "centered", "minimal"]) {
    const html = navVariants[name].render(baseCtx({ content: {} }));
    assert.ok(html.includes("fx-header"), `${name} has fx-header`);
  }
});

test("fxEnabled: the kit ships on every site, every time (no motionless build, 2026-12-01)", () => {
  // 2eaab90 + site-download.server.ts specForAvailableKit: a missing
  // kit once shipped motionless live sites, so the kit is unconditional
  // now — motion only chooses which effects run, never whether the
  // kit files exist. plan-to-spec.ts normalises motion to "subtle".
  assert.equal(fxEnabled({ design: { motion: "none" } }), true);
  assert.equal(fxEnabled({ design: { motion: "subtle" } }), true);
  assert.equal(fxEnabled({ design: { motion: "expressive" } }), true);
  assert.equal(fxEnabled({ design: {} }), true);
  assert.equal(fxEnabled({}), true);
});

test("buildFxCss: kit CSS with the brand accent appended, whatever the motion", () => {
  const css = buildFxCss({ design: { motion: "subtle", palette: { brand: "#123456" } } });
  assert.ok(css.includes(".fx-carousel-dot"));
  assert.ok(css.includes(".fx-stack-card"));
  assert.ok(css.includes(".fx-header.fx-scrolled"));
  assert.ok(css.includes(":root { --fx-accent: #123456; }"));
  // A non-hex brand never lands in the stylesheet (CSS injection guard).
  const bad = buildFxCss({ design: { motion: "subtle", palette: { brand: "red; } body{display:none" } } });
  assert.ok(bad.includes("--fx-accent: #006a63;"));
  assert.ok(!bad.includes("display:none"));
  // Motion "none" no longer disables the kit (2026-12-01): the kit
  // ships and the motion CSS itself stays inert without .motion-ready.
  const none = buildFxCss({ design: { motion: "none", palette: { brand: "#123456" } } });
  assert.ok(none.includes(".fx-carousel-dot"));
  assert.ok(none.includes(":root { --fx-accent: #123456; }"));
});

test("buildFxJs: kit script present for every motion, including none", () => {
  const js = buildFxJs({ design: { motion: "expressive" } });
  assert.ok(js.includes("ForgeEffects"));
  assert.ok(js.includes("fx-carousel"));
  assert.ok(js.includes("Lenis"));
  assert.ok(buildFxJs({ design: { motion: "none" } }).includes("ForgeEffects"));
});

test("buildSite: kit files, vendor libs and page wiring ship when motion is allowed", async () => {
  const spec = fixtureSpec();
  spec.design.motion = "expressive";
  const { files } = await buildSite(spec, spec.images, { baseUrl: "https://example.com" });

  assert.ok(files["css/fx.css"], "css/fx.css exists");
  assert.ok(files["js/fx.js"], "js/fx.js exists");
  assert.ok(files["js/vendor/gsap.min.js"], "vendored gsap exists");
  assert.ok(files["js/vendor/ScrollTrigger.min.js"], "vendored ScrollTrigger exists");
  assert.ok(files["js/vendor/lenis.min.js"], "vendored lenis exists");
  // Vendored libs are the real libraries, not stubs.
  assert.ok(files["js/vendor/gsap.min.js"].length > 50000);
  assert.ok(files["js/vendor/lenis.min.js"].length > 10000);
  assert.ok(files["css/fx.css"].includes(".fx-carousel-dot"));
  assert.ok(files["js/fx.js"].includes("window.ForgeEffects"));

  const html = files["index.html"];
  assert.ok(html.includes('<link rel="stylesheet" href="css/fx.css">'));
  assert.ok(html.includes('<script defer src="js/vendor/gsap.min.js"></script>'));
  assert.ok(html.includes('<script defer src="js/vendor/ScrollTrigger.min.js"></script>'));
  assert.ok(html.includes('<script defer src="js/vendor/lenis.min.js"></script>'));
  assert.ok(html.includes('<script defer src="js/fx.js"></script>'));
  assert.ok(html.includes('<script defer src="js/app.js"></script>'));
  // Expressive motion enables velocity skew; subtle does not.
  assert.ok(html.includes('"skew":true'));
  assert.ok(html.includes("fx-header"));
});

test("buildSite: subtle motion ships the kit but disables skew", async () => {
  const spec = fixtureSpec();
  spec.design.motion = "subtle";
  const { files } = await buildSite(spec, spec.images, { baseUrl: "https://example.com" });
  assert.ok(files["css/fx.css"]);
  assert.ok(files["index.html"].includes('"skew":false'));
});

test("buildSite: kit files, links and scripts ship even when motion is none", async () => {
  const spec = fixtureSpec();
  spec.design.motion = "none";
  const { files } = await buildSite(spec, spec.images, { baseUrl: "https://example.com" });
  // No motionless build (2026-12-01): the kit ships unconditionally;
  // only the motion CSS stays inert — no .motion-ready reveal rules,
  // pinned by "built site: motion none keeps the tilt styles out".
  assert.ok(files["css/fx.css"], "css/fx.css exists");
  assert.ok(files["js/fx.js"], "js/fx.js exists");
  assert.ok(files["js/vendor/gsap.min.js"], "vendored gsap exists");
  assert.ok(files["js/vendor/lenis.min.js"], "vendored lenis exists");
  const html = files["index.html"];
  assert.ok(html.includes('<link rel="stylesheet" href="css/fx.css">'));
  assert.ok(html.includes('<script defer src="js/fx.js"></script>'));
  assert.ok(html.includes("FORGE_EFFECTS"));
  assert.ok(html.includes('<script defer src="js/app.js"></script>'));
});

test("buildSite: a carousel section renders its markup and the kit wires it up", async () => {
  const spec = fixtureSpec();
  spec.design.motion = "subtle";
  spec.pages[0].sections.push({
    type: "testimonials",
    variant: "carousel",
    content: {
      heading: "What people say",
      quotes: [
        { text: "Great work.", name: "Sam" },
        { text: "Fast.", name: "Jo" },
      ],
    },
  });
  const { files } = await buildSite(spec, spec.images, { baseUrl: "https://example.com" });
  assert.ok(files["index.html"].includes("fx-carousel"));
  assert.ok(files["index.html"].includes("Great work."));
  assert.ok(files["css/site.css"].includes(".fx-carousel { overflow:hidden; }"));
  assert.ok(files["css/fx.css"].includes(".fx-carousel-dot"));
});

test("buildSite: real image bytes land in the ZIP instead of the placeholder string", async () => {
  const spec = fixtureSpec();
  spec.design.motion = "subtle";
  const png = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
    "base64",
  );
  // The fixture hero references imageId "hero-1".
  const { files } = await buildSite(spec, spec.images, {
    baseUrl: "https://example.com",
    imageContents: { "hero-1": png },
  });
  assert.ok(Buffer.isBuffer(files["assets/images/hero-1.jpg"]));
  assert.deepEqual(files["assets/images/hero-1.jpg"], png);

  // An image id referenced by a section but never resolved still gets a
  // placeholder entry rather than a broken <img> src.
  const { files: files2 } = await buildSite(spec, [], { baseUrl: "https://example.com" });
  assert.equal(files2["assets/images/hero-1.jpg"], "// placeholder image");
});

test("build-spec-from-analysis: carousel variant only when the analysis asks for it", () => {
  const base = JSON.parse(fs.readFileSync(path.join(FIXTURE_DIR, "plumber.json"), "utf8"));
  const withCarousel = { ...base, needs: { ...(base.needs || {}), testimonials: true }, testimonialsVariant: "carousel" };
  const spec = buildSpecFromAnalysis(withCarousel);
  const t = spec.pages[0].sections.find((s) => s.type === "testimonials");
  assert.equal(t.variant, "carousel");

  const without = { ...base, needs: { ...(base.needs || {}), testimonials: true } };
  const spec2 = buildSpecFromAnalysis(without);
  const t2 = spec2.pages[0].sections.find((s) => s.type === "testimonials");
  assert.equal(t2.variant, "cards");
});

test("setFxKitAssets: injected kit text overrides the disk read, empty never overrides", () => {
  const original = buildFxJs({ design: { motion: "expressive" } });
  assert.ok(original.length > 1000, "disk kit is present to start from");
  setFxKitAssets({ js: "/* injected kit */" });
  assert.equal(buildFxJs({ design: { motion: "expressive" } }), "/* injected kit */");
  setFxKitAssets({ js: "" });
  assert.equal(buildFxJs({ design: { motion: "expressive" } }), "/* injected kit */");
  setFxKitAssets({ js: original });
  assert.equal(buildFxJs({ design: { motion: "expressive" } }), original);
});

test("moduleDir: a missing import.meta.url is an empty dir, never a throw (live deploy 500, 2026-11-29)", () => {
  // The Foundable/Nitro bundle inlines this module without an
  // import.meta.url, so the module must load with no directory at all
  // instead of throwing inside fileURLToPath at import time.
  assert.equal(moduleDir(undefined), "");
  assert.equal(moduleDir(""), "");
  assert.equal(moduleDir(null), "");
  assert.equal(moduleDir(42), "");
  assert.equal(moduleDir(import.meta.url), path.dirname(new URL(import.meta.url).pathname));
});

test("buildSite: Cudic springs and mono micro-labels in the built CSS", async () => {
  const spec = fixtureSpec();
  spec.design.motion = "subtle";
  const { files } = await buildSite(spec, spec.images, { baseUrl: "https://example.com" });
  const css = files["css/site.css"];
  // Spring tokens (approximations of the 320/32 touch and 170/18 follow springs).
  assert.ok(css.includes("--spring-touch: cubic-bezier(0.22, 1.36, 0.36, 1)"));
  assert.ok(css.includes("--spring-follow: cubic-bezier(0.34, 1.3, 0.4, 1)"));
  // The existing fade, retuned: reveals from 28 px at 650 ms on the touch
  // spring, with no depth for ordinary content (2026-12-01: 12 px at
  // 400 ms read as nothing on a phone, so the arrival is unmistakable).
  assert.ok(css.includes("translateY(28px)"));
  assert.ok(css.includes("650ms var(--spring-touch)"));
  assert.ok(!css.includes("rotateX(5deg)"), "reveal no longer tilts in 3D");
  // Mono micro-label utilities.
  assert.ok(css.includes(".micro-label"));
  assert.ok(css.includes("letter-spacing: 0.12em"));
  assert.ok(css.includes(".micro-figure"));
  // The kit's carousel runs the true 320/32 spring integrator.
  assert.ok(files["js/fx.js"].includes("-320 * (pos - target) - 32 * vel"));
});

test("sections: figures are mono — stats, menu prices, pricing", () => {
  // Stat figures in mono with tabular numbers; labels are mono micro-labels.
  for (const name of ["row", "band"]) {
    assert.ok(statsVariants[name].css.includes(".stat-value { font-family:var(--font-mono,"));
    assert.ok(statsVariants[name].css.includes("font-variant-numeric:tabular-nums"));
    assert.ok(statsVariants[name].css.includes(".stat-label { font-family:var(--font-mono,"));
    assert.ok(statsVariants[name].css.includes("letter-spacing:0.12em"));
  }
  assert.ok(menuVariants["two-column-list"].css.includes(".item-price { font-family:var(--font-mono,"));
  assert.ok(menuVariants.showcase.css.includes(".showcase-price { font-family:var(--font-mono,"));
  assert.ok(pricingVariants["three-tier"].css.includes("font-variant-numeric:tabular-nums"));
});

import { test } from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import { buildSite } from "../src/site/build.js";
import { buildSpecFromAnalysis } from "../src/site/build-spec-from-analysis.js";
import { DESIGN_PRESETS } from "../src/site/design/presets.js";

const FIXTURE_DIR = path.join(process.cwd(), "test", "fixtures");
const FIXTURE_FILES = [
  "sushi-restaurant.json",
  "plumber.json",
  "family-law-firm.json",
  "dental-clinic.json",
  "boutique-clothing-shop.json",
  "b2b-saas.json",
  "wedding-photographer.json",
  "nonprofit-food-bank.json",
  "yoga-studio.json",
  "digital-agency.json",
];

for (const file of FIXTURE_FILES) {
  const name = file.replace(".json", "");
  test(`build: ${name} produces all required files`, async () => {
    const raw = fs.readFileSync(path.join(FIXTURE_DIR, file), "utf8");
    const analysis = JSON.parse(raw);
    const spec = buildSpecFromAnalysis(analysis);
    const images = spec.images;

    const { files } = await buildSite(spec, images, { baseUrl: "https://example.com" });

    // Required files exist.
    assert.ok(files["index.html"], "index.html exists");
    assert.ok(files["css/site.css"], "css/site.css exists");
    assert.ok(files["js/app.js"], "js/app.js exists");
    assert.ok(files["assets/CREDITS.md"], "CREDITS.md exists");
    assert.ok(files["robots.txt"], "robots.txt exists");
    assert.ok(files["site.json"], "site.json exists");
    assert.ok(files["README.md"], "README.md exists");

    // Home page has exactly one h1.
    const html = files["index.html"];
    const h1Matches = html.match(/<h1\b[^>]*>[\s\S]*?<\/h1>/gi);
    assert.equal(h1Matches?.length, 1, `home page has exactly one h1, got ${h1Matches?.length}`);

    // Every img src exists in files.
    const imgSrcs = [...html.matchAll(/<img\b[^>]*src="([^"]+)"/gi)].map((m) => m[1]);
    for (const src of imgSrcs) {
      assert.ok(files[src], `img src ${src} exists in files`);
    }

    // Every internal href exists.
    const pageSlugs = spec.pages.map((p) => p.slug);
    const hrefs = [...html.matchAll(/<a\b[^>]*href="([^"]+)"/gi)].map((m) => m[1]);
    for (const href of hrefs) {
      if (href.startsWith("http") || href.startsWith("#") || href.startsWith("mailto:")) continue;
      const pageFile = href.endsWith(".html") ? href : href + ".html";
      assert.ok(
        pageSlugs.includes(pageFile.replace(".html", "")) || files[pageFile],
        `internal href ${href} exists`,
      );
    }

    // Every url(...) in CSS points to an existing file. The extractor
    // is quote-aware: a data: URI can contain a nested url(...) — the
    // SVG noise texture's filter='url(%23n)' is a fragment reference
    // inside the data URI, not a file — so a naive [^'")]+ capture
    // would invent a "%23n" file that was never referenced.
    const css = files["css/site.css"];
    const cssUrls = [...css.matchAll(/url\(\s*(?:"([^"]*)"|'([^']*)'|([^'")\s]+))\s*\)/gi)].map(
      (m) => m[1] ?? m[2] ?? m[3],
    );
    for (const cssUrl of cssUrls) {
      if (cssUrl.startsWith("http") || cssUrl.startsWith("data:")) continue;
      assert.ok(files[cssUrl], `CSS url ${cssUrl} exists in files`);
    }

    // No banned phrases in any output.
    for (const [filePath, content] of Object.entries(files)) {
      assert.ok(!/lorem ipsum/i.test(content), `${filePath} contains no lorem ipsum`);
      assert.ok(!/click here/i.test(content), `${filePath} contains no click here`);
    }

    // README mentions unknowns.
    const readme = files["README.md"];
    if (spec.unknowns && spec.unknowns.length) {
      for (const u of spec.unknowns) {
        assert.ok(readme.includes(u), `README mentions unknown: ${u}`);
      }
    }
  });
}

test("build: every site ships the overflow guard and a working mobile nav toggle", async () => {
  const raw = fs.readFileSync(path.join(FIXTURE_DIR, "plumber.json"), "utf8");
  const spec = buildSpecFromAnalysis(JSON.parse(raw));
  const { files } = await buildSite(spec, spec.images, { baseUrl: "https://example.com" });
  const css = files["css/site.css"];
  // Horizontal-overflow backstop on the page itself.
  assert.ok(css.includes("overflow-x: clip"), "base CSS guards against horizontal overflow");
  // Hamburger base styles, shown only at phone width.
  assert.ok(css.includes(".nav-toggle"), "base CSS styles the nav toggle");
  assert.ok(css.includes("@media (max-width: 768px) { .nav-toggle { display:inline-flex; } }"), "toggle appears at 768px and below");
  // The toggle is in the markup on the home page.
  assert.ok(files["index.html"].includes('class="nav-toggle"'), "home page renders the nav toggle");
  // The app script toggles the .nav-open class (not the hidden
  // attribute, which the CSS display rules would override) and closes
  // the menu when a link is tapped or Escape is pressed.
  const appJs = files["js/app.js"];
  assert.ok(appJs.includes("nav-open"), "app.js toggles the nav-open class");
  assert.ok(appJs.includes("aria-expanded"), "app.js reports the menu state through aria-expanded");
  assert.ok(appJs.includes("Escape"), "app.js closes the menu on Escape");
  assert.ok(appJs.includes(".nav-menu a"), "app.js closes the menu when a menu link is tapped");
});

test("build: analytics emits the gtag snippet + verification meta when set", async () => {
  const raw = fs.readFileSync(path.join(FIXTURE_DIR, "plumber.json"), "utf8");
  const spec = buildSpecFromAnalysis(JSON.parse(raw));
  const { files } = await buildSite(spec, spec.images, {
    analytics: { ga4MeasurementId: "G-ABCDEF1234", googleSiteVerification: "ver-token-123" },
  });
  const html = files["index.html"];
  assert.ok(
    html.includes("https://www.googletagmanager.com/gtag/js?id=G-ABCDEF1234"),
    "gtag.js script tag present",
  );
  assert.ok(html.includes("gtag('config', 'G-ABCDEF1234')"), "gtag config present");
  assert.ok(
    html.includes('<meta name="google-site-verification" content="ver-token-123">'),
    "verification meta present",
  );
});

test("build: analytics from spec.meta.analytics is honoured when no option is passed", async () => {
  const raw = fs.readFileSync(path.join(FIXTURE_DIR, "plumber.json"), "utf8");
  const spec = buildSpecFromAnalysis(JSON.parse(raw));
  spec.meta.analytics = { ga4MeasurementId: "G-ABCDEF1234" };
  const { files } = await buildSite(spec, spec.images, {});
  assert.ok(files["index.html"].includes("gtag('config', 'G-ABCDEF1234')"), "gtag from spec.meta");
  assert.ok(!files["index.html"].includes("google-site-verification"), "no verification meta when unset");
});

test("build: no analytics means no GA code at all", async () => {
  const raw = fs.readFileSync(path.join(FIXTURE_DIR, "plumber.json"), "utf8");
  const spec = buildSpecFromAnalysis(JSON.parse(raw));
  const { files } = await buildSite(spec, spec.images, { baseUrl: "https://example.com" });
  for (const [path, content] of Object.entries(files)) {
    if (typeof content !== "string") continue;
    assert.ok(!content.includes("gtag"), `${path} has no gtag code`);
    assert.ok(!content.includes("google-site-verification"), `${path} has no verification meta`);
    assert.ok(!content.includes("googletagmanager"), `${path} has no tag manager reference`);
  }
});

test("build: a malformed GA4 id ships no tag (fail-closed)", async () => {
  const raw = fs.readFileSync(path.join(FIXTURE_DIR, "plumber.json"), "utf8");
  const spec = buildSpecFromAnalysis(JSON.parse(raw));
  const { files } = await buildSite(spec, spec.images, {
    analytics: { ga4MeasurementId: "UA-12345678-1", googleSiteVerification: "ver-token-123" },
  });
  const html = files["index.html"];
  assert.ok(!html.includes("gtag"), "no gtag code for a malformed id");
  assert.ok(
    html.includes('<meta name="google-site-verification" content="ver-token-123">'),
    "the valid verification meta still ships",
  );
});

test("build-spec: a business with no design input gets its type preset design", () => {
  const spec = buildSpecFromAnalysis({ businessType: "restaurant", businessName: "Testaurant", businessSummary: "Food." });
  const preset = DESIGN_PRESETS["warm-local"];
  assert.deepEqual(spec.design.palette, preset.palette);
  assert.deepEqual(spec.design.fonts, preset.fonts);
  assert.equal(spec.design.radius, preset.radius);
  assert.equal(spec.design.density, preset.density);
});

test("build-spec: a tech business with no design input gets the app-dashboard preset", () => {
  const spec = buildSpecFromAnalysis({ businessType: "tech", businessName: "Toolify", businessSummary: "Software." });
  assert.deepEqual(spec.design.palette, DESIGN_PRESETS["app-dashboard"].palette);
  assert.equal(spec.design.fonts.mono, "jetbrains-mono");
});

test("build-spec: an analysis palette is kept, not replaced by a preset", () => {
  const palette = { bg: "#101010", surface: "#1a1a1a", ink: "#f5f5f5", muted: "#aaaaaa", brand: "#ff5500", accent: "#00ccff" };
  const spec = buildSpecFromAnalysis({ businessType: "restaurant", businessName: "Testaurant", palette });
  assert.deepEqual(spec.design.palette, palette);
});

test("build: moody imageStyle grades every photo in the CSS", async () => {
  const spec = buildSpecFromAnalysis({ businessType: "fitness", businessName: "Iron Works", businessSummary: "A gym." });
  const { files } = await buildSite(spec, spec.images, {});
  assert.ok(files["css/site.css"].includes("saturate(0.82)"), "moody filter present");
});

test("build: natural imageStyle adds no photo filter", async () => {
  const spec = buildSpecFromAnalysis({ businessType: "tech", businessName: "Toolify", businessSummary: "Software." });
  const { files } = await buildSite(spec, spec.images, {});
  assert.ok(!files["css/site.css"].includes("main img { filter:"), "no filter for natural");
});

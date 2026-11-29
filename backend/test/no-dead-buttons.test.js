import { test } from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";

import { buildSite } from "../src/site/build.js";
import { buildSpecFromAnalysis } from "../src/site/build-spec-from-analysis.js";
import { auditBuiltFiles } from "../src/site/cta-targets.js";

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

function loadSpec(file) {
  const analysis = JSON.parse(fs.readFileSync(path.join(FIXTURE_DIR, file), "utf8"));
  return buildSpecFromAnalysis(analysis);
}

for (const file of FIXTURE_FILES) {
  test(`no dead buttons: ${file} builds with no dead links or controls`, async () => {
    const spec = loadSpec(file);
    const { files } = await buildSite(spec, spec.images, { baseUrl: "https://example.com" });
    const html = files["index.html"];

    // The build-time audit already ran inside buildSite; assert the
    // output itself is clean too.
    assert.deepEqual(auditBuiltFiles(files), []);

    // No "#" href anywhere in any built page.
    for (const [name, content] of Object.entries(files)) {
      if (!name.endsWith(".html")) continue;
      assert.ok(!/href="#"/.test(content), `${name} has no href="#"`);
      assert.ok(!/href=""/.test(content), `${name} has no empty href`);
    }

    // The hero always renders a primary CTA that points at a real
    // section on the page, plus a secondary one.
    const hero = html.match(/<section[^>]*class="hero[^"]*"[^>]*>[\s\S]*?<\/section>/)?.[0] || "";
    assert.ok(/class="hero-ctas"/.test(hero), "hero renders a CTA row");
    const ctaHrefs = [...hero.matchAll(/<a[^>]*href="([^"]+)"[^>]*class="btn[^"]*"/g)].map((m) => m[1]);
    assert.ok(ctaHrefs.length >= 1, `hero has at least one CTA, got ${ctaHrefs.length}`);
    for (const href of ctaHrefs) {
      assert.ok(href.startsWith("#") || href.startsWith("mailto:") || href.startsWith("tel:"), `hero CTA href ${href} is real`);
      if (href.startsWith("#")) {
        assert.ok(new RegExp(`id="${href.slice(1)}"`).test(html), `hero CTA target ${href} exists on the page`);
      }
    }

    // Booking sites link "Book now" at the booking form, and the link
    // focuses the form (data-focus-form).
    if (spec.brief.primaryAction === "book") {
      assert.ok(/Book now/.test(hero), "booking hero offers Book now");
      assert.ok(/data-focus-form/.test(hero), "booking CTA focuses the form");
      assert.ok(/id="booking"/.test(html), "booking section has the #booking anchor");
    }

    // Forms never claim a delivery: success copy says saved-on-device.
    assert.ok(!/has been sent|has been received|Booking received/i.test(html), "no fake sent/received copy");
    assert.ok(/Saved on this device/.test(html), "honest saved-on-device copy is present");
  });
}

test("no dead buttons: a CTA with buttonHref '#' falls back to the primary target", async () => {
  const spec = loadSpec("plumber.json");
  spec.pages[0].sections.push({
    type: "cta",
    variant: "band",
    content: { heading: "Call today", body: "", buttonLabel: "Get help", buttonHref: "#" },
  });
  const { files } = await buildSite(spec, spec.images, {});
  const html = files["index.html"];
  assert.ok(!/href="#"/.test(html), "the '#' href never reaches the output");
  assert.ok(/Get help/.test(html), "the CTA button still renders, pointed at the primary target");
  assert.deepEqual(auditBuiltFiles(files), []);
});

test("no dead buttons: a nav link without a destination is dropped, not rendered dead", async () => {
  const spec = loadSpec("plumber.json");
  const nav = spec.pages[0].sections.find((s) => s.type === "nav");
  nav.content = {
    links: [
      { label: "Home", href: "/" },
      { label: "Nowhere", href: "#" },
      { label: "Missing", href: "" },
    ],
  };
  const { files } = await buildSite(spec, spec.images, {});
  const html = files["index.html"];
  assert.ok(!/Nowhere/.test(html), "dead nav link is dropped");
  assert.ok(!/Missing/.test(html), "empty nav link is dropped");
  assert.ok(/Home/.test(html), "the real nav link stays");
  assert.deepEqual(auditBuiltFiles(files), []);
});

test("no dead buttons: a footer link without a destination is dropped", async () => {
  const spec = loadSpec("plumber.json");
  const footer = spec.pages[0].sections.find((s) => s.type === "footer");
  footer.content = { links: [{ label: "Dead", href: "#" }, { label: "Home", href: "/" }] };
  const { files } = await buildSite(spec, spec.images, {});
  const html = files["index.html"];
  assert.ok(!/Dead/.test(html), "dead footer link is dropped");
  assert.deepEqual(auditBuiltFiles(files), []);
});

test("no dead buttons: buildSite fails the build on a dead link from an unknown renderer", async () => {
  // The audit is the last line of defence: if any renderer ever emits
  // a dead link again, the build must fail instead of shipping it.
  // Simulate it by building, then auditing the output with a dead
  // link injected — the same check buildSite runs.
  const spec = loadSpec("plumber.json");
  const { files } = await buildSite(spec, spec.images, {});
  const broken = { ...files, "index.html": files["index.html"].replace("</main>", '<a href="#">oops</a></main>') };
  const issues = auditBuiltFiles(broken);
  assert.ok(issues.length > 0, "audit flags the injected dead link");
  assert.ok(issues.some((i) => i.includes('dead href "#"')), issues.join("; "));
});

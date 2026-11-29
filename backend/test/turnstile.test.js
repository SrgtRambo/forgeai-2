// Turnstile spam protection in generated sites (design doc §2B):
// the widget + script + hidden token field render only when a public
// site key is configured; without it the forms are byte-identical to
// before (honeypot + hourly cap remain the protection).
import { test } from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import { buildSite } from "../src/site/build.js";
import { buildSpecFromAnalysis } from "../src/site/build-spec-from-analysis.js";

const FIXTURE_DIR = path.join(process.cwd(), "test", "fixtures");
const SITE_KEY = "0x4AAAAAAAtest-site-key";

async function buildWithTurnstile(options) {
  const analysis = JSON.parse(fs.readFileSync(path.join(FIXTURE_DIR, "dental-clinic.json"), "utf8"));
  const spec = buildSpecFromAnalysis(analysis);
  // A site key is required for the forms to deliver at all; the widget
  // only renders on delivering forms.
  const { files } = await buildSite(spec, spec.images, { siteKey: "proj-1", ...options });
  return files["index.html"];
}

test("turnstile: no widget, script, or token field without a site key", async () => {
  const html = await buildWithTurnstile({});
  assert.ok(!html.includes("cf-turnstile"), "no widget without a site key");
  assert.ok(!html.includes("challenges.cloudflare.com/turnstile"), "no Turnstile script without a site key");
  assert.ok(!html.includes('name="turnstileToken"'), "no token field without a site key");
  // The honeypot is still there — the fallback protection is untouched.
  assert.ok(html.includes('name="website"'), "honeypot still rendered");
});

test("turnstile: widget + script + hidden token field with a site key", async () => {
  const html = await buildWithTurnstile({ turnstileSiteKey: SITE_KEY });
  assert.ok(html.includes("cf-turnstile"), "widget rendered");
  assert.ok(html.includes(`data-sitekey="${SITE_KEY}"`), "widget carries the public site key");
  assert.ok(html.includes("https://challenges.cloudflare.com/turnstile/v0/api.js"), "Turnstile script rendered");
  assert.ok(html.includes('name="turnstileToken"'), "hidden token field rendered");
  // Both form types carry the widget.
  const widgets = html.match(/class="cf-turnstile"/g) ?? [];
  assert.ok(widgets.length >= 2, `contact + booking forms each carry a widget, got ${widgets.length}`);
  // The secret never appears in built output.
  assert.ok(!html.includes("TURNSTILE_SECRET"), "no secret in built output");
});

test("turnstile: FORGE_SITE config carries the site key and app.js reads the token", async () => {
  const analysis = JSON.parse(fs.readFileSync(path.join(FIXTURE_DIR, "dental-clinic.json"), "utf8"));
  const spec = buildSpecFromAnalysis(analysis);
  const { files } = await buildSite(spec, spec.images, { siteKey: "proj-1", turnstileSiteKey: SITE_KEY });
  assert.ok(files["index.html"].includes(`"turnstileSiteKey":"${SITE_KEY}"`), "config carries the public key");
  assert.ok(files["js/app.js"].includes("turnstile.getResponse"), "app.js reads the widget response");
  assert.ok(files["js/app.js"].includes("turnstile.reset"), "app.js resets the widget after a send");
  assert.ok(files["js/app.js"].includes("turnstileToken"), "app.js sends the token with the payload");
});

test("turnstile: no widget when a site key exists but no Turnstile key is configured", async () => {
  const html = await buildWithTurnstile({ turnstileSiteKey: "" });
  assert.ok(!html.includes("cf-turnstile"), "no widget with an empty Turnstile key");
  assert.ok(!html.includes("challenges.cloudflare.com/turnstile"), "no script with an empty Turnstile key");
});

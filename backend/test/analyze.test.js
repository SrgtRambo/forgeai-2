import { test } from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import { validateSpec } from "../src/site/spec.js";
import { buildSpecFromAnalysis } from "../src/site/build-spec-from-analysis.js";
import { createAnalyzer } from "../src/site/analyze.js";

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
  test(`fixture ${name} builds a valid spec`, () => {
    const raw = fs.readFileSync(path.join(FIXTURE_DIR, file), "utf8");
    const analysis = JSON.parse(raw);
    const spec = buildSpecFromAnalysis(analysis);
    const validation = validateSpec(spec);
    assert.equal(
      validation.ok,
      true,
      `${name}: spec validates. Errors: ${JSON.stringify(validation.errors)}`,
    );
  });
}

test("pipeline falls back to a deterministic spec when Step B never validates", async () => {
  const analysis = {
    businessType: "service",
    businessName: "Northside Bike Works",
    businessSummary: "Same-day bike repairs and tune-ups.",
    industry: "Bicycle repair",
    audience: "Commuters",
    primaryAction: "book",
    tone: ["professional", "clear"],
    needs: { team: false, pricing: false, gallery: false, booking: true, testimonials: false, stats: false, faq: false, process: false },
    palette: { bg: "#1e3a8a", surface: "#1d4ed8", ink: "#ffffff", muted: "#bfdbfe", brand: "#2563eb", accent: "#60a5fa", rationale: "model blue" },
    unknowns: [],
    imageSlots: [],
  };
  let calls = 0;
  const chat = async () => {
    calls++;
    // First call is Step A; every later call (Step B attempts) returns junk.
    return { content: calls === 1 ? JSON.stringify(analysis) : "not json at all" };
  };
  const analyzer = createAnalyzer({ chat, modelAnalysis: "mock" });
  const { spec, usedFallback } = await analyzer.run({ description: "A bike repair shop." });
  assert.equal(usedFallback, true);
  const validation = validateSpec(spec);
  assert.equal(validation.ok, true, `fallback spec validates. Errors: ${JSON.stringify(validation.errors)}`);
  assert.equal(spec.design.palette.brand, "#c4502b", "fallback design is the warm-local preset, not the model blue");
});

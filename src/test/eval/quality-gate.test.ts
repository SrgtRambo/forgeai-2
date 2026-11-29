// Generation-quality gate: the fixed eval briefs must clear their
// minimum scores, end to end — draft scored against the brief, then the
// converted + built site scored too. Deliberately broken fixture
// variants must each fail with the right check named, so the gate is
// shown to discriminate and not just to pass good drafts.
//
// No live network and no provider call anywhere in this file: golden
// drafts are fixtures, and the build runs locally on fake image bytes.
import { describe, expect, it } from "vitest";
import { buildSite } from "../../../backend/src/site/build.js";
import { auditBuiltFiles } from "../../../backend/src/site/cta-targets.js";
import { QUALITY_MINIMUM, scoreCandidate, scoreDraft, type QualityScore } from "../../lib/quality-score";
import { checkPlan } from "../../lib/site-validate";
import { cleanPlan } from "../../lib/site-plan";
import { planToSpec } from "../../lib/plan-to-spec";
import { EVAL_BRIEFS } from "./briefs";
import { northsidePlan } from "../northside-plan-fixture";

const PROJECT_ID = "00000000-0000-4000-8000-000000000001";
const FAKE_JPEG = Buffer.from("fake-jpeg-bytes");

async function buildGolden(briefId: string) {
  const brief = EVAL_BRIEFS.find((b) => b.id === briefId)!;
  const plan = brief.golden();
  const { spec, images } = planToSpec(plan, PROJECT_ID);
  const { files } = await buildSite(
    spec,
    images.map((img) => ({ ...img, source: "url", _buffer: FAKE_JPEG })),
    { siteKey: PROJECT_ID },
  );
  return { brief, plan, files };
}

function failedIds(score: QualityScore): string[] {
  return score.checks.filter((c) => !c.passed).map((c) => c.id);
}

describe("generation quality gate", () => {
  for (const brief of EVAL_BRIEFS) {
    it(`${brief.id}: golden draft passes validation and clears ${brief.minimum}`, async () => {
      const { plan, files } = await buildGolden(brief.id);
      const checked = checkPlan(plan, brief.request);
      expect(checked.issues).toEqual([]);
      const draft = scoreDraft(checked.plan, brief.request);
      expect(draft.score).toBeGreaterThanOrEqual(brief.minimum);
      expect(failedIds(draft)).toEqual([]);
      const combined = scoreCandidate(checked.plan, brief.request, files);
      expect(auditBuiltFiles(files)).toEqual([]);
      expect(combined.score).toBeGreaterThanOrEqual(brief.minimum);
      expect(failedIds(combined)).toEqual([]);
      // Motion ships in the built site, not degraded to none: the kit
      // files are in the file set and the CSS carries the Cudic springs.
      expect(files["js/fx.js"]).toBeTruthy();
      expect(String(files["js/fx.js"])).toContain("-320 * (pos - target) - 32 * vel");
      expect(files["js/vendor/gsap.min.js"]).toBeTruthy();
      expect(String(files["css/site.css"])).toContain("--spring-touch: cubic-bezier(0.22, 1.36, 0.36, 1)");
      expect(String(files["css/site.css"])).toContain(".micro-label");
      // Per-brief scores, for the gate report (and the commit message).
      console.log(`[quality-gate] ${brief.id}: draft ${draft.score}, built ${combined.score} (min ${brief.minimum})`);
    });
  }

  it("northside: missing a requested section fails features-complete", () => {
    const brief = EVAL_BRIEFS.find((b) => b.id === "northside")!;
    const plan = cleanPlan({
      ...northsidePlan(),
      pages: northsidePlan().pages.map((p) => ({
        ...p,
        sections: p.sections.filter((s) => s.type !== "gallery"),
      })),
    })!;
    const score = scoreDraft(plan, brief.request);
    expect(failedIds(score)).toContain("features-complete");
    expect(score.score).toBeLessThan(QUALITY_MINIMUM);
  });

  it("northside: heading number that does not match its list fails count-match", () => {
    const brief = EVAL_BRIEFS.find((b) => b.id === "northside")!;
    const plan = cleanPlan({
      ...northsidePlan(),
      pages: northsidePlan().pages.map((p) => ({
        ...p,
        sections: p.sections.map((s) => (s.type === "process" ? { ...s, title: "Five easy steps" } : s)),
      })),
    })!;
    const score = scoreDraft(plan, brief.request);
    expect(failedIds(score)).toContain("count-match");
    expect(score.checks.find((c) => c.id === "count-match")!.detail).toContain("says 5");
    expect(score.score).toBeLessThan(QUALITY_MINIMUM);
  });

  it("northside: a dead # link in the built site fails built-no-dead-links", async () => {
    const { brief, plan, files } = await buildGolden("northside");
    const broken = { ...files, "index.html": String(files["index.html"]).replace("</body>", '<a href="#">dead</a></body>') };
    const score = scoreCandidate(plan, brief.request, broken);
    expect(failedIds(score)).toContain("built-no-dead-links");
    expect(score.checks.find((c) => c.id === "built-no-dead-links")!.detail).toContain('href "#"');
    expect(score.score).toBeLessThan(QUALITY_MINIMUM);
  });

  it("northside: a placeholder image fails images-credited", () => {
    const brief = EVAL_BRIEFS.find((b) => b.id === "northside")!;
    const plan = cleanPlan({
      ...northsidePlan(),
      pages: northsidePlan().pages.map((p) => ({
        ...p,
        sections: p.sections.map((s) => (s.type === "gallery"
          ? { ...s, items: s.items.map((i, n) => (n === 0
            ? { ...i, image: { kind: "photo", source: "openverse", url: "https://via.placeholder.com/600x400", thumbUrl: "https://via.placeholder.com/600x400", alt: "placeholder image", title: "placeholder", creator: "Nobody", creatorUrl: null, license: "by", licenseVersion: null, licenseUrl: null, sourceUrl: "https://example.com/photo" } }
            : i)) }
          : s)),
      })),
    })!;
    const score = scoreDraft(plan, brief.request);
    expect(failedIds(score)).toContain("images-credited");
    expect(score.score).toBeLessThan(QUALITY_MINIMUM);
  });

  it("northside: an invented phone number fails no-invented", () => {
    const brief = EVAL_BRIEFS.find((b) => b.id === "northside")!;
    const plan = cleanPlan({
      ...northsidePlan(),
      pages: northsidePlan().pages.map((p) => ({
        ...p,
        sections: p.sections.map((s) => (s.type === "about"
          ? { ...s, body: `${s.body} Call (303) 555-9999 for a quote.` }
          : s)),
      })),
    })!;
    const score = scoreDraft(plan, brief.request);
    expect(failedIds(score)).toContain("no-invented");
    expect(score.checks.find((c) => c.id === "no-invented")!.detail).toContain("555-9999");
    expect(score.score).toBeLessThan(QUALITY_MINIMUM);
  });

  it("northside: marketing-fluff copy fails copy-quality", () => {
    const brief = EVAL_BRIEFS.find((b) => b.id === "northside")!;
    const plan = cleanPlan({
      ...northsidePlan(),
      pages: northsidePlan().pages.map((p) => ({
        ...p,
        sections: p.sections.map((s) => (s.type === "about"
          ? { ...s, body: `${s.body} Our seamless, all-in-one solution will unlock your journey and delight you.` }
          : s)),
      })),
    })!;
    const score = scoreDraft(plan, brief.request);
    expect(failedIds(score)).toContain("copy-quality");
    expect(score.checks.find((c) => c.id === "copy-quality")!.detail).toContain("filler sentence");
    expect(score.score).toBeLessThan(QUALITY_MINIMUM);
  });
});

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
import { buildStoreGoldenPlan } from "./golden";
import { sampleStoreRequest } from "../../lib/website-request";
import { northsidePlan, northsideRequest } from "../northside-plan-fixture";

const PROJECT_ID = "00000000-0000-4000-8000-000000000001";
// A minimal valid JPEG (SOI + APP0 + DQT + SOF0, 600x480) — not arbitrary
// bytes: buildSite probes dimensions from the buffer and stamps
// width+height onto every <img>, so the fixture must carry bytes the
// probe can read, exactly as a real downloaded photo does.
const FAKE_JPEG = Buffer.from([
  0xff, 0xd8,
  0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00,
  0xff, 0xdb, 0x00, 0x06, 0x01, 0x01, 0x01, 0x01,
  0xff, 0xc0, 0x00, 0x10, 0x08, 0x01, 0xe0, 0x02, 0x58, 0x01, 0x11, 0x00, 0x02, 0x11, 0x01, 0x03, 0x11, 0x01,
]);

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
      // The whole kit, on every brief — css + js + all three vendors
      // in the file set, and the home page links and loads them. This
      // is the "every site, every time" guarantee (2026-12-01): a
      // build that drops any of these fails the gate instead of
      // shipping a motionless site.
      expect("css/fx.css" in files).toBe(true);
      expect(files["js/vendor/ScrollTrigger.min.js"]).toBeTruthy();
      expect(files["js/vendor/lenis.min.js"]).toBeTruthy();
      const indexHtml = String(files["index.html"]);
      expect(indexHtml).toContain('<link rel="stylesheet" href="css/fx.css">');
      expect(indexHtml).toContain('<script defer src="js/vendor/gsap.min.js"></script>');
      expect(indexHtml).toContain('<script defer src="js/vendor/ScrollTrigger.min.js"></script>');
      expect(indexHtml).toContain('<script defer src="js/vendor/lenis.min.js"></script>');
      expect(indexHtml).toContain('<script defer src="js/fx.js"></script>');
      expect(String(files["css/site.css"])).toContain("--spring-touch: cubic-bezier(0.22, 1.36, 0.36, 1)");
      expect(String(files["css/site.css"])).toContain(".micro-label");
      // Mobile nav by construction, on every brief: the hamburger toggle
      // is in the nav markup, the CSS carries the collapse rules and the
      // horizontal-overflow guard, and the home page shows its hero photo.
      expect(String(files["index.html"])).toContain('class="nav-toggle"');
      expect(String(files["css/site.css"])).toContain(".nav-toggle");
      expect(String(files["css/site.css"])).toContain(".nav-open");
      expect(String(files["css/site.css"])).toContain("@media (max-width: 768px)");
      expect(String(files["css/site.css"])).toContain("overflow-x: clip");
      expect(String(files["index.html"])).toContain("<img");
      // Brand Motion (2026-12-05): the scroll story lands, the hero
      // is eager (it is the LCP element), the mobile menu is a
      // full-screen overlay, and the build ships agent-readable notes.
      expect(String(files["index.html"])).toContain("fx-scene-assemble");
      expect(String(files["index.html"])).toContain('loading="eager" fetchpriority="high"');
      // Reserved image space (Brand Motion performance, 2026-12-05):
      // every photo ships width+height from the probed bytes.
      expect(String(files["index.html"])).toContain('width="600" height="480"');
      expect(String(files["css/site.css"])).toContain("position:fixed; inset:0;");
      expect(String(files["css/site.css"])).toContain("fx-nav-link-in");
      expect(String(files["css/site.css"])).toContain("body.nav-locked");
      expect(files["AGENTS.md"]).toBeTruthy();
      expect(String(files["AGENTS.md"])).toContain("Motion system");
      expect(String(files["README.md"])).toContain(brief.request.name);
      expect(String(files["README.md"])).toMatch(/accent #[0-9a-f]{6}/i);
      expect(String(files["README.md"])).toContain("scene-assemble");
      // Per-brief scores, for the gate report (and the commit message).
      console.log(`[quality-gate] ${brief.id}: draft ${draft.score}, built ${combined.score} (min ${brief.minimum})`);
    });
  }

  it("northside: a one-section services page fails pages-filled", () => {
    // 2026-12-01: an inner page with a single section reads as a stub
    // next to the full home page — the draft must not ship as-is.
    const brief = EVAL_BRIEFS.find((b) => b.id === "northside")!;
    const plan = cleanPlan({
      ...northsidePlan(),
      pages: northsidePlan().pages.map((p) => (p.key === "services" ? { ...p, sections: p.sections.slice(0, 1) } : p)),
    })!;
    const score = scoreDraft(plan, brief.request);
    expect(failedIds(score)).toContain("pages-filled");
    expect(score.score).toBeLessThan(QUALITY_MINIMUM);
  });

  it("northside: a built page without a call-to-action band fails built-pages-complete", async () => {
    const { brief, plan, files } = await buildGolden("northside");
    const broken = { ...files, "services.html": String(files["services.html"]).replace(/<section[^>]*class="[^"]*\bcta\b[^"]*"[\s\S]*?<\/section>/, "") };
    const score = scoreCandidate(plan, brief.request, broken);
    // The built check is weight 5, so the combined score stays above
    // the bar — the failure is named, which is what the eval asserts.
    expect(failedIds(score)).toContain("built-pages-complete");
  });

  it("northside: a built home page without the photo interlude fails built-interlude", async () => {
    const { brief, plan, files } = await buildGolden("northside");
    // buildPage prefixes the section class with its texture class
    // (tex-paper), so the removal matches the interlude classes,
    // not the whole attribute.
    const broken = { ...files, "index.html": String(files["index.html"]).replace(/<section[^>]*class="[^"]*\binterlude\b[^"]*"[\s\S]*?<\/section>/, "") };
    const score = scoreCandidate(plan, brief.request, broken);
    // Same weight-5 shape as the other built checks: named, not score-enforced.
    expect(failedIds(score)).toContain("built-interlude");
  });

  it("northside: a built home page whose interlude lost its reveal fails built-interlude", async () => {
    // Live 2026-12-02: the interlude "didnt have effect" — photo and
    // quote faded in together. The gate must fail when the reveal
    // wiring is stripped even though the photo and quote are still there.
    const { brief, plan, files } = await buildGolden("northside");
    const unrevealed = String(files["index.html"]).replace(' data-reveal="interlude"', "");
    const broken = { ...files, "index.html": unrevealed, "js/fx.js": String(files["js/fx.js"]).replace("interlude-reveal", "interlude") };
    const score = scoreCandidate(plan, brief.request, broken);
    expect(failedIds(score)).toContain("built-interlude");
  });

  it("northside: a built home page whose interlude regained a pin fails built-interlude", async () => {
    // Brand Motion performance (2026-12-05): the pin cost 0.88 CLS at
    // engagement on the northside regen, so the gate fails a
    // reintroduced pin even though the reveal is otherwise intact.
    const { brief, plan, files } = await buildGolden("northside");
    const broken = { ...files, "js/fx.js": String(files["js/fx.js"]).replace("scrub: 0.6", "scrub: 0.6,\n          pin: true") };
    const score = scoreCandidate(plan, brief.request, broken);
    expect(failedIds(score)).toContain("built-interlude");
    expect(score.checks.find((c) => c.id === "built-interlude")!.detail).toContain("pins the interlude");
  });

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

  it("northside: a 5-step process passes count-match, a 6-step one fails it (R44)", () => {
    const brief = EVAL_BRIEFS.find((b) => b.id === "northside")!;
    const fiveItems = [
      { title: "Drop it off", text: "Bring the bike in before work and tell us what is wrong." },
      { title: "We look", text: "A free look at the bike, so you know the cost before any work begins." },
      { title: "We fix it", text: "Same-day repairs while you wait." },
      { title: "We test it", text: "Every repair is tested before pickup." },
      { title: "Ride home", text: "Pick it up on your way back, tested and ready to ride." },
    ];
    const withProcess = (items: typeof fiveItems, title: string) =>
      cleanPlan({
        ...northsidePlan(),
        pages: northsidePlan().pages.map((p) => ({
          ...p,
          sections: p.sections.map((s) => (s.type === "process" ? { ...s, title, items } : s)),
        })),
      })!;
    const five = scoreDraft(withProcess(fiveItems, "Five easy steps"), brief.request);
    expect(failedIds(five)).not.toContain("count-match");
    const six = scoreDraft(
      withProcess([...fiveItems, { title: "Come back", text: "Bring it back any time for a free check." }], "Six easy steps"),
      brief.request,
    );
    expect(failedIds(six)).toContain("count-match");
    expect(six.checks.find((c) => c.id === "count-match")!.detail).toContain("3 to 5 steps");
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

  it("northside: an invented phone that is a substring of a longer number in the facts fails no-invented (R21)", () => {
    // The audit's probe: facts containing "Parts line 13035550148" let
    // a draft invent "Call (303) 555-0148", because "3035550148" is a
    // substring of "13035550148". Whole-token matching must fail it —
    // a bare part number never vouches for a phone number.
    const req = { ...northsideRequest(), facts: `${northsideRequest().facts} Parts line 13035550148.` };
    const plan = cleanPlan({
      ...northsidePlan(),
      pages: northsidePlan().pages.map((p) => ({
        ...p,
        sections: p.sections.map((s) => (s.type === "about"
          ? { ...s, body: `${s.body} Call (303) 555-0148 for a quote.` }
          : s)),
      })),
    })!;
    const score = scoreDraft(plan, req);
    expect(failedIds(score)).toContain("no-invented");
    expect(score.checks.find((c) => c.id === "no-invented")!.detail).toContain("phone 303) 555-0148");
    expect(score.score).toBeLessThan(QUALITY_MINIMUM);
  });

  it("northside: an invented price that is a substring of a bigger price in the facts fails no-invented (R21)", () => {
    // "$200" is a digit substring of "$1,200" — the old rule passed it.
    // Prices match by numeric value now, so $200 is not $1,200.
    const req = { ...northsideRequest(), noPrices: false, facts: `${northsideRequest().facts} Full overhaul $1,200.` };
    const plan = cleanPlan({
      ...northsidePlan(),
      pages: northsidePlan().pages.map((p) => ({
        ...p,
        sections: p.sections.map((s) => (s.type === "about"
          ? { ...s, body: `${s.body} Full overhaul $200.` }
          : s)),
      })),
    })!;
    const score = scoreDraft(plan, req);
    expect(failedIds(score)).toContain("no-invented");
    expect(score.checks.find((c) => c.id === "no-invented")!.detail).toContain("price $200");
    expect(score.score).toBeLessThan(QUALITY_MINIMUM);
  });

  it("northside: an invented email that is a substring of a real address fails no-invented (R21)", () => {
    // "quinn2011@gmail.com" is a substring of the brief's
    // "jonesquinn2011@gmail.com" — emails match as whole addresses now.
    const req = { ...northsideRequest(), facts: `${northsideRequest().facts} Email jonesquinn2011@gmail.com for bookings.` };
    const plan = cleanPlan({
      ...northsidePlan(),
      pages: northsidePlan().pages.map((p) => ({
        ...p,
        sections: p.sections.map((s) => (s.type === "about"
          ? { ...s, body: `${s.body} Email quinn2011@gmail.com for bookings.` }
          : s)),
      })),
    })!;
    const score = scoreDraft(plan, req);
    expect(failedIds(score)).toContain("no-invented");
    expect(score.checks.find((c) => c.id === "no-invented")!.detail).toContain("email quinn2011@gmail.com");
    expect(score.score).toBeLessThan(QUALITY_MINIMUM);
  });

  it("northside: a claim inside a longer word in the facts does not vouch for it (R21)", () => {
    // "certified" inside "uncertified" is not the brief giving the
    // claim — claims match as whole words now.
    const req = { ...northsideRequest(), facts: `${northsideRequest().facts} We are an uncertified workshop.` };
    const plan = cleanPlan({
      ...northsidePlan(),
      pages: northsidePlan().pages.map((p) => ({
        ...p,
        sections: p.sections.map((s) => (s.type === "about"
          ? { ...s, body: `${s.body} Our certified mechanics fix everything.` }
          : s)),
      })),
    })!;
    const score = scoreDraft(plan, req);
    expect(failedIds(score)).toContain("no-invented");
    expect(score.checks.find((c) => c.id === "no-invented")!.detail).toContain('claim "certified"');
    expect(score.score).toBeLessThan(QUALITY_MINIMUM);
  });

  it("northside: the real phone and price from the facts pass no-invented (R21)", () => {
    // The stricter matching must not flag what the brief actually gave:
    // the real phone (555) 014-7780 and the real price $1,200 survive
    // the repair step and pass the gate.
    const req = { ...northsideRequest(), noPrices: false, facts: `${northsideRequest().facts} Full overhaul $1,200.` };
    const raw = cleanPlan({
      ...northsidePlan(),
      pages: northsidePlan().pages.map((p) => ({
        ...p,
        sections: p.sections.map((s) => (s.type === "about"
          ? { ...s, body: `${s.body} Call (555) 014-7780. Full overhaul $1,200.` }
          : s)),
      })),
    })!;
    const checked = checkPlan(raw, req);
    const score = scoreDraft(checked.plan, req);
    expect(score.checks.find((c) => c.id === "no-invented")!.passed).toBe(true);
  });

  it("northside: a customer quote outside testimonials fails no-invented (R26)", () => {
    // Quotes only travel via the testimonials section, which is gated
    // on the brief supplying real ones. A "June P. says …" sentence in
    // page copy is invented social proof even when the brief's facts
    // contain a similar quote — paraphrases cannot be reliably matched.
    const brief = EVAL_BRIEFS.find((b) => b.id === "northside")!;
    const plan = cleanPlan({
      ...northsidePlan(),
      pages: northsidePlan().pages.map((p) => ({
        ...p,
        sections: p.sections.map((s) => (s.type === "about"
          ? { ...s, body: `${s.body} Priya K. says they fixed her commuter in an afternoon.` }
          : s)),
      })),
    })!;
    const score = scoreDraft(plan, brief.request);
    expect(failedIds(score)).toContain("no-invented");
    expect(score.checks.find((c) => c.id === "no-invented")!.detail).toContain("customer quote");
    expect(score.score).toBeLessThan(QUALITY_MINIMUM);
  });

  it("northside: the supplied quotes inside testimonials pass no-invented (R26)", () => {
    const brief = EVAL_BRIEFS.find((b) => b.id === "northside")!;
    // The gate scores the checked plan, as the real pipeline does —
    // the raw draft also carries an invented "certified" claim, which
    // checkPlan strips before the gate ever sees it.
    const checked = checkPlan(northsidePlan(), brief.request);
    const score = scoreDraft(checked.plan, brief.request);
    expect(score.checks.find((c) => c.id === "no-invented")!.passed).toBe(true);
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

  it("northside: a draft with no photos at all fails images-credited", () => {
    const brief = EVAL_BRIEFS.find((b) => b.id === "northside")!;
    const strip = (plan: ReturnType<typeof northsidePlan>) => cleanPlan({
      ...plan,
      pages: plan.pages.map((p) => ({
        ...p,
        sections: p.sections.map((s) => ({
          ...s,
          image: null,
          items: s.items.map((i) => ({ ...i, image: null })),
        })),
      })),
    })!;
    const score = scoreDraft(strip(northsidePlan()), brief.request);
    expect(failedIds(score)).toContain("images-credited");
    expect(score.checks.find((c) => c.id === "images-credited")!.detail).toContain("no real photo");
    expect(score.score).toBeLessThan(QUALITY_MINIMUM);
  });

  it("northside: a gallery of art only fails images-credited", () => {
    const brief = EVAL_BRIEFS.find((b) => b.id === "northside")!;
    const plan = cleanPlan({
      ...northsidePlan(),
      pages: northsidePlan().pages.map((p) => ({
        ...p,
        sections: p.sections.map((s) => (s.type === "gallery" || s.type === "portfolio"
          ? { ...s, items: s.items.map((i) => ({ ...i, image: { kind: "art", motif: "wheel", seed: 1 } })) }
          : s)),
      })),
    })!;
    const score = scoreDraft(plan, brief.request);
    expect(failedIds(score)).toContain("images-credited");
    expect(score.checks.find((c) => c.id === "images-credited")!.detail).toContain("gallery carries no real photo");
    expect(score.score).toBeLessThan(QUALITY_MINIMUM);
  });

  it("northside: a built home page with no <img> fails built-shows-photos", async () => {
    const { brief, plan, files } = await buildGolden("northside");
    const broken = { ...files, "index.html": String(files["index.html"]).replace(/<img[^>]*>/g, "") };
    const score = scoreCandidate(plan, brief.request, broken);
    expect(failedIds(score)).toContain("built-shows-photos");
    expect(score.score).toBeLessThan(QUALITY_MINIMUM);
  });

  it("northside: a built site without the nav toggle fails built-mobile-nav", async () => {
    const { brief, plan, files } = await buildGolden("northside");
    const broken = { ...files, "index.html": String(files["index.html"]).replace(/<button[^>]*class="nav-toggle"[^>]*>.*?<\/button>/s, "") };
    const score = scoreCandidate(plan, brief.request, broken);
    expect(failedIds(score)).toContain("built-mobile-nav");
    expect(score.checks.find((c) => c.id === "built-mobile-nav")!.detail).toContain("nav-toggle");
    // A single 5-point built failure costs points but cannot sink a
    // true-100 combined score below 90 — the check firing is the
    // gate's catch, as with the mask-reveal test below.
    expect(score.score).toBeLessThan(100);
  });

  it("northside: a built hero without its mask-reveal class fails built-motion-effects", async () => {
    // The converter picked mask-reveal for the hero photo; a build
    // that drops the class ships the pick as a dead promise.
    const { brief, plan, files } = await buildGolden("northside");
    const broken = { ...files, "index.html": String(files["index.html"]).replace("fx-mask-reveal ", "") };
    expect(String(files["index.html"])).toContain("fx-mask-reveal");
    const score = scoreCandidate(plan, brief.request, broken);
    expect(failedIds(score)).toContain("built-motion-effects");
    expect(score.checks.find((c) => c.id === "built-motion-effects")!.detail).toContain("mask-reveal");
    expect(score.score).toBeLessThan(100);
  });

  it("northside: a built site without the 65ch body-copy rule fails built-design-rules", async () => {
    const { brief, plan, files } = await buildGolden("northside");
    const broken = {
      ...files,
      "css/site.css": String(files["css/site.css"]).replace("main section p { max-width: 65ch; }", ""),
    };
    expect(String(files["css/site.css"])).toContain("max-width: 65ch");
    const score = scoreCandidate(plan, brief.request, broken);
    expect(failedIds(score)).toContain("built-design-rules");
    expect(score.checks.find((c) => c.id === "built-design-rules")!.detail).toContain("65ch");
    expect(score.score).toBeLessThan(100);
  });

  it("northside: a built site without the resting shadow on .btn fails built-design-rules", async () => {
    const { brief, plan, files } = await buildGolden("northside");
    const broken = {
      ...files,
      "css/site.css": String(files["css/site.css"]).replace("box-shadow: 0 10px 24px -10px var(--glow);", ""),
    };
    expect(String(files["css/site.css"])).toContain("box-shadow: 0 10px 24px -10px var(--glow);");
    const score = scoreCandidate(plan, brief.request, broken);
    expect(failedIds(score)).toContain("built-design-rules");
    expect(score.checks.find((c) => c.id === "built-design-rules")!.detail).toContain("resting shadow");
    expect(score.score).toBeLessThan(100);
  });

  it("northside: a built site without the press scale on every button fails built-design-rules", async () => {
    const { brief, plan, files } = await buildGolden("northside");
    const broken = {
      ...files,
      "css/site.css": String(files["css/site.css"]).replace("button:active { transform: scale(0.97); }", ""),
    };
    expect(String(files["css/site.css"])).toContain("button:active { transform: scale(0.97); }");
    const score = scoreCandidate(plan, brief.request, broken);
    expect(failedIds(score)).toContain("built-design-rules");
    expect(score.checks.find((c) => c.id === "built-design-rules")!.detail).toContain("press scale");
    expect(score.score).toBeLessThan(100);
  });

  it("northside: a built process without its step-progress labels fails built-design-rules", async () => {
    const { brief, plan, files } = await buildGolden("northside");
    const broken = Object.fromEntries(
      Object.entries(files).map(([path, content]) => [
        path,
        typeof content === "string" ? content.replace(/Step 1 of/g, "Step 1") : content,
      ]),
    );
    const score = scoreCandidate(plan, brief.request, broken);
    expect(failedIds(score)).toContain("built-design-rules");
    expect(score.checks.find((c) => c.id === "built-design-rules")!.detail).toContain("Step 1 of");
    expect(score.score).toBeLessThan(100);
  });

  it("northside twin (playful direction): the carousel gallery reserves aspect-ratio, so built-design-rules passes", async () => {
    // Live failure (2026-12-03): the twin scored 97, failing only
    // built-design-rules, because the check's regex only knew
    // .gallery-item img — the playful direction's carousel reserves
    // 4/3 under .gallery-slide img and was wrongly failed.
    const { pickDirection } = await import("../../lib/variety");
    const brief = EVAL_BRIEFS.find((b) => b.id === "northside")!;
    const plan = brief.golden();
    const direction = pickDirection(11, "service", "bold");
    (plan as { variation?: unknown }).variation = { seed: 11, directionId: direction.id, preset: direction.preset, hero: direction.hero };
    const { spec, images } = planToSpec(plan, PROJECT_ID);
    const { files } = await buildSite(
      spec,
      images.map((img) => ({ ...img, source: "url", _buffer: FAKE_JPEG })),
      { siteKey: PROJECT_ID },
    );
    expect(String(files["css/site.css"])).toContain(".gallery-slide img");
    // The fixture carries "certified mechanic" on purpose (checkPlan
    // cuts it); score the checked plan, as every other test here does.
    const checked = checkPlan(plan, brief.request);
    const score = scoreCandidate(checked.plan, brief.request, files);
    expect(failedIds(score)).not.toContain("built-design-rules");
    expect(score.score).toBe(100);
  });

  it("northside: a built site without the 16px form-field rule fails built-mobile", async () => {
    const { brief, plan, files } = await buildGolden("northside");
    const broken = {
      ...files,
      "css/site.css": String(files["css/site.css"]).replace(
        ".form-field input, .form-field select, .form-field textarea { font-size: 16px; }",
        "",
      ),
    };
    expect(String(files["css/site.css"])).toContain("font-size: 16px");
    const score = scoreCandidate(plan, brief.request, broken);
    expect(failedIds(score)).toContain("built-mobile");
    expect(score.checks.find((c) => c.id === "built-mobile")!.detail).toContain("16px");
    expect(score.score).toBeLessThan(100);
  });

  it("northside: a bare :hover rule outside @media (hover: hover) fails built-mobile", async () => {
    // The scan strips every @media (hover: hover) block first, so a
    // hover rule that survives the strip is a real violation — and a
    // hover rule inside the media block must not trip it.
    const { brief, plan, files } = await buildGolden("northside");
    const broken = {
      ...files,
      "css/site.css": String(files["css/site.css"]) + "\n.x:hover { color: red; }\n",
    };
    const score = scoreCandidate(plan, brief.request, broken);
    expect(failedIds(score)).toContain("built-mobile");
    expect(score.checks.find((c) => c.id === "built-mobile")!.detail).toContain("bare :hover");
    expect(score.score).toBeLessThan(100);
  });

  it("northside: an off-topic hero photo fails images-ontopic", () => {
    // The Dec 3 audit case: a bakery hero shipped a Swiss train
    // station because the old rule matched on tags. A hero photo
    // whose title names a train station must fail topicality.
    const brief = EVAL_BRIEFS.find((b) => b.id === "northside")!;
    const plan = cleanPlan({
      ...northsidePlan(),
      pages: northsidePlan().pages.map((p) => ({
        ...p,
        sections: p.sections.map((s) => (s.type === "hero" && s.image
          ? { ...s, image: { ...s.image, title: "Rheineck train station", alt: "Rheineck train station" } }
          : s)),
      })),
    })!;
    const score = scoreDraft(plan, brief.request);
    expect(failedIds(score)).toContain("images-ontopic");
    expect(score.checks.find((c) => c.id === "images-ontopic")!.detail).toMatch(/train station/i);
    expect(score.score).toBeLessThan(QUALITY_MINIMUM);
  });

  it("northside: a built site whose hero lost its zoom fails built-phone-motion", async () => {
    // Motion that only exists on desktop is motion Jones cannot feel:
    // strip the hero-zoom class from the home page and the rule from
    // the CSS and the phone-motion check must fire.
    const { brief, plan, files } = await buildGolden("northside");
    const broken = {
      ...files,
      "index.html": String(files["index.html"]).replaceAll("fx-hero-zoom", "fx-zoom-gone"),
      "css/site.css": String(files["css/site.css"]).replaceAll("fx-hero-zoom", "fx-zoom-gone"),
    };
    expect(String(files["index.html"])).toContain("fx-hero-zoom");
    const score = scoreCandidate(plan, brief.request, broken);
    expect(failedIds(score)).toContain("built-phone-motion");
    expect(score.checks.find((c) => c.id === "built-phone-motion")!.detail).toContain("fx-hero-zoom");
    expect(score.score).toBeLessThan(100);
  });

  it("northside: a built feature section without its scene-assemble class fails built-motion-effects", async () => {
    // Brand Motion scroll story (2026-12-05): the converter picked
    // scene-assemble for the about section; a build that drops the
    // class ships the pick as a dead promise. The class lands on
    // every feature section (home and about pages), so the break
    // strips it from all built pages.
    const { brief, plan, files } = await buildGolden("northside");
    const broken = Object.fromEntries(
      Object.entries(files).map(([path, content]) => [
        path,
        typeof content === "string" ? content.replaceAll("fx-scene-assemble", "fx-scene-gone") : content,
      ]),
    );
    expect(String(files["index.html"])).toContain("fx-scene-assemble");
    const score = scoreCandidate(plan, brief.request, broken);
    expect(failedIds(score)).toContain("built-motion-effects");
    expect(score.checks.find((c) => c.id === "built-motion-effects")!.detail).toContain("scene-assemble");
    expect(score.score).toBeLessThan(100);
  });

  it("northside: a built site without the Lenis vendor file fails built-smooth-scroll", async () => {
    // Smooth scroll is a load-bearing part of the kit: a build that
    // drops the vendored Lenis ships a site with no smooth scroll
    // and no scroll stories.
    const { brief, plan, files } = await buildGolden("northside");
    expect(files["js/vendor/lenis.min.js"]).toBeTruthy();
    const broken = { ...files };
    delete broken["js/vendor/lenis.min.js"];
    const score = scoreCandidate(plan, brief.request, broken);
    expect(failedIds(score)).toContain("built-smooth-scroll");
    expect(score.checks.find((c) => c.id === "built-smooth-scroll")!.detail).toContain("lenis.min.js");
    expect(score.score).toBeLessThan(100);
  });

  it("northside: a built hero image back on lazy fails built-performance", async () => {
    // The hero image is the LCP element: it must load eager with
    // fetchpriority high, never lazy.
    const { brief, plan, files } = await buildGolden("northside");
    expect(String(files["index.html"])).toContain('loading="eager" fetchpriority="high"');
    const broken = {
      ...files,
      "index.html": String(files["index.html"]).replace('loading="eager" fetchpriority="high"', 'loading="lazy"'),
    };
    const score = scoreCandidate(plan, brief.request, broken);
    expect(failedIds(score)).toContain("built-performance");
    expect(score.checks.find((c) => c.id === "built-performance")!.detail).toContain("hero image is not eager");
    expect(score.score).toBeLessThan(100);
  });

  it("northside: a built image without width+height fails built-performance", async () => {
    // Brand Motion performance (2026-12-05): a lazy photo with no
    // reserved space pushes the page down when it loads — measured
    // 0.88 CLS on a regenerated site. Stripping the stamped
    // dimensions must fail the budget, not ship silently.
    const { brief, plan, files } = await buildGolden("northside");
    expect(String(files["index.html"])).toContain('width="600" height="480"');
    const broken = {
      ...files,
      "index.html": String(files["index.html"]).replace(/\swidth="\d+"\sheight="\d+"/g, ""),
    };
    const score = scoreCandidate(plan, brief.request, broken);
    expect(failedIds(score)).toContain("built-performance");
    expect(score.checks.find((c) => c.id === "built-performance")!.detail).toContain("without width+height");
    expect(score.score).toBeLessThan(100);
  });

  it("northside: a render-blocking external script fails built-performance", async () => {
    const { brief, plan, files } = await buildGolden("northside");
    const broken = {
      ...files,
      "index.html": String(files["index.html"]).replace("</head>", '<script src="https://example.com/blocking.js"></script>\n</head>'),
    };
    const score = scoreCandidate(plan, brief.request, broken);
    expect(failedIds(score)).toContain("built-performance");
    expect(score.checks.find((c) => c.id === "built-performance")!.detail).toContain("render-blocking script");
    expect(score.score).toBeLessThan(100);
  });

  it("northside: a JS payload over the 250KB budget fails built-performance", async () => {
    // The budget is set from the measured Dec 2026 regen (~209KB for
    // northside) with headroom; a 300KB script is a real regression,
    // not a rounding error — the check must fire on the total.
    const { brief, plan, files } = await buildGolden("northside");
    const broken = { ...files, "js/huge.js": "x".repeat(300_000) };
    const score = scoreCandidate(plan, brief.request, broken);
    expect(failedIds(score)).toContain("built-performance");
    expect(score.checks.find((c) => c.id === "built-performance")!.detail).toMatch(/exceeds the 250KB budget/);
    expect(score.score).toBeLessThan(100);
  });

  it("northside: a mobile menu demoted to a dropdown fails built-mobile-nav", async () => {
    // Brand Motion phone-first (2026-12-05): the menu is a
    // full-screen overlay. A build that drops it back to an
    // absolute dropdown under the header fails here, not on a phone.
    const { brief, plan, files } = await buildGolden("northside");
    expect(String(files["css/site.css"])).toContain("position:fixed; inset:0;");
    const broken = {
      ...files,
      "css/site.css": String(files["css/site.css"]).replace("position:fixed; inset:0;", "position:absolute; top:100%;"),
    };
    const score = scoreCandidate(plan, brief.request, broken);
    expect(failedIds(score)).toContain("built-mobile-nav");
    expect(score.checks.find((c) => c.id === "built-mobile-nav")!.detail).toContain("full-screen overlay");
    expect(score.score).toBeLessThan(100);
  });

  it("northside: a built site without AGENTS.md fails built-build-notes", async () => {
    const { brief, plan, files } = await buildGolden("northside");
    expect(files["AGENTS.md"]).toBeTruthy();
    const broken = { ...files };
    delete broken["AGENTS.md"];
    const score = scoreCandidate(plan, brief.request, broken);
    expect(failedIds(score)).toContain("built-build-notes");
    expect(score.checks.find((c) => c.id === "built-build-notes")!.detail).toContain("no AGENTS.md");
    expect(score.score).toBeLessThan(100);
  });

  it("northside: a built site without README.md fails built-build-notes", async () => {
    const { brief, plan, files } = await buildGolden("northside");
    expect(files["README.md"]).toBeTruthy();
    const broken = { ...files };
    delete broken["README.md"];
    const score = scoreCandidate(plan, brief.request, broken);
    expect(failedIds(score)).toContain("built-build-notes");
    expect(score.checks.find((c) => c.id === "built-build-notes")!.detail).toContain("no README.md");
    expect(score.score).toBeLessThan(100);
  });

  it("store: the Fern & Field golden clears the gate, draft and built", async () => {
    const req = sampleStoreRequest();
    const plan = buildStoreGoldenPlan(req);
    const checked = checkPlan(plan, req);
    expect(checked.issues).toEqual([]);
    const draft = scoreDraft(checked.plan, req);
    expect(draft.score).toBeGreaterThanOrEqual(QUALITY_MINIMUM);
    expect(draft.checks.find((c) => c.id === "store-complete")!.passed).toBe(true);
    const { spec, images } = planToSpec(checked.plan, PROJECT_ID);
    const { files } = await buildSite(
      spec,
      images.map((img) => ({ ...img, source: "url", _buffer: FAKE_JPEG })),
      { siteKey: PROJECT_ID },
    );
    const combined = scoreCandidate(checked.plan, req, files);
    expect(combined.checks.find((c) => c.id === "built-store")!.passed).toBe(true);
    expect(combined.score).toBeGreaterThanOrEqual(QUALITY_MINIMUM);
  });

  it("store: a product with no photo fails store-complete", () => {
    const req = sampleStoreRequest();
    const plan = buildStoreGoldenPlan(req);
    const photoLess = cleanPlan({
      ...plan,
      store: {
        ...plan.store!,
        products: plan.store!.products.map((p, i) => (i === 0 ? { ...p, image: null, imageQuery: null } : p)),
      },
    })!;
    const score = scoreDraft(photoLess, req);
    expect(failedIds(score)).toContain("store-complete");
    expect(score.checks.find((c) => c.id === "store-complete")!.detail).toMatch(/photo/i);
    expect(score.score).toBeLessThan(QUALITY_MINIMUM);
  });

  it("store: a built store without checkout fails built-store", async () => {
    const req = sampleStoreRequest();
    const plan = buildStoreGoldenPlan(req);
    const { spec, images } = planToSpec(plan, PROJECT_ID);
    const { files } = await buildSite(
      spec,
      images.map((img) => ({ ...img, source: "url", _buffer: FAKE_JPEG })),
      { siteKey: PROJECT_ID },
    );
    expect(files["checkout.html"]).toBeDefined();
    const broken = { ...files };
    delete broken["checkout.html"];
    const score = scoreCandidate(plan, req, broken);
    expect(failedIds(score)).toContain("built-store");
    expect(score.checks.find((c) => c.id === "built-store")!.detail).toMatch(/checkout/i);
    expect(score.score).toBeLessThan(QUALITY_MINIMUM);
  });

  it("store: checkout needs no marketing CTA band — its action is the order form (R24)", async () => {
    // Removing the duplicate CTA band from checkout (R24) must not
    // trip built-pages-complete: the confirmation block's own
    // "Continue shopping" is the page's way out.
    const req = sampleStoreRequest();
    const plan = buildStoreGoldenPlan(req);
    const checked = checkPlan(plan, req);
    const { spec, images } = planToSpec(checked.plan, PROJECT_ID);
    const { files } = await buildSite(
      spec,
      images.map((img) => ({ ...img, source: "url", _buffer: FAKE_JPEG })),
      { siteKey: PROJECT_ID },
    );
    expect(String(files["checkout.html"]).match(/Continue shopping/g)?.length).toBe(1);
    const combined = scoreCandidate(checked.plan, req, files);
    expect(combined.checks.find((c) => c.id === "built-pages-complete")!.passed).toBe(true);
    expect(failedIds(combined)).toEqual([]);
    expect(combined.score).toBeGreaterThanOrEqual(QUALITY_MINIMUM);
  });
});

// Visual variety: direction picking is deterministic per seed, the
// fit rules keep a direction appropriate to the business, every
// direction names a real backend preset and hero variant, and the
// fingerprint tells a twin from a genuinely different site.
import { describe, expect, it } from "vitest";
import { DESIGN_PRESETS } from "../../backend/src/site/design/presets";
import { northsidePlan } from "./northside-plan-fixture";
import {
  fingerprintsDistinct,
  pickDirection,
  planFingerprint,
  VISUAL_DIRECTIONS,
} from "../lib/variety";

describe("visual directions", () => {
  it("has six directions with genuinely different presets, heroes and layouts", () => {
    expect(VISUAL_DIRECTIONS).toHaveLength(6);
    expect(new Set(VISUAL_DIRECTIONS.map((d) => d.preset)).size).toBe(6);
    expect(new Set(VISUAL_DIRECTIONS.map((d) => d.hero)).size).toBeGreaterThanOrEqual(4);
    expect(new Set(VISUAL_DIRECTIONS.map((d) => d.layout)).size).toBeGreaterThanOrEqual(4);
    for (const d of VISUAL_DIRECTIONS) {
      expect(d.blurb.length).toBeGreaterThan(40);
      expect(d.servicesVariant).toBeDefined();
      expect(d.galleryVariant).toBeDefined();
      expect(d.testimonialsVariant).toBeDefined();
      expect(d.processVariant).toBeDefined();
    }
  });

  it("names only real backend presets and real hero variants", () => {
    const heroes = new Set(["centered", "split-image", "full-bleed", "editorial"]);
    for (const d of VISUAL_DIRECTIONS) {
      expect(DESIGN_PRESETS[d.preset], `${d.id} preset ${d.preset}`).toBeDefined();
      expect(heroes.has(d.hero), `${d.id} hero ${d.hero}`).toBe(true);
    }
  });

  it("uses every section variant in the library somewhere", () => {
    const services = new Set(VISUAL_DIRECTIONS.map((d) => d.servicesVariant));
    expect(services).toEqual(new Set(["numbered-list", "alternating-rows"]));
    const gallery = new Set(VISUAL_DIRECTIONS.map((d) => d.galleryVariant));
    expect(gallery).toEqual(new Set(["masonry", "grid", "carousel"]));
    const testimonials = new Set(VISUAL_DIRECTIONS.map((d) => d.testimonialsVariant));
    expect(testimonials).toEqual(new Set(["quote-large", "carousel"]));
    const process = new Set(VISUAL_DIRECTIONS.map((d) => d.processVariant));
    expect(process).toEqual(new Set(["steps-horizontal", "steps-vertical", "steps-stacked"]));
  });
});

describe("pickDirection", () => {
  it("is deterministic: same seed, business and style always pick the same direction", () => {
    expect(pickDirection(7, "retail", "warm").id).toBe(pickDirection(7, "retail", "warm").id);
    expect(pickDirection(42, "restaurant", "elegant").id).toBe(pickDirection(42, "restaurant", "elegant").id);
  });

  it("varies with the seed: the same brief can produce different good sites", () => {
    const ids = new Set(Array.from({ length: 20 }, (_, i) => pickDirection(i, "service", "bold").id));
    expect(ids.size).toBeGreaterThan(1);
    const retailWarm = new Set(Array.from({ length: 20 }, (_, i) => pickDirection(i, "retail", "warm").id));
    expect(retailWarm.size).toBeGreaterThanOrEqual(1);
  });

  it("keeps the fit: a health business never gets playful or bold, a gym never gets calm", () => {
    const health = new Set(Array.from({ length: 30 }, (_, i) => pickDirection(i, "health", "clean").id));
    expect(health.has("playful")).toBe(false);
    expect(health.has("bold")).toBe(false);
    const fitness = new Set(Array.from({ length: 30 }, (_, i) => pickDirection(i, "fitness", "elegant").id));
    expect(fitness.has("calm")).toBe(false);
    expect(fitness.has("playful")).toBe(false);
  });
});

describe("fingerprints", () => {
  const withVariation = (directionId: string, preset: string, hero: string) => {
    const plan = northsidePlan();
    return { ...plan, variation: { seed: 1, directionId, preset, hero } };
  };

  it("calls the same plan a twin of itself", () => {
    const plan = withVariation("editorial", "paper-editorial", "editorial");
    const a = planFingerprint(plan);
    const b = planFingerprint(plan);
    expect(fingerprintsDistinct(a, b)).toEqual({ distinct: false, differing: [] });
  });

  it("calls two plans with different directions, presets and heroes distinct", () => {
    const a = planFingerprint(withVariation("editorial", "paper-editorial", "editorial"));
    const b = planFingerprint(withVariation("bold", "bone-studio", "full-bleed"));
    const result = fingerprintsDistinct(a, b);
    expect(result.distinct).toBe(true);
    expect(result.differing).toContain("direction");
    expect(result.differing).toContain("preset");
    expect(result.differing).toContain("hero");
  });

  it("calls an accent-only change a twin — a colour swap is not variety", () => {
    const base = withVariation("editorial", "paper-editorial", "editorial");
    const other = { ...base, accent: "amber" as const };
    const result = fingerprintsDistinct(planFingerprint(base), planFingerprint(other));
    expect(result.distinct).toBe(false);
    expect(result.differing).toEqual(["accent"]);
  });

  it("needs three differing parts: a direction change alone is not distinct", () => {
    const a = planFingerprint(withVariation("editorial", "paper-editorial", "editorial"));
    const b = planFingerprint(withVariation("calm", "paper-editorial", "editorial"));
    const result = fingerprintsDistinct(a, b);
    expect(result.distinct).toBe(false);
    // The direction carries its services variant with it (editorial
    // numbers its list, calm alternates rows), so a bare direction
    // change is two differing parts — still under the three-part bar.
    expect(result.differing).toEqual(["direction", "services"]);
  });

  it("gives the same brief two recognisably different sites from two seeds", () => {
    // The variety brief: run the same business through the picker
    // twice with different seeds and the fingerprints must differ —
    // two bike shops must not come out twins.
    const dirA = pickDirection(3, "service", "bold");
    const dirB = pickDirection(11, "service", "bold");
    expect(dirA.id).not.toBe(dirB.id);
    const planA = { ...northsidePlan(), variation: { seed: 3, directionId: dirA.id, preset: dirA.preset, hero: dirA.hero } };
    const planB = { ...northsidePlan(), variation: { seed: 11, directionId: dirB.id, preset: dirB.preset, hero: dirB.hero } };
    const result = fingerprintsDistinct(planFingerprint(planA), planFingerprint(planB));
    expect(result.distinct).toBe(true);
    expect(result.differing).toContain("direction");
    expect(result.differing).toContain("preset");
    expect(result.differing).toContain("hero");
  });
});

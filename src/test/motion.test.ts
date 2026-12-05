// Unit tests for the curated motion vocabulary picker (src/lib/motion.ts):
// deterministic, plan-driven — an effect is only picked when the plan
// has the section that carries it, so two businesses never move the
// same way and the gate can verify the pick landed.
import { describe, expect, it } from "vitest";
import { MOTION_EFFECTS, pickMotionEffects } from "../lib/motion";
import type { PlanImage } from "../lib/site-images";
import type { PlanItem, PlanSection, SitePlan, SiteStyle } from "../lib/site-plan";
import { northsidePlan } from "./northside-plan-fixture";

const photo = { kind: "photo" } as unknown as PlanImage;

function item(extra: Partial<PlanItem> = {}): PlanItem {
  return { title: "Item", text: "Item text.", price: null, imageQuery: null, ...extra } as PlanItem;
}
function section(type: PlanSection["type"], extra: Partial<PlanSection> = {}): PlanSection {
  return { type, title: "Section", body: "Body copy.", items: [], cta: null, imageQuery: null, ...extra } as PlanSection;
}
function testPlan(sections: PlanSection[], style: SiteStyle = "clean"): SitePlan {
  return { style, pages: [{ key: "home", label: "Home", sections }] } as unknown as SitePlan;
}

describe("pickMotionEffects", () => {
  it("always picks kinetic-type and overshoot, and nothing else, for a bare plan", () => {
    const effects = pickMotionEffects(testPlan([section("hero"), section("services")]));
    expect(effects).toEqual(["kinetic-type", "overshoot"]);
  });

  it("adds parallax and mask-reveal when the hero has a photo, and not otherwise", () => {
    expect(pickMotionEffects(testPlan([section("hero")]))).not.toContain("parallax");
    expect(pickMotionEffects(testPlan([section("hero", { image: photo })]))).toEqual([
      "kinetic-type",
      "parallax",
      "mask-reveal",
      "overshoot",
      "hero-zoom",
    ]);
  });

  it("adds count-up when an hours item starts with a digit, and not for words alone", () => {
    const withHours = testPlan([
      section("hero"),
      section("hours", { items: [item({ title: "Mon–Fri", text: "7:30–18:00" })] }),
    ]);
    expect(pickMotionEffects(withHours)).toContain("count-up");
    const wordsOnly = testPlan([
      section("hero"),
      section("hours", { items: [item({ title: "Hours", text: "By appointment" })] }),
    ]);
    expect(pickMotionEffects(wordsOnly)).not.toContain("count-up");
  });

  it("adds pop-in only when a gallery or portfolio has three or more photos", () => {
    const two = testPlan([
      section("hero"),
      section("gallery", { items: [item({ image: photo }), item({ image: photo })] }),
    ]);
    expect(pickMotionEffects(two)).not.toContain("pop-in");
    const three = testPlan([
      section("hero"),
      section("gallery", { items: [item({ image: photo }), item({ image: photo })] }),
      section("portfolio", { items: [item({ image: photo })] }),
    ]);
    expect(pickMotionEffects(three)).toContain("pop-in");
  });

  it("adds light-sweep for bold or elegant styles only", () => {
    expect(pickMotionEffects(testPlan([section("hero")], "bold"))).toContain("light-sweep");
    expect(pickMotionEffects(testPlan([section("hero")], "elegant"))).toContain("light-sweep");
    expect(pickMotionEffects(testPlan([section("hero")], "clean"))).not.toContain("light-sweep");
    expect(pickMotionEffects(testPlan([section("hero")], "warm"))).not.toContain("light-sweep");
  });

  it("adds line-draw when a process section exists", () => {
    expect(pickMotionEffects(testPlan([section("hero")]))).not.toContain("line-draw");
    expect(pickMotionEffects(testPlan([section("hero"), section("process")]))).toContain("line-draw");
  });

  it("adds stagger only when testimonials carry three or more quotes", () => {
    const two = testPlan([
      section("hero"),
      section("testimonials", { items: [item({ text: "Great." }), item({ text: "Lovely." })] }),
    ]);
    expect(pickMotionEffects(two)).not.toContain("stagger");
    const three = testPlan([
      section("hero"),
      section("testimonials", {
        items: [item({ text: "Great." }), item({ text: "Lovely." }), item({ text: "Superb." })],
      }),
    ]);
    expect(pickMotionEffects(three)).toContain("stagger");
  });

  it("adds scene-assemble when an about section exists, and not otherwise", () => {
    // Brand Motion scroll story (2026-12-05): the about section
    // becomes a feature section in the converter, and the feature is
    // the section whose layers assemble as you scroll.
    expect(pickMotionEffects(testPlan([section("hero")]))).not.toContain("scene-assemble");
    expect(pickMotionEffects(testPlan([section("hero"), section("about")]))).toContain("scene-assemble");
    expect(pickMotionEffects(testPlan([section("hero"), section("about", { image: photo })]))).toContain("scene-assemble");
  });

  it("returns effects in catalog order and is deterministic", () => {
    const plan = testPlan(
      [
        section("hero", { image: photo }),
        section("process"),
        section("testimonials", {
          items: [item({ text: "A." }), item({ text: "B." }), item({ text: "C." })],
        }),
      ],
      "bold",
    );
    const first = pickMotionEffects(plan);
    const second = pickMotionEffects(plan);
    expect(first).toEqual(second);
    expect(first).toEqual(MOTION_EFFECTS.filter((e) => first.includes(e)));
  });

  it("picks the full vocabulary for the Northside fixture", () => {
    // Bold style, hero photo, countable hours, 3 gallery/portfolio
    // photos, a process section and 3+ testimonial quotes — every
    // effect in the catalog has its section.
    expect(pickMotionEffects(northsidePlan())).toEqual([...MOTION_EFFECTS]);
  });
});

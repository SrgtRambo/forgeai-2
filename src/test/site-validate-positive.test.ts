import { describe, expect, it } from "vitest";
import { cleanPlan } from "../lib/site-plan";
import { checkPlan } from "../lib/site-validate";
import { emptyRequest } from "../lib/website-request";

const quotesFacts = "Open Mon–Fri 9–5. \"Fast and kind.\" — Ana. \"Fixed it same day.\" — Ben. \"Fair price.\" — Cara.";
const baseReq = {
  ...emptyRequest(),
  name: "Northside Bike Works",
  industry: "Bicycle repair",
  description: "Same-day repairs and tune-ups for commuters.",
  audience: "Commuters",
  pages: ["services", "contact"],
  features: ["contact-form", "testimonials", "hours", "process"],
  facts: quotesFacts,
};
const section = (type: string, items: Array<{ title: string; text: string; price: string | null }> = [], cta: string | null = null) => ({
  type, title: type, body: "Body copy.", items, cta,
});
const planWith = (homeSections: ReturnType<typeof section>[]) =>
  cleanPlan({
    businessName: "Northside Bike Works", tagline: "Ride in, ride home", accent: "teal",
    seo: { title: "Northside Bike Works", description: "Same-day bike repairs." },
    pages: [
      { key: "home", label: "Home", sections: homeSections },
      { key: "services", label: "Services", sections: [section("services", [{ title: "Tune-up", text: "Gears and brakes.", price: null }]), section("faq", [{ title: "Do I need to book?", text: "No — walk in any time.", price: null }])] },
      { key: "contact", label: "Contact", sections: [section("contact"), section("hours", [{ title: "Mon–Fri", text: "9–5", price: null }])] },
    ],
  })!;

describe("positive completeness checks", () => {
  it("flags a requested testimonials section that never appeared", () => {
    const out = checkPlan(planWith([section("hero", [], "Book a repair")]), baseReq);
    expect(out.issues.join(" ")).toMatch(/testimonials/i);
  });
  it("flags a testimonials section with fewer than 3 quotes", () => {
    const out = checkPlan(planWith([
      section("hero", [], "Book a repair"),
      section("testimonials", [{ title: "Ana", text: "Fast and kind.", price: null }]),
      section("hours"),
      section("process", [
        { title: "Drop off", text: "Bring the bike.", price: null },
        { title: "We fix it", text: "Same day.", price: null },
        { title: "Ride home", text: "Pick it up.", price: null },
      ]),
    ]), baseReq);
    expect(out.issues.join(" ")).toMatch(/at least 3 quotes/);
  });
  it("passes when testimonials has 3 quotes, hours is there, and process has 3 steps", () => {
    const out = checkPlan(planWith([
      section("hero", [], "Book a repair"),
      section("testimonials", [
        { title: "Ana", text: "Fast and kind.", price: null },
        { title: "Ben", text: "Fixed it same day.", price: null },
        { title: "Cara", text: "Fair price.", price: null },
      ]),
      section("hours"),
      section("process", [
        { title: "Drop off", text: "Bring the bike.", price: null },
        { title: "We fix it", text: "Same day.", price: null },
        { title: "Ride home", text: "Pick it up.", price: null },
      ]),
    ]), baseReq);
    expect(out.issues).toEqual([]);
    expect(out.passed.join(" ")).toMatch(/Testimonials section with 3 or more quotes/);
    expect(out.passed.join(" ")).toMatch(/Opening hours section is there/);
    expect(out.passed.join(" ")).toMatch(/Process section with 3–4 steps/);
  });
  it("keeps a gallery item that carries only an imageQuery, so the gallery is not an empty section", () => {
    const raw = {
      businessName: "Northside Bike Works", tagline: "Ride in, ride home", accent: "teal",
      seo: { title: "Northside Bike Works", description: "Same-day bike repairs." },
      pages: [
        { key: "home", label: "Home", sections: [
          { type: "hero", title: "Back on the road", body: "Drop your bike before work.", items: [], cta: "Book a repair" },
          // A gallery photo with no caption: the item's only content is the
          // photo the brief asked for. The contact section below is also
          // copy-free on purpose — before the fix, both counted as "no copy"
          // sections and the draft failed on that alone.
          { type: "gallery", title: "In the workshop", body: "", items: [{ title: "", text: "", price: null, imageQuery: "bicycle mechanic repairing a wheel in a workshop", image: { kind: "art", motif: "wheel", seed: 0 } }] },
        ] },
        { key: "services", label: "Services", sections: [section("services", [{ title: "Tune-up", text: "Gears and brakes.", price: null }]), section("faq", [{ title: "Do I need to book?", text: "No — walk in any time.", price: null }])] },
        { key: "contact", label: "Contact", sections: [{ type: "contact", title: "Contact", body: "", items: [], cta: null }, section("hours", [{ title: "Mon–Fri", text: "9–5", price: null }])] },
      ],
    };
    const out = checkPlan(cleanPlan(raw)!, { ...baseReq, features: ["contact-form", "gallery"] });
    const gallery = out.plan.pages[0]!.sections.find((s) => s.type === "gallery")!;
    expect(gallery.items).toHaveLength(1);
    expect(gallery.items[0]!.imageQuery).toBe("bicycle mechanic repairing a wheel in a workshop");
    expect(out.issues).toEqual([]);
  });
  it("flags a process section with 2 steps and one with 5", () => {
    const two = checkPlan(planWith([
      section("hero", [], "Book a repair"),
      section("process", [
        { title: "One", text: "First.", price: null },
        { title: "Two", text: "Second.", price: null },
      ]),
    ]), { ...baseReq, features: ["process"] });
    expect(two.issues.join(" ")).toMatch(/3 or 4 steps/);
    const five = checkPlan(planWith([
      section("hero", [], "Book a repair"),
      section("process", [1, 2, 3, 4, 5].map((n) => ({ title: `Step ${n}`, text: "Do it.", price: null }))),
    ]), { ...baseReq, features: ["process"] });
    expect(five.issues.join(" ")).toMatch(/3 or 4 steps/);
  });
  it("flags a hero with no call to action", () => {
    const out = checkPlan(planWith([section("hero")]), { ...baseReq, features: ["contact-form"] });
    expect(out.issues.join(" ")).toMatch(/call-to-action/);
  });
  it("does not demand testimonials or hours when the quotes or hours were never given", () => {
    const out = checkPlan(planWith([section("hero", [], "Book a repair")]), { ...baseReq, facts: "" });
    expect(out.issues.join(" ")).not.toMatch(/testimonials/i);
    expect(out.issues.join(" ")).not.toMatch(/hours/i);
  });
});

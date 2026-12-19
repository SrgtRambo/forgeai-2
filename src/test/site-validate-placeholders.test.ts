import { describe, expect, it } from "vitest";
import { cleanPlan } from "../lib/site-plan";
import { checkPlan, PLACEHOLDER_RE } from "../lib/site-validate";
import { emptyRequest } from "../lib/website-request";

const req = { ...emptyRequest(), name: "Harbor Bikes", industry: "Bike repair", description: "Friendly bike repair shop for commuters.", audience: "Commuters", pages: ["contact"], features: ["contact-form"], style: "muted", accent: "sage" };
const draft = (hero: string, extra = "") => cleanPlan({
  businessName: "Harbor Bikes", tagline: "Bike repair", accent: "sage", seo: { title: "Harbor Bikes", description: "Bike repair" },
  pages: [{ key: "home", label: "Home", sections: [
    { type: "hero", title: "Repairs while you wait", body: hero, items: [], cta: extra || "Book a repair" },
    { type: "about", title: "Who we are", body: "A small shop that fixes commuter bikes.", items: [], cta: null },
    { type: "contact", title: "Say hello", body: "Tell us what is wrong with your bike.", items: [], cta: null },
  ] }],
})!;

describe("placeholder markers", () => {
  it("drops placeholder sentences but keeps real copy", () => {
    const out = checkPlan(draft("Lorem ipsum dolor sit amet. We fix brakes and gears. Call [Phone Number] today."), req);
    const text = JSON.stringify(out.plan);
    expect(text).not.toMatch(/lorem|\[Phone/i);
    expect(text).toContain("We fix brakes and gears.");
    expect(out.fixes.join(" ")).toMatch(/placeholder/);
  });
  it("blanks a placeholder or URL call-to-action", () => {
    expect(checkPlan(draft("We fix bikes.", "[Insert CTA]"), req).plan.pages[0]!.sections[0]!.cta).toBeNull();
    expect(checkPlan(draft("We fix bikes.", "Go to https://x.example"), req).plan.pages[0]!.sections[0]!.cta).toBeNull();
  });
  it("leaves clean copy alone, and a marker the person wrote themselves", () => {
    const clean = checkPlan(draft("We fix brakes, gears and flat tyres. Most repairs are done the same day."), req);
    expect(clean.fixes.join(" ")).not.toMatch(/placeholder/);
    expect(clean.passed).toContain("No placeholder text");
    const own = checkPlan(draft("Our TBD tournament is on Saturday."), { ...req, facts: "We host the TBD tournament." });
    expect(JSON.stringify(own.plan)).toContain("TBD tournament");
  });
  it("does not trip on ordinary words", () => {
    for (const t of ["Pick a date for your visit", "Add your bike to the queue", "Prices from the menu [see below]", "Our name is on the door"]) {
      expect(PLACEHOLDER_RE.test(t)).toBe(false);
    }
  });
});

import { describe, expect, it } from "vitest";
import {
  deriveMustAvoid, emptyRequest, findClarifications, requestToMessage, sampleWebsiteRequest,
} from "../lib/website-request";

describe("deriveMustAvoid", () => {
  it("never bans a selected feature", () => {
    const avoid = deriveMustAvoid(["testimonials", "hours"], true);
    expect(avoid).not.toMatch(/testimonials/i);
    expect(avoid).not.toMatch(/hours/i);
    expect(avoid).toMatch(/prices/);
  });
  it("bans unselected features and keeps the universal bans", () => {
    const avoid = deriveMustAvoid(["contact-form"], false);
    expect(avoid).toMatch(/testimonials/);
    expect(avoid).toMatch(/opening hours/);
    expect(avoid).toMatch(/invented contact details/);
    expect(avoid).toMatch(/unsupported awards/);
    expect(avoid).not.toMatch(/prices/);
  });
});

describe("sampleWebsiteRequest", () => {
  const sample = sampleWebsiteRequest();
  it("selects every feature and gives the facts those features need", () => {
    expect(sample.features).toEqual(expect.arrayContaining(["testimonials", "hours", "gallery", "process", "contact-form", "cta"]));
    expect(sample.facts).toMatch(/7:30/);
    expect(sample.facts).toMatch(/"[^"]+"|“[^”]+”/);
    expect(sample.demoMode).toBe(false);
  });
  it("raises no follow-up questions — the sample is complete and consistent", () => {
    expect(findClarifications(sample)).toEqual([]);
    expect(sample.mustAvoid).not.toMatch(/testimonials/i);
  });
});

describe("findClarifications", () => {
  const base = { ...emptyRequest(), name: "Test Co", description: "A test business with enough description." };
  it("asks for quotes when testimonials are selected with none given", () => {
    const q = findClarifications({ ...base, features: ["testimonials"] });
    expect(q.map((x) => x.id)).toContain("testimonials-quotes");
    const fix = q.find((x) => x.id === "testimonials-quotes")!.fix!;
    expect(fix.apply({ ...base, features: ["testimonials"] }).features).not.toContain("testimonials");
  });
  it("asks for more quotes when fewer than three are given", () => {
    const q = findClarifications({ ...base, features: ["testimonials"], facts: "\"Great work.\" — Sam." });
    expect(q.map((x) => x.id)).toContain("testimonials-more-quotes");
  });
  it("asks for hours when the hours feature has no hours in the facts", () => {
    const q = findClarifications({ ...base, features: ["hours"] });
    expect(q.map((x) => x.id)).toContain("hours-missing");
  });
  it("asks how visitors can reach the business when the contact page has no details or form", () => {
    const q = findClarifications({ ...base, pages: ["contact"], features: [] });
    expect(q.map((x) => x.id)).toContain("contact-details");
    const fix = q.find((x) => x.id === "contact-details")!.fix!;
    expect(fix.apply({ ...base, pages: ["contact"], features: [] }).features).toContain("contact-form");
  });
  it("asks for a booking path when the goal is bookings without a form", () => {
    const q = findClarifications({ ...base, goal: "bookings", features: [] });
    expect(q.map((x) => x.id)).toContain("bookings-form");
  });
  it("asks what to show when the goal is showcase with no portfolio or gallery", () => {
    const q = findClarifications({ ...base, goal: "showcase", pages: [], features: [] });
    expect(q.map((x) => x.id)).toContain("showcase-work");
  });
  it("flags a mustAvoid term that bans a selected feature", () => {
    const q = findClarifications({ ...base, features: ["testimonials"], facts: "\"A.\" — A. \"B.\" — B. \"C.\" — C.", mustAvoid: "testimonials, jargon" });
    expect(q.map((x) => x.id)).toContain("avoid-testimonials");
    const fix = q.find((x) => x.id === "avoid-testimonials")!.fix!;
    expect(fix.apply({ ...base, mustAvoid: "testimonials, jargon" }).mustAvoid).toBe("jargon");
  });
  it("asks who the site is for when the audience is blank", () => {
    const q = findClarifications({ ...base, audience: "" });
    expect(q.map((x) => x.id)).toContain("audience-missing");
  });
  it("asks nothing for a complete request", () => {
    const q = findClarifications({
      ...base,
      audience: "Commuters",
      pages: ["contact"],
      features: ["contact-form", "testimonials", "hours"],
      facts: "Open Mon–Fri 9–5. Email hi@test.example. \"Fast.\" — A. \"Kind.\" — B. \"Great.\" — C.",
    });
    expect(q).toEqual([]);
  });
});

describe("requestToMessage — the detailed parameterized prompt", () => {
  it("states every parameter explicitly, including what is missing", () => {
    const msg = requestToMessage(sampleWebsiteRequest());
    expect(msg).toContain("Business name (use exactly as written): Northside Bike Works");
    expect(msg).toContain("Industry: Bicycle repair");
    expect(msg).toContain("Target customers: Commuters and e-bike riders who need dependable repairs");
    expect(msg).toContain("Main goal of the website: Take bookings");
    expect(msg).toContain("Pages (one page each, keys exactly): home, about, services, contact");
    expect(msg).toContain("Testimonials:");
    expect(msg).toContain("Opening hours:");
    expect(msg).toContain("Photo gallery: a gallery section whose items each have a short title, one sentence of text, and an imageQuery");
    expect(msg).toContain("Prices: NONE anywhere");
    expect(msg).toContain("Must include: Explain how a customer can request a repair appointment.");
    expect(msg).toContain("Must avoid: invented contact details, unsupported awards, prices");
    expect(msg).toContain("Visual style: Bold & confident");
    expect(msg).toContain("Layout: multi-page");
    expect(msg).toContain("Demo mode: off");
  });
  it("says 'not given' instead of leaving a gap for the model to fill", () => {
    const msg = requestToMessage({ ...emptyRequest(), name: "Bare Co", description: "A bare business description." });
    expect(msg).toContain("Industry: not given");
    expect(msg).toContain("Target customers: not given");
    expect(msg).toContain("None given. Write no contact details, no opening hours, no prices, and no quotes anywhere.");
    expect(msg).toContain("Must include: nothing extra.");
  });
  it("stays within the 4,000-character brief cap", () => {
    expect(requestToMessage(sampleWebsiteRequest()).length).toBeLessThanOrEqual(4000);
  });
});

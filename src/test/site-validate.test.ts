import { describe, expect, it } from "vitest";
import { cleanPlan } from "../lib/site-plan";
import { checkPlan } from "../lib/site-validate";
import { emptyRequest, requestToMessage, sampleStoreRequest } from "../lib/website-request";
import { buildStoreGoldenPlan } from "./eval/golden";
import { northsidePlan, northsideRequest } from "./northside-plan-fixture";

// Offline fixture: a fictional wedding photographer who asked for no testimonials.
const req = { ...emptyRequest(), name: "Linen & Light", industry: "Wedding photography", description: "Quiet, documentary wedding photography for small ceremonies.",
  audience: "Couples planning intimate weddings", pages: ["portfolio", "contact"], features: ["contact-form"], mustAvoid: "testimonials, posed shots", style: "muted", accent: "sage" };
const raw = cleanPlan({ businessName: "Linen & Light", tagline: "Quiet wedding photography", accent: "sage", seo: { title: "Linen & Light", description: "Wedding photography" }, pages: [
  { key: "home", label: "Home", sections: [
    { type: "hero", title: "Your day, as it felt", body: "Award-winning photographer with 10 years of experience. We notice the small moments.", items: [], cta: "See the work" },
    { type: "testimonials", title: "Kind words", body: "", items: [{ title: "Ana", text: "Amazing!", price: null }], cta: null }] },
  { key: "portfolio", label: "Portfolio", sections: [{ type: "portfolio", title: "Recent weddings", body: "No posed shots here. Natural light and real moments.", items: [{ title: "Garden ceremony", text: "Late summer light.", price: null }], cta: null }, { type: "gallery", title: "More from the day", body: "Small moments from recent ceremonies.", items: [{ title: "First look", text: "Quiet, before the ceremony.", price: null }], cta: null }] },
  { key: "contact", label: "Contact", sections: [{ type: "contact", title: "Tell us about your day", body: "Write to hello@linen.example and we reply soon. Visit www.linen.example.", items: [], cta: null }, { type: "faq", title: "Before you write", body: "", items: [{ title: "How far ahead should we book?", text: "Six months is plenty for a small ceremony.", price: null }], cta: null }] }] })!;

describe("deterministic checks on a real draft", () => {
  const out = checkPlan({ ...raw, style: "muted" }, req);
  const text = JSON.stringify(out.plan);
  it("removes testimonials the person refused", () => expect(out.plan.sections.some((s) => s.type === "testimonials")).toBe(false));
  it("removes invented claims, emails and links but keeps the rest", () => {
    expect(text).not.toMatch(/award|10 years|hello@linen|www\./i);
    expect(text).toContain("We notice the small moments.");
  });
  it("removes an invented phone that only matches a longer number in the facts (R21)", () => {
    // The same substring hole as the gate: facts with a part number
    // "13035550148" must not vouch for the invented "(303) 555-0148".
    const r21 = { ...req, facts: "Parts line 13035550148. Phone (555) 014-7780." };
    const draft = cleanPlan({
      ...raw,
      pages: raw.pages.map((page) => page.key === "home"
        ? { ...page, sections: page.sections.map((s) => s.type === "hero"
          ? { ...s, body: `${s.body} Call (303) 555-0148 for a quote. Call (555) 014-7780 for bookings.` }
          : s) }
        : page),
    })!;
    const out = checkPlan(draft, r21);
    const planText = JSON.stringify(out.plan);
    expect(planText).not.toContain("555-0148");
    expect(planText).toContain("(555) 014-7780");
    expect(out.fixes.join(" ")).toMatch(/contact detail/);
  });
  it("removes sentences naming what to avoid", () => expect(text).not.toMatch(/posed shots/i));
  it("passes the structure: hero first and every requested page", () => expect(out.issues).toEqual([]));
  it("sets the contact form from the request", () => expect(out.plan.contactForm).toBe(true));
  it("reports a missing requested page as an issue", () => {
    const r2 = checkPlan({ ...raw, pages: raw.pages.filter((p) => p.key !== "portfolio") }, req);
    expect(r2.issues.join(" ")).toMatch(/portfolio/);
  });
  it("keeps the brief within the request limit", () => expect(requestToMessage(req).length).toBeLessThan(4000));
  it("reads an older single-list draft as one Home page", () => {
    const legacy = cleanPlan({ businessName: "Old", tagline: "", accent: "blue", sections: [{ type: "hero", title: "Hi", body: "B", items: [], cta: null }] });
    expect(legacy?.pages[0]?.key).toBe("home"); expect(legacy?.sections).toHaveLength(1);
    expect(legacy?.demoMode).toBe(false);
  });

  it("allows clearly fictional demo details but still removes invented contacts and endorsements", () => {
    const demoRequest = { ...req, demoMode: true, noPrices: false };
    const demoPlan = cleanPlan({
      ...raw,
      demoMode: true,
      request: demoRequest,
      pages: raw.pages.map((page) => ({
        ...page,
        sections: [
          ...page.sections.map((section) => section.type === "portfolio"
            ? { ...section, items: [...section.items, { title: "Sample tune-up", text: "Illustrative option", price: "$50" }] }
            : section),
          ...(page.key === "home" ? [
            { type: "hours", title: "Sample hours", body: "Open weekdays, 9 to 5.", items: [], cta: null },
          ] : []),
        ],
      })),
    })!;
    const checked = checkPlan(demoPlan, demoRequest);
    const text = JSON.stringify(checked.plan);

    expect(checked.plan.demoMode).toBe(true);
    expect(checked.plan.sections.some((section) => section.type === "hours")).toBe(true);
    expect(checked.plan.sections.flatMap((section) => section.items).some((item) => item.price === "$50")).toBe(true);
    expect(checked.plan.sections.some((section) => section.type === "testimonials")).toBe(false);
    expect(text).not.toMatch(/hello@linen|www\.linen/i);
  });

  it("keeps the no-prices exclusion active in demo mode", () => {
    const demoRequest = { ...req, demoMode: true, noPrices: true };
    const demoPlan = cleanPlan({
      ...raw,
      demoMode: true,
      request: demoRequest,
      pages: raw.pages.map((page) => ({
        ...page,
        sections: page.sections.map((section) => section.type === "portfolio"
          ? { ...section, items: [...section.items, { title: "Sample tune-up", text: "Illustrative option", price: "$50" }] }
          : section),
      })),
    })!;
    const checked = checkPlan(demoPlan, demoRequest);
    expect(checked.plan.sections.flatMap((section) => section.items).some((item) => item.price)).toBe(false);
  });
});

describe("R25/R26 — emptied items and customer quotes", () => {
  it("drops an item whose text was entirely an invented claim (R25)", () => {
    // Live case: the Northside "E-bike service" item's whole text is
    // "checked by a certified mechanic" — a claim nowhere in the facts,
    // so cleaning empties it and the item used to ship as a title over
    // an empty paragraph.
    const out = checkPlan(northsidePlan(), northsideRequest());
    const titles = out.plan.pages
      .flatMap((p) => p.sections)
      .flatMap((s) => s.items.map((i) => i.title));
    expect(titles).not.toContain("E-bike service");
    expect(titles).toContain("Standard tune-up");
    expect(titles).toContain("Puncture repair");
    expect(out.fixes.join(" ")).toMatch(/Removed 1 item whose text was entirely invented/);
  });

  it("keeps items carried by an image query even with no text (R25)", () => {
    // Gallery items carry only an imageQuery: they are photos, not
    // emptied items, and must survive the drop.
    const out = checkPlan(northsidePlan(), northsideRequest());
    const gallery = out.plan.pages
      .flatMap((p) => p.sections)
      .filter((s) => s.type === "gallery" || s.type === "portfolio");
    expect(gallery.flatMap((s) => s.items).length).toBeGreaterThan(0);
  });

  it("removes customer quotes from product copy and page copy but keeps them in testimonials (R26)", () => {
    const req = sampleStoreRequest();
    const plan = buildStoreGoldenPlan(req);
    // Inject the quote sentences the way a model draft would carry them.
    plan.store!.products[0]!.description +=
      " June P. says hers arrived packed like treasure and is thriving.";
    plan.pages
      .find((p) => p.key === "about")!
      .sections.find((s) => s.type === "about")!.body +=
      " Sam R. says they told him exactly how much light his flat gets before he bought.";
    const out = checkPlan(plan, req);
    expect(out.plan.store!.products[0]!.description).toBe("Big split leaves.");
    const aboutBody = out.plan.pages
      .find((p) => p.key === "about")!
      .sections.find((s) => s.type === "about")!.body;
    expect(aboutBody).not.toContain("Sam R.");
    expect(aboutBody).toContain("Every plant is checked before it leaves the shop");
    // The testimonials section is the one legitimate path for quotes.
    const testi = out.plan.pages
      .flatMap((p) => p.sections)
      .find((s) => s.type === "testimonials")!;
    expect(testi.items.map((i) => i.text).join(" ")).toMatch(/packed like treasure|exactly how much light|survived my holidays/);
    expect(out.fixes.join(" ")).toMatch(/customer quote/);
  });

  it("drops a quoted span with a dash attribution outside testimonials (R26)", () => {
    const req = sampleStoreRequest();
    const plan = buildStoreGoldenPlan(req);
    plan.pages
      .find((p) => p.key === "home")!
      .sections.find((s) => s.type === "hero")!.body +=
      ' "Packed like treasure and thriving." — June P.';
    const out = checkPlan(plan, req);
    const heroBody = out.plan.pages
      .find((p) => p.key === "home")!
      .sections.find((s) => s.type === "hero")!.body;
    expect(heroBody).not.toContain("June P.");
  });
});

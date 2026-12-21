// Offline fixtures: services must match the brief's industry; thin briefs are labelled generic.
import { describe, expect, it } from "vitest";
import { briefFitIssue, isThinBrief } from "../lib/brief-fit";
import { cleanPlan, type SitePlan } from "../lib/site-plan";
import { checkPlan } from "../lib/site-validate";
import { emptyRequest, type WebsiteRequest } from "../lib/website-request";

const req = (name: string, industry: string, description: string, extra: Partial<WebsiteRequest> = {}): WebsiteRequest => ({
  ...emptyRequest(), name, industry, description, goal: "leads", pages: [], features: [], layout: "single", ...extra,
});
const plan = (name: string, serviceTitles: string[], type: "services" | "menu" = "services"): SitePlan => cleanPlan({
  businessName: name, tagline: "t",
  pages: [{ key: "home", label: "Home", sections: [
    { type: "hero", title: "Welcome here friends", body: "A short promise for local customers.", items: [], cta: "Get in touch" },
    { type, title: "What we do", body: "", items: serviceTitles.map((t) => ({ title: t, text: "Done properly." })), cta: null },
    { type: "about", title: "About us", body: "A small local team.", items: [], cta: null },
  ] }],
})!;

const bakeryReq = req("Crumb & Co", "Bakery", "Neighbourhood bakery in Leeds selling sourdough bread and pastries every morning.", { audience: "Local families" });
const bikeReq = req("Northside Bike Works", "Bicycle repair", "Same-day bike repairs and tune-ups for commuters in Leeds.");
const joinReq = req("Oakline Joinery", "Joinery", "Bespoke fitted kitchens and wardrobes made in our Leeds workshop.");
const bakeryPlan = plan("Crumb & Co", ["Country sourdough", "Butter croissants", "Celebration cakes"], "menu");
const bikePlan = plan("Northside Bike Works", ["Full bike tune-up", "Brake and drivetrain service", "Wheel truing"]);
const joinPlan = plan("Oakline Joinery", ["Bespoke kitchens", "Fitted wardrobes", "Staircases and doors"]);
const titles = (p: SitePlan) => p.sections.find((s) => s.type === "services" || s.type === "menu")!.items.map((i) => i.title);

describe("brief fit", () => {
  it("each industry passes with its own distinct offerings", () => {
    expect(briefFitIssue(bakeryPlan, bakeryReq)).toBeNull();
    expect(briefFitIssue(bikePlan, bikeReq)).toBeNull();
    expect(briefFitIssue(joinPlan, joinReq)).toBeNull();
    expect(new Set([...titles(bakeryPlan), ...titles(bikePlan), ...titles(joinPlan)]).size).toBe(9);
  });
  it("a bakery draft with bike services fails brief-fit and checkPlan", () => {
    expect(briefFitIssue(bikePlan, bakeryReq)).toMatch(/bakery/);
    expect(checkPlan(bikePlan, bakeryReq).issues.some((i) => /cross-industry/.test(i))).toBe(true);
  });
  it("reverse mismatches fail too", () => {
    expect(briefFitIssue(bakeryPlan, bikeReq)).toMatch(/bike shop/);
    expect(briefFitIssue(bakeryPlan, joinReq)).toMatch(/joinery/);
  });
  it("a hybrid brief is not flagged", () => {
    const hybrid = req("Flour & Spoke", "Bakery and bike shop", "A bakery selling bread and a bicycle repair stand in one shop.");
    expect(briefFitIssue(bikePlan, hybrid)).toBeNull();
    expect(briefFitIssue(bakeryPlan, hybrid)).toBeNull();
  });
  it("unrecognized industries are never flagged", () => {
    expect(briefFitIssue(plan("Acme", ["Tax returns", "Bookkeeping"]), req("Acme", "Accounting", "Tax help for small firms."))).toBeNull();
  });
});

describe("thin brief / genericDraft", () => {
  it("is thin when short or lacking supporting details", () => {
    expect(isThinBrief(req("A", "Bakery", "We bake bread."))).toBe(true);
    expect(isThinBrief(req("A", "Bakery", "A neighbourhood bakery selling bread and pastries."))).toBe(true);
  });
  it("detailed brief is not thin", () => {
    expect(isThinBrief(bakeryReq)).toBe(false);
    expect(isThinBrief(req("A", "Bakery", "A neighbourhood bakery selling bread and pastries.", { audience: "Local families" , facts: "Open 7 to 3"}))).toBe(false);
  });
  it("cleanPlan preserves genericDraft and defaults to false", () => {
    expect(cleanPlan({ ...bakeryPlan, genericDraft: true })!.genericDraft).toBe(true);
    expect(cleanPlan({ ...bakeryPlan, genericDraft: undefined })!.genericDraft).toBe(false);
  });
});

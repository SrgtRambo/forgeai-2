// Offline fixtures for the edit chat's output validation: an edit that
// would leave a section with no heading, body or items must be refused
// locally (so the model gets one feedback retry and no empty section is
// reported as a change). Two business categories: the Northside bike
// shop fixture and a small bakery built inline. No model, no network.
import { describe, expect, it } from "vitest";
import { applyPlanEdit, isEditInScope, summarizeChanges, type PlanEditOp } from "../lib/site-edit";
import { cleanPlan, type PlanSection } from "../lib/site-plan";
import { checkPlan } from "../lib/site-validate";
import { northsidePlan, northsideRequest } from "./northside-plan-fixture";

const bakery = cleanPlan({
  businessName: "Crumb & Co",
  tagline: "Sourdough baked before sunrise",
  accent: "amber",
  pages: [{
    key: "home", label: "Home", sections: [
      { type: "hero", title: "Bread baked before sunrise", body: "Sourdough, rye and morning pastries from a small neighbourhood bakery.", items: [], cta: "Order a loaf" },
      { type: "about", title: "Our ovens", body: "Three generations of baking in one corner shop.", items: [], cta: null },
      { type: "services", title: "What we bake", body: "", items: [{ title: "Country sourdough", text: "Baked daily.", price: null }], cta: null },
    ],
  }],
})!;

const emptySection: PlanSection = { type: "about", title: "", body: "", items: [], cta: null, imageQuery: null };

describe("edits that would leave a section empty", () => {
  it("refuses an edit-copy that blanks the heading and body of a section with no items (bike shop)", () => {
    const before = northsidePlan();
    const op: PlanEditOp = { op: "edit-copy", pageKey: "home", sectionIndex: 1, fields: { title: "   ", body: "" } };
    expect(before.pages[0]!.sections[1]!.items).toHaveLength(0);
    expect(applyPlanEdit(before, op)).toBeNull();
  });

  it("refuses an edit-copy that blanks a bakery section with no items", () => {
    const op: PlanEditOp = { op: "edit-copy", pageKey: "home", sectionIndex: 1, fields: { title: "", body: " " } };
    expect(applyPlanEdit(bakery, op)).toBeNull();
  });

  it("refuses a replace-section and an add-section whose section is empty", () => {
    const before = northsidePlan();
    expect(applyPlanEdit(before, { op: "replace-section", pageKey: "home", sectionIndex: 1, section: emptySection })).toBeNull();
    expect(applyPlanEdit(bakery, { op: "add-section", pageKey: "home", sectionIndex: 1, section: emptySection })).toBeNull();
  });

  it("still accepts a section that has a heading only, or items only", () => {
    const headingOnly = applyPlanEdit(bakery, { op: "edit-copy", pageKey: "home", sectionIndex: 1, fields: { body: "" } });
    expect(headingOnly).not.toBeNull();
    expect(headingOnly!.pages[0]!.sections[1]!.title).toBe("Our ovens");
    const itemsOnly = applyPlanEdit(bakery, { op: "replace-section", pageKey: "home", sectionIndex: 2, section: { ...emptySection, type: "services", items: [{ title: "Rye loaf", text: "", price: null, imageQuery: null }] } });
    expect(itemsOnly).not.toBeNull();
  });

  it("keeps a valid bakery copy edit in scope and reports it as a copy change", () => {
    const op: PlanEditOp = { op: "edit-copy", pageKey: "home", sectionIndex: 1, fields: { title: "Our ovens, since 1961" } };
    const after = applyPlanEdit(bakery, op);
    expect(after).not.toBeNull();
    expect(isEditInScope(op, bakery, after!)).toBe(true);
    expect(summarizeChanges(bakery, after!)).toEqual(["Updated the about section on Home"]);
  });

  it("every section a valid bike shop edit leaves behind is one the checker keeps", () => {
    const op: PlanEditOp = { op: "edit-copy", pageKey: "home", sectionIndex: 1, fields: { body: "We ride the bikes we fix." } };
    const after = applyPlanEdit(northsidePlan(), op);
    expect(after).not.toBeNull();
    const checked = checkPlan(after!, northsideRequest());
    expect(checked.plan.pages[0]!.sections).toHaveLength(after!.pages[0]!.sections.length);
  });
});

// Tests for the targeted-edit patch contract (src/lib/site-edit.ts): one
// op at a time, merged through cleanPlan, and the scope guard that proves
// the merge touched only what the op targeted. Uses the real Northside
// fixture plan — no model, no network.
import { describe, expect, it } from "vitest";
import {
  applyPlanEdit, changedPaths, cleanPlanEdit, isEditInScope, summarizeChanges,
  type PlanEditOp,
} from "../lib/site-edit";
import type { PlanSection } from "../lib/site-plan";
import { cleanPlan } from "../lib/site-plan";
import { northsidePlan } from "./northside-plan-fixture";

const heroSection: PlanSection = {
  type: "hero", title: "Same-day repairs, back on the road fast",
  body: "Repairs and tune-ups for commuters and e-bike riders, done the same day you drop in.",
  items: [], cta: "Book a repair", imageQuery: "bicycle repair shop workbench",
};
const servicesSection: PlanSection = {
  type: "services", title: "Repairs", body: "Common commuter fixes.",
  items: [{ title: "Tune-up", text: "Gears and brakes.", price: null, imageQuery: null }], cta: null, imageQuery: null,
};

describe("cleanPlanEdit", () => {
  it("accepts each op shape and drops unknown fields", () => {
    const op = cleanPlanEdit({ op: "replace-section", pageKey: "home", sectionIndex: 0, section: heroSection, extra: "junk" });
    expect(op).toEqual({ op: "replace-section", pageKey: "home", sectionIndex: 0, section: expect.objectContaining({ type: "hero" }) });
    expect(cleanPlanEdit({ op: "add-section", pageKey: "services", section: servicesSection })).toEqual(
      expect.objectContaining({ op: "add-section", pageKey: "services", sectionIndex: null }),
    );
    expect(cleanPlanEdit({ op: "remove-section", pageKey: "home", sectionIndex: 8 })).toEqual(
      { op: "remove-section", pageKey: "home", sectionIndex: 8 },
    );
    expect(cleanPlanEdit({ op: "edit-copy", pageKey: "home", sectionIndex: 0, fields: { title: "New headline" } })).toEqual(
      { op: "edit-copy", pageKey: "home", sectionIndex: 0, fields: { title: "New headline" } },
    );
    expect(cleanPlanEdit({ op: "set-design", design: { motion: "expressive" }, accent: "teal" })).toEqual(
      { op: "set-design", design: { motion: "expressive" }, accent: "teal" },
    );
  });

  it("rejects malformed ops: unknown op, bad page, bad index, bad section, empty fields", () => {
    expect(cleanPlanEdit(null)).toBeNull();
    expect(cleanPlanEdit({ op: "rewrite-everything" })).toBeNull();
    expect(cleanPlanEdit({ op: "replace-section", pageKey: "", sectionIndex: 0, section: heroSection })).toBeNull();
    expect(cleanPlanEdit({ op: "replace-section", pageKey: "home", sectionIndex: -1, section: heroSection })).toBeNull();
    expect(cleanPlanEdit({ op: "replace-section", pageKey: "home", sectionIndex: 0.5, section: heroSection })).toBeNull();
    expect(cleanPlanEdit({ op: "replace-section", pageKey: "home", sectionIndex: 0, section: { type: "sparkles", title: "Nope" } })).toBeNull();
    expect(cleanPlanEdit({ op: "add-section", pageKey: "home", sectionIndex: "first", section: servicesSection })).toBeNull();
    expect(cleanPlanEdit({ op: "edit-copy", pageKey: "home", sectionIndex: 0, fields: {} })).toBeNull();
    expect(cleanPlanEdit({ op: "edit-copy", pageKey: "home", sectionIndex: 0, fields: { title: 42 } })).toBeNull();
    expect(cleanPlanEdit({ op: "set-design", design: { motion: "chaotic" } })).toBeNull();
    expect(cleanPlanEdit({ op: "set-design" })).toBeNull();
  });

  it("drops design values outside the allowed choices instead of failing the op", () => {
    expect(cleanPlanEdit({ op: "set-design", design: { motion: "chaotic", palette: "dark" } })).toEqual(
      { op: "set-design", design: { palette: "dark" } },
    );
  });
});

describe("applyPlanEdit on the real Northside plan", () => {
  it("replaces one section and leaves every other section byte-identical", () => {
    const before = northsidePlan();
    const op: PlanEditOp = { op: "replace-section", pageKey: "home", sectionIndex: 1, section: { ...servicesSection, type: "about", title: "A shop that rides too", body: "We ride the bikes we fix.", items: [], cta: null, imageQuery: null } };
    const after = applyPlanEdit(before, op);
    expect(after).not.toBeNull();
    expect(after!.pages[0]!.sections[1]!.title).toBe("A shop that rides too");
    expect(after!.pages[0]!.sections[0]).toEqual(before.pages[0]!.sections[0]);
    expect(after!.pages.slice(1)).toEqual(before.pages.slice(1));
    expect(after!.sections).toHaveLength(before.sections.length);
    expect(isEditInScope(op, before, after!)).toBe(true);
    expect(changedPaths(before, after!)).toEqual(["pages.home.sections[1].title", "pages.home.sections[1].body"]);
    expect(summarizeChanges(before, after!)).toEqual(["Updated the about section on Home"]);
  });

  it("edits copy in place: title only, and the cta can be cleared", () => {
    const before = northsidePlan();
    const op: PlanEditOp = { op: "edit-copy", pageKey: "home", sectionIndex: 0, fields: { title: "Fixed today, riding tomorrow" } };
    const after = applyPlanEdit(before, op);
    expect(after!.pages[0]!.sections[0]!.title).toBe("Fixed today, riding tomorrow");
    expect(after!.pages[0]!.sections[0]!.body).toBe(before.pages[0]!.sections[0]!.body);
    expect(after!.pages[0]!.sections[0]!.cta).toBe(before.pages[0]!.sections[0]!.cta);
    expect(isEditInScope(op, before, after!)).toBe(true);
    expect(summarizeChanges(before, after!)).toEqual(["Updated the hero section on Home"]);

    const clear = applyPlanEdit(before, { op: "edit-copy", pageKey: "home", sectionIndex: 0, fields: { cta: null } });
    expect(clear!.pages[0]!.sections[0]!.cta).toBeNull();
  });

  it("adds a section at an index and appends when no index is given", () => {
    const before = northsidePlan();
    const faq: PlanSection = { type: "faq", title: "Questions", body: "Common questions.", items: [{ title: "Do you take walk-ins?", text: "Yes, every morning.", price: null, imageQuery: null }], cta: null, imageQuery: null };
    const inserted = applyPlanEdit(before, { op: "add-section", pageKey: "about", sectionIndex: 1, section: faq });
    expect(inserted!.pages[1]!.sections).toHaveLength(3);
    expect(inserted!.pages[1]!.sections[1]!.type).toBe("faq");
    expect(inserted!.pages[1]!.sections[0]).toEqual(before.pages[1]!.sections[0]);
    expect(inserted!.pages[1]!.sections[2]).toEqual(before.pages[1]!.sections[1]);
    expect(isEditInScope({ op: "add-section", pageKey: "about", sectionIndex: 1, section: faq }, before, inserted!)).toBe(true);
    expect(summarizeChanges(before, inserted!)).toEqual(["Added a faq section to About"]);

    const appended = applyPlanEdit(before, { op: "add-section", pageKey: "contact", sectionIndex: null, section: faq });
    expect(appended!.pages[3]!.sections).toHaveLength(3);
    expect(appended!.pages[3]!.sections[2]!.type).toBe("faq");
  });

  it("removes one section and nothing else", () => {
    const before = northsidePlan();
    const op: PlanEditOp = { op: "remove-section", pageKey: "home", sectionIndex: 8 };
    const after = applyPlanEdit(before, op);
    expect(after!.pages[0]!.sections).toHaveLength(8);
    expect(after!.pages[0]!.sections.map((s) => s.type)).not.toContain("cta");
    expect(isEditInScope(op, before, after!)).toBe(true);
    expect(summarizeChanges(before, after!)).toEqual(["Removed the cta section from Home"]);
  });

  it("sets design fields and the accent, and reports them in plain words", () => {
    const before = northsidePlan();
    const op: PlanEditOp = { op: "set-design", design: { motion: "expressive" }, accent: "amber" };
    const after = applyPlanEdit(before, op);
    expect(after!.design.motion).toBe("expressive");
    expect(after!.accent).toBe("amber");
    expect(after!.pages).toEqual(before.pages);
    expect(isEditInScope(op, before, after!)).toBe(true);
    expect(summarizeChanges(before, after!)).toEqual(["Changed the accent colour to amber", "Changed motion to expressive"]);
  });

  it("returns null for an unknown page, an out-of-range index, or a section that does not clean", () => {
    const before = northsidePlan();
    expect(applyPlanEdit(before, { op: "replace-section", pageKey: "nope", sectionIndex: 0, section: heroSection })).toBeNull();
    expect(applyPlanEdit(before, { op: "replace-section", pageKey: "home", sectionIndex: 99, section: heroSection })).toBeNull();
    expect(applyPlanEdit(before, { op: "remove-section", pageKey: "home", sectionIndex: 99 })).toBeNull();
    expect(applyPlanEdit(before, { op: "add-section", pageKey: "home", sectionIndex: 99, section: servicesSection })).toBeNull();
  });

  it("does not mutate the input plan", () => {
    const before = northsidePlan();
    const snapshot = JSON.stringify(before);
    applyPlanEdit(before, { op: "edit-copy", pageKey: "home", sectionIndex: 0, fields: { title: "Changed" } });
    expect(JSON.stringify(before)).toBe(snapshot);
  });
});

describe("isEditInScope — the guard", () => {
  it("rejects a merged plan that changed a section the op did not target", () => {
    const before = northsidePlan();
    const op: PlanEditOp = { op: "edit-copy", pageKey: "home", sectionIndex: 0, fields: { title: "New headline" } };
    const after = applyPlanEdit(before, op)!;
    // A second, unasked change smuggled into the merged plan.
    after.pages[0]!.sections[1]!.title = "Also changed";
    expect(isEditInScope(op, before, after)).toBe(false);
    expect(changedPaths(before, after)).toContain("pages.home.sections[1].title");
  });

  it("rejects a remove that deletes a whole page (last section of a one-section page)", () => {
    // The fixture's inner pages each carry two sections since
    // 2026-12-01, so the one-section page is built inline here.
    const before = cleanPlan({
      ...northsidePlan(),
      pages: northsidePlan().pages.map((p) => (p.key === "contact" ? { ...p, sections: p.sections.slice(0, 1) } : p)),
    })!;
    const op: PlanEditOp = { op: "remove-section", pageKey: "contact", sectionIndex: 0 };
    const after = applyPlanEdit(before, op)!;
    expect(after.pages.find((p) => p.key === "contact")).toBeUndefined();
    expect(isEditInScope(op, before, after)).toBe(false);
  });

  it("rejects a design edit that also rewrote a section", () => {
    const before = northsidePlan();
    const op: PlanEditOp = { op: "set-design", design: { motion: "none" } };
    const after = applyPlanEdit(before, op)!;
    after.pages[0]!.sections[0]!.title = "Smuggled";
    expect(isEditInScope(op, before, after)).toBe(false);
  });

  it("rejects a design edit that changed a design field it did not name", () => {
    const before = northsidePlan();
    const op: PlanEditOp = { op: "set-design", design: { motion: "none" } };
    const after = applyPlanEdit(before, op)!;
    after.design.palette = "light";
    expect(isEditInScope(op, before, after)).toBe(false);
  });

  it("accepts a no-op merge: the same plan is in scope", () => {
    const before = northsidePlan();
    const op: PlanEditOp = { op: "edit-copy", pageKey: "home", sectionIndex: 0, fields: { title: before.pages[0]!.sections[0]!.title } };
    const after = applyPlanEdit(before, op)!;
    expect(isEditInScope(op, before, after)).toBe(true);
    expect(changedPaths(before, after)).toEqual([]);
    expect(summarizeChanges(before, after)).toEqual([]);
  });
});

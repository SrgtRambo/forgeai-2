import { afterEach, describe, expect, it } from "vitest";

import { PREVIEW_DRAFT_KEY, readPreviewDraft, savePreviewDraft } from "@/lib/preview-draft";
import { cleanPlan } from "@/lib/site-plan";
import { emptyRequest } from "@/lib/website-request";

function demoPlan(businessName = "Northside Bike Works") {
  const request = { ...emptyRequest(), name: businessName };
  return cleanPlan({
    businessName,
    request,
    pages: [{
      key: "home",
      label: "Home",
      sections: [{ type: "hero", title: "Repairs", body: "We fix bikes.", items: [], cta: null }],
    }],
  })!;
}

afterEach(() => {
  sessionStorage.clear();
  localStorage.clear();
});

describe("preview draft handoff", () => {
  it("round-trips the draft through storage", () => {
    const plan = demoPlan();

    expect(savePreviewDraft(plan)).toBe(true);
    expect(readPreviewDraft()?.businessName).toBe("Northside Bike Works");
  });

  it("prefers the sessionStorage copy over localStorage", () => {
    savePreviewDraft(demoPlan("Other Shop"));
    sessionStorage.setItem(PREVIEW_DRAFT_KEY, JSON.stringify({ plan: demoPlan(), savedAt: Date.now() }));

    expect(readPreviewDraft()?.businessName).toBe("Northside Bike Works");
  });

  it("falls back to localStorage when sessionStorage is empty", () => {
    savePreviewDraft(demoPlan());
    sessionStorage.clear();

    expect(readPreviewDraft()?.businessName).toBe("Northside Bike Works");
  });

  it("returns null for a missing or invalid draft", () => {
    expect(readPreviewDraft()).toBeNull();

    sessionStorage.setItem(PREVIEW_DRAFT_KEY, "not json");
    localStorage.setItem(PREVIEW_DRAFT_KEY, JSON.stringify({ plan: { nope: true } }));

    expect(readPreviewDraft()).toBeNull();
  });
});

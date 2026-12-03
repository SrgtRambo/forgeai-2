import { describe, expect, it } from "vitest";
import { CATEGORIES } from "../components/studio/category-dashboard";

// The four product categories ChatGPT built (software, spreadsheet, social,
// work management) must actually be open in the Studio — not "Coming later".
// This pins the dashboard state after the Platform Next port.

describe("studio categories", () => {
  it("offers all six categories", () => {
    expect(CATEGORIES.map((c) => c.id).sort()).toEqual([
      "dashboards",
      "social",
      "software",
      "spreadsheet",
      "website",
      "workflow",
    ]);
  });

  it("marks every category available", () => {
    for (const category of CATEGORIES) {
      expect(category.available).toBe(true);
    }
  });

  it("renamed the dashboard product to Work Management Systems", () => {
    const dashboards = CATEGORIES.find((c) => c.id === "dashboards");
    expect(dashboards?.name).toBe("Work Management Systems");
    expect(dashboards?.text).toContain("Team workspaces");
  });
});

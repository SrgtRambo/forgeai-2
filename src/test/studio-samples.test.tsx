import { fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";

import { ProductBuilder } from "@/components/studio/product-builder";
import { WorkflowBuilder } from "@/components/studio/workflow-builder";
import { PRODUCT_SAMPLES, mergeProductSample } from "@/lib/product-samples";
import {
  emptyWorkflow,
  mergeSampleWorkflow,
  sampleWorkflow,
  workflowProblems,
  WF_LIMITS,
  FAILURE_MODES,
  TRIGGER_KINDS,
  MAX_ITEMS,
  type WorkflowRequest,
} from "@/lib/workflow-spec";
import {
  COLOR_OPTIONS,
  FEATURE_OPTIONS,
  GOALS,
  PAGE_OPTIONS,
  PERSONALITIES,
  STYLE_OPTIONS,
  TEXT_LIMITS,
  emptyRequest,
  findClarifications,
  mergeSampleWebsite,
  sampleWebsiteRequest,
} from "@/lib/website-request";

vi.mock("@/lib/backend", () => ({ backend: { auth: { getSession: vi.fn() } } }));
vi.mock("@tanstack/react-router", () => ({
  Link: ({ children }: { children: React.ReactNode }) => <a>{children}</a>,
}));
vi.mock("@/components/studio/profile-prefill", () => ({
  ProfilePrefill: () => null,
  prefillWorkflow: vi.fn(),
}));
vi.mock("@/lib/api", () => ({ saveWorkflow: vi.fn(), saveProductProject: vi.fn(), listProjects: vi.fn(async () => []) }));
vi.mock("@/lib/product-artifacts", () => ({ downloadProduct: vi.fn() }));

describe("Website Builder sample", () => {
  it("fits every field definition", () => {
    const s = sampleWebsiteRequest();
    for (const k of [
      "name",
      "industry",
      "description",
      "audience",
      "references",
      "facts",
      "mustInclude",
      "mustAvoid",
    ] as const)
      expect([...s[k]].length).toBeLessThanOrEqual(TEXT_LIMITS[k]);
    expect(s.description.length).toBeGreaterThanOrEqual(10);
    expect(GOALS.some((g) => g.id === s.goal)).toBe(true);
    expect(s.pages.every((p) => PAGE_OPTIONS.some((o) => o.id === p))).toBe(true);
    expect(s.features.every((p) => FEATURE_OPTIONS.some((o) => o.id === p))).toBe(true);
    expect(s.personality.every((p) => (PERSONALITIES as readonly string[]).includes(p))).toBe(true);
    expect(STYLE_OPTIONS.some((o) => o.id === s.style)).toBe(true);
    expect(COLOR_OPTIONS.some((o) => o.id === s.accent)).toBe(true);
    expect(s.demoMode).toBe(false);
    expect(findClarifications(s)).toEqual([]);
  });
  it("merge keeps touched choices and typed text", () => {
    const r = { ...emptyRequest(), name: "Mine", features: ["gallery"] };
    const { next } = mergeSampleWebsite(r, new Set(["features"]));
    expect(next.name).toBe("Mine");
    expect(next.features).toEqual(["gallery"]);
    expect(next.industry).toBe("Bakery");
    expect(next.mustAvoid).toContain("opening hours");
    expect(next.mustAvoid).toContain("testimonials");
  });
});

describe("Workflow Automation sample", () => {
  it("fills every step validly", () => {
    const s = sampleWorkflow();
    s.trigger.projectId = "site-demo";
    expect(workflowProblems(s)).toEqual([]);
    expect(s.name.length).toBeLessThanOrEqual(WF_LIMITS.name);
    expect(s.purpose.length).toBeLessThanOrEqual(WF_LIMITS.purpose);
    expect(s.context.length).toBeLessThanOrEqual(WF_LIMITS.context);
    expect(
      TRIGGER_KINDS.some((k) => k.id === s.trigger.kind) && s.trigger.detail.trim(),
    ).toBeTruthy();
    expect(s.conditions.length).toBeGreaterThan(0);
    expect(s.actions.length).toBeLessThanOrEqual(MAX_ITEMS);
    const ids = new Set(s.actions.map((a) => a.id));
    for (const a of s.actions) {
      expect(FAILURE_MODES.some((f) => f.id === a.onFailure)).toBe(true);
      expect(a.dependsOn.every((d) => ids.has(d) && d !== a.id)).toBe(true);
      expect(a.name && a.type && Object.keys(a.config).length > 0).toBeTruthy();
    }
    expect(s.fallback && s.idempotency && s.owner).toBeTruthy();
  });
  it("merge preserves entered answers", () => {
    const base = emptyWorkflow();
    const r: WorkflowRequest = {
      ...base,
      name: "Mine",
      actions: [{ ...base.actions[0]!, name: "My action" }],
    };
    const { next } = mergeSampleWorkflow(r, new Set());
    expect(next.name).toBe("Mine");
    expect(next.actions).toHaveLength(1);
    expect(next.actions[0]!.name).toBe("My action");
    expect(next.trigger.detail).toBeTruthy();
  });
  function renderWf(initial = emptyWorkflow()) {
    function H() {
      const [r, setR] = useState(initial);
      return (
        <WorkflowBuilder
          request={r}
          setRequest={setR}
          plan={null}
          setPlan={() => {}}
          savedId={null}
          onSaved={() => {}}
          onBack={() => {}}
        />
      );
    }
    return render(<H />);
  }
  it("button fills, Continue unlocks, entered name kept, editable", () => {
    renderWf({ ...emptyWorkflow(), name: "Keep me" });
    expect(screen.getByRole("button", { name: /Continue/ })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Fill sample answers" }));
    expect(screen.getByLabelText("Workflow name")).toHaveValue("Keep me");
    expect(screen.getByLabelText("Purpose")).toHaveValue(sampleWorkflow().purpose);
    expect(screen.getByRole("button", { name: /Continue/ })).toBeEnabled();
    fireEvent.change(screen.getByLabelText("Workflow name"), { target: { value: "Edited" } });
    expect(screen.getByLabelText("Workflow name")).toHaveValue("Edited");
  });
});

describe("Product builders", () => {
  for (const [kind, label] of [
    ["software", "Custom Business Software"],
    ["spreadsheet", "Spreadsheet Builder"],
    ["social", "Social Media Studio"],
    ["dashboards", "Work Management Systems"],
  ] as const) {
    it(`${label}: sample fits limits and fills all fields`, () => {
      const s = PRODUCT_SAMPLES[kind];
      expect(s.name.length).toBeGreaterThanOrEqual(2);
      expect(s.name.length).toBeLessThanOrEqual(100);
      expect(s.description.length).toBeGreaterThanOrEqual(20);
      expect(s.description.length).toBeLessThanOrEqual(2200);
      expect(s.audience.length).toBeLessThanOrEqual(500);
      expect(s.goals.length).toBeLessThanOrEqual(800);
      expect(s.constraints.length).toBeLessThanOrEqual(800);
      expect(Object.values(s).every((v) => v.trim())).toBe(true);
      render(<ProductBuilder kind={kind} onBack={() => {}} />);
      fireEvent.change(screen.getByLabelText("Business or product name"), {
        target: { value: "Mine" },
      });
      fireEvent.click(screen.getByRole("button", { name: "Fill sample answers" }));
      expect(screen.getByLabelText("Business or product name")).toHaveValue("Mine");
      expect((screen.getByLabelText(/Main goals/) as HTMLTextAreaElement).value).toBe(s.goals);
      expect((screen.getByLabelText(/Who will use this/) as HTMLInputElement).value).toBe(
        s.audience,
      );
      expect(
        (screen.getByLabelText(/Requirements and constraints/) as HTMLTextAreaElement).value,
      ).toBe(s.constraints);
      expect(
        mergeProductSample(kind, {
          name: "",
          description: "",
          audience: "",
          goals: "",
          constraints: "",
        }).filled,
      ).toBe(5);
    });
  }
});

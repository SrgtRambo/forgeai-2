import { describe, expect, it } from "vitest";
import { cleanWorkflow, cleanWorkflowPlan, compileWorkflow, emptyWorkflow, specFileName, workflowProblems } from "@/lib/workflow-spec";

const sample = () => ({
  ...emptyWorkflow(), name: "Repair booking follow-up", purpose: "Confirm every repair booking and reserve a mechanic slot.",
  triggers: [{ id: "t1", kind: "form", detail: "Website booking form submitted" }],
  actions: [
    { id: "a2", name: "Send confirmation email", system: "Gmail", detail: "Email drop-off time", dependsOn: ["a1"], onFailure: "retry", retries: 3 },
    { id: "a1", name: "Reserve calendar slot", system: "Google Calendar", detail: "Create event", dependsOn: [], onFailure: "stop", retries: 0 },
  ],
});

describe("workflow spec compiler", () => {
  it("is deterministic and orders steps by dependency", () => {
    const md = compileWorkflow(sample());
    expect(md).toBe(compileWorkflow(cleanWorkflow(JSON.parse(JSON.stringify(sample())))));
    expect(md.indexOf("Step 1: Reserve calendar slot")).toBeGreaterThan(0);
    expect(md).toContain("**Runs after:** Step 1");
    expect(md).toContain("not executable automation");
  });
  it("refuses dependency loops and missing parts", () => {
    const loop = sample();
    loop.actions[1]!.dependsOn = ["a2"];
    expect(workflowProblems(loop).some((p) => p.includes("loop"))).toBe(true);
    expect(workflowProblems(emptyWorkflow()).length).toBeGreaterThan(0);
  });
  it("reads back only workflow plans", () => {
    expect(cleanWorkflowPlan({ businessName: "x", pages: [] })).toBeNull();
    expect(specFileName("Repair Booking!")).toBe("repair-booking-workflow-spec.md");
  });
});

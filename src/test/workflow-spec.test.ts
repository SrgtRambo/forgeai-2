import { describe, expect, it } from "vitest";
import {
  cleanWorkflow,
  cleanWorkflowPlan,
  compileWorkflow,
  emptyWorkflow,
  sampleWorkflow,
  specFileName,
  workflowProblems,
} from "@/lib/workflow-spec";

const sample = () => {
  const s = sampleWorkflow();
  s.trigger.projectId = "site-demo";
  return s;
};

describe("workflow spec compiler", () => {
  it("is deterministic and orders steps by dependency", () => {
    const md = compileWorkflow(sample());
    expect(md).toBe(compileWorkflow(cleanWorkflow(JSON.parse(JSON.stringify(sample())))));
    expect(md.indexOf("Step 1: Reserve mechanic slot")).toBeGreaterThan(0);
    expect(md).toContain("**Runs after:** Step 1");
    expect(md).toContain("Runnable workflow.");
    expect(md).not.toContain("not executable automation");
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
  it("migrates an old spec-only plan into runnable terms", () => {
    const old = {
      name: "Old follow-up",
      purpose: "Confirm every booking.",
      triggers: [{ id: "t1", kind: "form", detail: "Booking form submitted" }],
      conditions: [
        {
          id: "c1",
          when: "The bike is an e-bike",
          then: "Use the e-bike mechanic",
          otherwise: "Use anyone",
        },
      ],
      actions: [
        {
          id: "a1",
          name: "Send confirmation",
          system: "Gmail",
          detail: "Email the customer",
          dependsOn: [],
          onFailure: "retry",
          retries: 2,
        },
        {
          id: "a2",
          name: "Book the slot",
          system: "Google Calendar",
          detail: "Create event",
          dependsOn: ["a1"],
          onFailure: "stop",
          retries: 0,
        },
      ],
      dependencies: [{ id: "d1", system: "Gmail", access: "Send as bookings@" }],
      alertWho: "Manager",
      timeoutMinutes: 15,
    };
    const cleaned = cleanWorkflow(old);
    expect(cleaned.trigger.kind).toBe("form");
    expect(cleaned.trigger.detail).toBe("Booking form submitted");
    expect(cleaned.conditions).toEqual([]);
    expect(cleaned.actions[0]!.type).toBe("send_email");
    expect(cleaned.actions[1]!.type).toBe("create_calendar_event");
    expect(cleaned.actions[1]!.dependsOn).toEqual(["a1"]);
    expect(cleaned.actions[0]!.name).toBe("Send confirmation");
    // The migrated actions have no inputs yet — the builder asks for them.
    expect(cleaned.actions[0]!.config).toEqual({});
  });
});

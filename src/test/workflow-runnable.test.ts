// Tests for the runnable-workflow compiler: a guided request must
// compile to the runner's exact schema or be rejected with
// plain-language errors; email/record triggers become manual with a
// note; template refs and conditions are checked against the
// trigger's real payload shape. The last block runs a generated
// workflow end to end through the real runner with a fake
// dispatcher — no real email, calendar event, or Slack message is
// ever delivered.
import { describe, expect, it } from "vitest";

import { compileRunnableWorkflow } from "@/lib/workflow-runnable";
import { cleanRunnableWorkflow, runWorkflow } from "@/lib/workflow-runner/runner";
import { emptyWorkflow, sampleWorkflow, type WorkflowRequest } from "@/lib/workflow-spec";

const base = (): WorkflowRequest => {
  const s = sampleWorkflow();
  s.trigger.projectId = "site-demo";
  return s;
};

const scheduleRequest = (): WorkflowRequest => {
  const r = emptyWorkflow();
  r.name = "Daily digest";
  r.purpose = "Send a daily summary to the owner.";
  r.trigger = { kind: "schedule", detail: "Every morning", intervalMinutes: 1440 };
  r.actions = [
    {
      id: "a1",
      name: "Send summary",
      type: "send_email",
      config: { to: "owner@example.com", subject: "Daily summary", text: "Here it is." },
      dependsOn: [],
      onFailure: "retry",
      retries: 2,
    },
  ];
  return r;
};

describe("compileRunnableWorkflow", () => {
  it("compiles the sample form workflow and the API validator accepts it", () => {
    const { workflow, errors, notes } = compileRunnableWorkflow(base());
    expect(errors).toEqual([]);
    expect(notes).toEqual([]);
    expect(workflow).not.toBeNull();
    expect(workflow!.trigger.kind).toBe("form");
    expect(workflow!.projectId).toBe("site-demo");
    expect(workflow!.trigger.config).toEqual({});
    expect(workflow!.conditions).toEqual([
      { field: "submission.message", op: "contains", value: "e-bike" },
    ]);
    expect(workflow!.actions.map((a) => a.type)).toEqual([
      "create_calendar_event",
      "send_email",
      "post_slack",
    ]);
    expect(workflow!.actions[1]!.config.to).toBe("{{payload.submission.email}}");
    const cleaned = cleanRunnableWorkflow({
      ...workflow,
      projectId: workflow!.projectId,
    });
    expect(cleaned.errors).toEqual([]);
    expect(cleaned.workflow).not.toBeNull();
  });

  it("turns email and record triggers into manual, with a plain note", () => {
    for (const kind of ["email", "record"] as const) {
      const r = base();
      r.trigger = { kind, detail: "A message arrives" };
      const { workflow, errors, notes } = compileRunnableWorkflow(r);
      expect(errors).toEqual([]);
      expect(workflow!.trigger.kind).toBe("manual");
      expect(notes.join(" ")).toMatch(/cannot fire in the cloud/);
      expect(notes.join(" ")).toMatch(/runs when a person starts it instead/);
    }
  });

  it("keeps schedule triggers but demands an interval and a plain-language timer note", () => {
    const noInterval = scheduleRequest();
    delete noInterval.trigger.intervalMinutes;
    expect(compileRunnableWorkflow(noInterval).errors.join(" ")).toMatch(/how often it runs/);
    const { workflow, errors, notes } = compileRunnableWorkflow(scheduleRequest());
    expect(errors).toEqual([]);
    expect(workflow!.trigger.config).toEqual({ intervalMinutes: 1440 });
    expect(notes.join(" ")).toMatch(/timer set up first/);
    expect(notes.join(" ")).not.toMatch(/CRON_SECRET|cron-job.org/);
  });

  it("rejects a form trigger with no site to watch", () => {
    const r = base();
    r.trigger.projectId = "";
    const { workflow, errors } = compileRunnableWorkflow(r);
    expect(workflow).toBeNull();
    expect(errors.join(" ")).toMatch(/needs the site \(project\) it watches/);
  });

  it("rejects actions outside the three real connector actions", () => {
    const r = base();
    r.actions[0]!.type = "update_spreadsheet";
    const { workflow, errors } = compileRunnableWorkflow(r);
    expect(workflow).toBeNull();
    expect(errors.join(" ")).toMatch(/needs a real action/);
  });

  it("rejects missing required inputs, bad literal emails, and bad literal dates", () => {
    const missing = base();
    missing.actions[1]!.config.subject = "";
    expect(compileRunnableWorkflow(missing).errors.join(" ")).toMatch(/needs subject filled in/);

    const badEmail = base();
    badEmail.actions[1]!.config.to = "not-an-email";
    expect(compileRunnableWorkflow(badEmail).errors.join(" ")).toMatch(/valid email address/);

    const badDate = base();
    badDate.actions[0]!.config.startIso = "next Tuesday";
    expect(compileRunnableWorkflow(badDate).errors.join(" ")).toMatch(/real date-time for Starts/);

    const backwards = base();
    backwards.actions[0]!.config.startIso = "2026-12-10T10:00:00";
    backwards.actions[0]!.config.endIso = "2026-12-10T09:00:00";
    expect(compileRunnableWorkflow(backwards).errors.join(" ")).toMatch(/ends before it starts/);
  });

  it("checks template refs against the trigger's payload shape", () => {
    const unknownField = base();
    unknownField.actions[1]!.config.to = "{{payload.submission.nickname}}";
    expect(compileRunnableWorkflow(unknownField).errors.join(" ")).toMatch(
      /never carries that field/,
    );

    const scheduleRef = scheduleRequest();
    scheduleRef.actions[0]!.config.to = "{{payload.submission.email}}";
    expect(compileRunnableWorkflow(scheduleRef).errors.join(" ")).toMatch(
      /never carries that field/,
    );

    const scheduleOk = scheduleRequest();
    scheduleOk.actions[0]!.config.text = "Daily check at {{payload.triggeredAt}}";
    expect(compileRunnableWorkflow(scheduleOk).errors).toEqual([]);

    const manualRef = base();
    manualRef.trigger = { kind: "manual", detail: "Run by hand" };
    manualRef.actions[1]!.config.to = "{{payload.customerEmail}}";
    expect(compileRunnableWorkflow(manualRef).errors).toEqual([]);
  });

  it("rejects conditions on fields the trigger never carries", () => {
    const r = base();
    r.conditions = [{ id: "c1", field: "submission.nickname", op: "contains", value: "x" }];
    expect(compileRunnableWorkflow(r).errors.join(" ")).toMatch(/never carries that field/);

    const badOp = base();
    badOp.conditions = [{ id: "c1", field: "submission.email", op: "matches", value: "x" }];
    expect(compileRunnableWorkflow(badOp).errors.join(" ")).toMatch(/valid comparison/);

    const noValue = base();
    noValue.conditions = [{ id: "c1", field: "submission.email", op: "equals", value: "" }];
    expect(compileRunnableWorkflow(noValue).errors.join(" ")).toMatch(/needs a value/);
  });

  it("normalises a payload.-prefixed condition field and notes it — it never silently never-matches", () => {
    const r = base();
    r.conditions = [{ id: "c1", field: "payload.submission.email", op: "contains", value: "example.com" }];
    const { workflow, errors, notes } = compileRunnableWorkflow(r);
    expect(errors).toEqual([]);
    expect(workflow!.conditions).toEqual([
      { field: "submission.email", op: "contains", value: "example.com" },
    ]);
    expect(notes.join(" ")).toMatch(/saved as "submission\.email"/);

    const bad = base();
    bad.conditions = [{ id: "c1", field: "payload.submission.nickname", op: "contains", value: "x" }];
    expect(compileRunnableWorkflow(bad).errors.join(" ")).toMatch(/never carries that field/);

    const scheduled = scheduleRequest();
    scheduled.conditions = [{ id: "c1", field: "payload.triggeredAt", op: "exists", value: "" }];
    const compiled = compileRunnableWorkflow(scheduled);
    expect(compiled.errors).toEqual([]);
    expect(compiled.workflow!.conditions).toEqual([{ field: "triggeredAt", op: "exists" }]);
  });

  it("rejects dependency loops", () => {
    const r = base();
    r.actions[0]!.dependsOn = ["a2"];
    r.actions[1]!.dependsOn = ["a1"];
    expect(compileRunnableWorkflow(r).errors.join(" ")).toMatch(/loop/);
  });

  it("rejects a workflow with no name and no actions", () => {
    const r = emptyWorkflow();
    const { workflow, errors } = compileRunnableWorkflow(r);
    expect(workflow).toBeNull();
    expect(errors.join(" ")).toMatch(/Give the workflow a name/);
    expect(errors.join(" ")).toMatch(/Add at least one action/);
  });
});

describe("generated workflow, end to end through the real runner", () => {
  const fakeDispatch = () => {
    const calls: { connector: string; action: string; input: Record<string, unknown> }[] = [];
    const dispatch = async (
      action: {
        connector: "gmail" | "google_calendar" | "slack";
        action: "send_email" | "create_event" | "post_message";
        input: Record<string, unknown>;
      },
      ctx: { ownerUserId: string; idempotencyKey: string },
    ) => {
      calls.push({ connector: action.connector, action: action.action, input: action.input });
      return { ok: true as const, providerId: `provider-${calls.length}` };
    };
    return { calls, dispatch };
  };

  it("runs a generated manual workflow: templates resolve, steps succeed, run log is honest", async () => {
    const request: WorkflowRequest = {
      ...emptyWorkflow(),
      name: "Thank new visitors",
      purpose: "Reply to every new enquiry within minutes.",
      trigger: { kind: "manual", detail: "Run by hand" },
      conditions: [],
      actions: [
        {
          id: "a1",
          name: "Send thank-you",
          type: "send_email",
          config: { to: "ana@example.com", subject: "Welcome", text: "Thanks for visiting." },
          dependsOn: [],
          onFailure: "retry",
          retries: 2,
        },
        {
          id: "a2",
          name: "Tell the team",
          type: "post_slack",
          config: { text: "New enquiry from ana@example.com" },
          dependsOn: ["a1"],
          onFailure: "skip",
          retries: 0,
        },
      ],
    };
    const { workflow, errors } = compileRunnableWorkflow(request);
    expect(errors).toEqual([]);
    const cleaned = cleanRunnableWorkflow(workflow);
    expect(cleaned.errors).toEqual([]);
    const { calls, dispatch } = fakeDispatch();
    const run = await runWorkflow(
      { ...cleaned.workflow!, id: "wf-test", ownerUserId: "owner-1" },
      {},
      { dispatch, runId: "run-test-1" },
    );
    expect(run.status).toBe("succeeded");
    expect(run.steps.map((s) => s.status)).toEqual(["succeeded", "succeeded"]);
    expect(run.steps[0]!.providerId).toBe("provider-1");
    expect(run.needsAttention).toBe(false);
    expect(calls).toHaveLength(2);
    expect(calls[0]!.action).toBe("send_email");
    expect(calls[1]!.action).toBe("post_message");
    expect(calls[0]!.input).toEqual({
      to: "ana@example.com",
      subject: "Welcome",
      text: "Thanks for visiting.",
    });
  });

  it("records a skipped run — never succeeded — when the conditions do not pass", async () => {
    const { workflow, errors } = compileRunnableWorkflow({
      ...base(),
      conditions: [{ id: "c1", field: "submission.email", op: "contains", value: "example.com" }],
    });
    expect(errors).toEqual([]);
    const cleaned = cleanRunnableWorkflow(workflow);
    expect(cleaned.errors).toEqual([]);
    const { dispatch } = fakeDispatch();
    const run = await runWorkflow(
      { ...cleaned.workflow!, id: "wf-test", ownerUserId: "owner-1" },
      { submission: { email: "someone@other.org" }, projectId: "site-demo" },
      { dispatch, runId: "run-test-2" },
    );
    expect(run.status).toBe("skipped");
    expect(run.steps).toEqual([]);
    expect(run.note).toMatch(/conditions not met/);
  });
});

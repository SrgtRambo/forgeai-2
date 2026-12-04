// Tests for the cloud workflow runner engine (src/lib/workflow-runner/runner.ts).
// Pure engine + a fake dispatcher — no database, no network, no connectors.
import { describe, expect, it } from "vitest";
import {
  cleanRunnableWorkflow,
  evaluateCondition,
  interpolateTemplates,
  orderActions,
  runWorkflow,
  triggerRunnability,
  type DispatchConnectorAction,
} from "../lib/workflow-runner/runner";
import type { RunnableWorkflow } from "../lib/workflow-runner/types";

const baseWorkflow = (over: Partial<RunnableWorkflow> = {}): RunnableWorkflow => ({
  id: "wf-1",
  ownerUserId: "owner-1",
  projectId: "proj-1",
  name: "New submission",
  enabled: true,
  trigger: { kind: "form", config: {} },
  conditions: [],
  actions: [
    {
      id: "a1",
      type: "send_email",
      config: { to: "owner@example.com", subject: "New message from {{payload.submission.name}}", text: "{{payload.submission.message}}" },
      dependsOn: [],
      onFailure: "retry",
      retries: 2,
    },
  ],
  timeoutMinutes: 15,
  ...over,
});

const payload = {
  submission: { id: "sub-1", name: "Ana Ruiz", email: "ana@example.com", message: "Hello!" },
  projectId: "proj-1",
};

function okDispatch(providerId = "msg-1"): { dispatch: DispatchConnectorAction; calls: Array<{ action: unknown; ctx: unknown }> } {
  const calls: Array<{ action: unknown; ctx: unknown }> = [];
  const dispatch: DispatchConnectorAction = async (action, ctx) => {
    calls.push({ action, ctx });
    return { ok: true, providerId };
  };
  return { dispatch, calls };
}

describe("evaluateCondition", () => {
  it("equals / contains / greater_than / less_than / exists", () => {
    const p = { submission: { name: "Ana", age: 30, note: "hello world" } };
    expect(evaluateCondition({ field: "submission.name", op: "equals", value: "Ana" }, p)).toBe(true);
    expect(evaluateCondition({ field: "submission.name", op: "equals", value: "Bob" }, p)).toBe(false);
    expect(evaluateCondition({ field: "submission.note", op: "contains", value: "world" }, p)).toBe(true);
    expect(evaluateCondition({ field: "submission.age", op: "greater_than", value: "18" }, p)).toBe(true);
    expect(evaluateCondition({ field: "submission.age", op: "less_than", value: "18" }, p)).toBe(false);
    expect(evaluateCondition({ field: "submission.email", op: "exists" }, p)).toBe(false);
    expect(evaluateCondition({ field: "submission.name", op: "exists" }, p)).toBe(true);
    expect(evaluateCondition({ field: "submission.age", op: "greater_than", value: "abc" }, p)).toBe(false);
  });

  it("accepts a payload.-prefixed field — it reads the bare field, never silently never-matches", () => {
    const p = { submission: { name: "Ana", age: 30 } };
    expect(evaluateCondition({ field: "payload.submission.name", op: "equals", value: "Ana" }, p)).toBe(true);
    expect(evaluateCondition({ field: "payload.submission.name", op: "equals", value: "Bob" }, p)).toBe(false);
    expect(evaluateCondition({ field: "payload.submission.age", op: "greater_than", value: "18" }, p)).toBe(true);
    expect(evaluateCondition({ field: "payload.submission.email", op: "exists" }, p)).toBe(false);
  });

  it("the exact field wins: a payload genuinely nested under payload still reads", () => {
    const p = { payload: { urgency: "low" }, urgency: "high" };
    expect(evaluateCondition({ field: "payload.urgency", op: "equals", value: "low" }, p)).toBe(true);
    expect(evaluateCondition({ field: "payload.urgency", op: "equals", value: "high" }, p)).toBe(false);
  });
});

describe("interpolateTemplates", () => {
  it("fills {{payload.field}} dot paths and empties unknown fields", () => {
    expect(
      interpolateTemplates(
        { to: "{{payload.submission.email}}", text: "Hi {{payload.submission.name}}, {{payload.missing}}!" },
        payload,
      ),
    ).toEqual({ to: "ana@example.com", text: "Hi Ana Ruiz, !" });
    expect(interpolateTemplates(["{{payload.submission.id}}"], payload)).toEqual(["sub-1"]);
    expect(interpolateTemplates(42, payload)).toBe(42);
  });
});

describe("orderActions", () => {
  it("runs dependencies first, keeps the given order otherwise, flags cycles", () => {
    const a = { id: "a", type: "send_email" as const, config: {}, dependsOn: [], onFailure: "retry" as const, retries: 0 };
    const b = { ...a, id: "b", dependsOn: ["a"] };
    const c = { ...a, id: "c", dependsOn: ["b"] };
    expect(orderActions([c, b, a]).list.map((x) => x.id)).toEqual(["a", "b", "c"]);
    expect(orderActions([a, b, c]).cycle).toBe(false);
    const cyclic = { ...a, id: "x", dependsOn: ["y"] };
    const cyclic2 = { ...a, id: "y", dependsOn: ["x"] };
    expect(orderActions([cyclic, cyclic2]).cycle).toBe(true);
  });
});

describe("runWorkflow", () => {
  it("succeeds, interpolates templates, and uses run:<runId>:<actionId> idempotency keys", async () => {
    const { dispatch, calls } = okDispatch("gmail-9");
    const run = await runWorkflow(baseWorkflow(), payload, { dispatch, runId: "run-1" });
    expect(run.status).toBe("succeeded");
    expect(run.id).toBe("run-1");
    expect(run.steps).toEqual([{ actionId: "a1", status: "succeeded", providerId: "gmail-9", attempts: 1 }]);
    const call = calls[0]! as { action: { connector: string; action: string; input: Record<string, unknown> }; ctx: { idempotencyKey: string; ownerUserId: string } };
    expect(call.action).toEqual({
      connector: "gmail",
      action: "send_email",
      input: { to: "owner@example.com", subject: "New message from Ana Ruiz", text: "Hello!" },
    });
    expect(call.ctx.idempotencyKey).toBe("run:run-1:a1");
    expect(call.ctx.ownerUserId).toBe("owner-1");
    expect(run.needsAttention).toBe(false);
  });

  it("maps calendar and slack actions onto the dispatcher", async () => {
    const { dispatch, calls } = okDispatch();
    const wf = baseWorkflow({
      actions: [
        { id: "c1", type: "create_calendar_event", config: { summary: "Call {{payload.submission.name}}", startIso: "2026-12-12T10:00:00", endIso: "2026-12-12T11:00:00" }, dependsOn: [], onFailure: "stop", retries: 0 },
        { id: "s1", type: "post_slack", config: { channel: "#leads", text: "New lead" }, dependsOn: ["c1"], onFailure: "stop", retries: 0 },
      ],
    });
    const run = await runWorkflow(wf, payload, { dispatch, runId: "run-2" });
    expect(run.status).toBe("succeeded");
    expect((calls[0]! as { action: { connector: string; action: string } }).action).toEqual({
      connector: "google_calendar",
      action: "create_event",
      input: { summary: "Call Ana Ruiz", startIso: "2026-12-12T10:00:00", endIso: "2026-12-12T11:00:00" },
    });
    expect((calls[1] as { action: { connector: string; action: string } }).action.connector).toBe("slack");
    expect(run.steps.map((s) => s.actionId)).toEqual(["c1", "s1"]);
  });

  it("records the Slack delivery path on the step when the dispatcher names it (R40)", async () => {
    const calls: Array<{ action: unknown; ctx: unknown }> = [];
    const dispatch: DispatchConnectorAction = async (action, ctx) => {
      calls.push({ action, ctx });
      return { ok: true, providerId: "1.2", via: "webhook" };
    };
    const wf = baseWorkflow({
      actions: [
        { id: "s1", type: "post_slack", config: { channel: "#leads", text: "New lead" }, dependsOn: [], onFailure: "stop", retries: 0 },
      ],
    });
    const run = await runWorkflow(wf, payload, { dispatch, runId: "run-via" });
    expect(run.status).toBe("succeeded");
    expect(run.steps).toEqual([{ actionId: "s1", status: "succeeded", providerId: "1.2", via: "webhook", attempts: 1 }]);
  });

  it("records a conditions failure as skipped — never succeeded, no dispatch", async () => {
    const { dispatch, calls } = okDispatch();
    const wf = baseWorkflow({
      conditions: [{ field: "submission.type", op: "equals", value: "booking" }],
    });
    const run = await runWorkflow(wf, payload, { dispatch, runId: "run-3" });
    expect(run.status).toBe("skipped");
    expect(run.steps).toEqual([]);
    expect(calls).toHaveLength(0);
    expect(run.note).toMatch(/conditions not met/);
  });

  it("retries up to N times with the same idempotency key, then stops the run", async () => {
    const keys: string[] = [];
    let attempts = 0;
    const dispatch: DispatchConnectorAction = async (_a, ctx) => {
      keys.push(ctx.idempotencyKey);
      attempts++;
      return { ok: false, error: "Gmail down" };
    };
    const wf = baseWorkflow({
      actions: [
        { id: "a1", type: "send_email", config: { to: "owner@example.com", subject: "Hi", text: "Hello" }, dependsOn: [], onFailure: "retry", retries: 2 },
        { id: "a2", type: "post_slack", config: { text: "Ping" }, dependsOn: [], onFailure: "stop", retries: 0 },
      ],
    });
    const run = await runWorkflow(wf, payload, { dispatch, runId: "run-4" });
    expect(attempts).toBe(3);
    expect(new Set(keys).size).toBe(1);
    expect(keys[0]!).toBe("run:run-4:a1");
    expect(run.status).toBe("failed");
    expect(run.steps[0]!).toMatchObject({ actionId: "a1", status: "failed", attempts: 3, error: "Gmail down" });
    // Retry-exhausted stops the run: the second action never attempted.
    expect(run.steps[1]!).toMatchObject({ actionId: "a2", status: "skipped", attempts: 0 });
  });

  it("skip continues past a failure and skips only its dependents", async () => {
    const dispatch: DispatchConnectorAction = async (action) =>
      action.action === "send_email" ? { ok: false, error: "nope" } : { ok: true, providerId: "s-1" };
    const wf = baseWorkflow({
      actions: [
        { id: "a1", type: "send_email", config: { to: "owner@example.com", subject: "Hi", text: "Hello" }, dependsOn: [], onFailure: "skip", retries: 0 },
        { id: "a2", type: "post_slack", config: { text: "Ping" }, dependsOn: ["a1"], onFailure: "stop", retries: 0 },
        { id: "a3", type: "post_slack", config: { text: "Ping" }, dependsOn: [], onFailure: "stop", retries: 0 },
      ],
    });
    const run = await runWorkflow(wf, payload, { dispatch, runId: "run-5" });
    expect(run.status).toBe("partial");
    expect(run.steps).toMatchObject([
      { actionId: "a1", status: "failed", attempts: 1 },
      { actionId: "a2", status: "skipped", attempts: 0 },
      { actionId: "a3", status: "succeeded", attempts: 1 },
    ]);
  });

  it("stop halts immediately; manual marks the run as needing attention", async () => {
    const fail: DispatchConnectorAction = async () => ({ ok: false, error: "boom" });
    const stopWf = baseWorkflow({
      actions: [
        { id: "a1", type: "send_email", config: { to: "owner@example.com", subject: "Hi", text: "Hello" }, dependsOn: [], onFailure: "stop", retries: 0 },
        { id: "a2", type: "post_slack", config: { text: "Ping" }, dependsOn: [], onFailure: "stop", retries: 0 },
      ],
    });
    const stopped = await runWorkflow(stopWf, payload, { dispatch: fail, runId: "run-6" });
    expect(stopped.status).toBe("failed");
    expect(stopped.needsAttention).toBe(false);
    expect(stopped.steps[1]!).toMatchObject({ status: "skipped", attempts: 0 });

    const manualWf = baseWorkflow({
      actions: [
        { id: "a1", type: "send_email", config: { to: "owner@example.com", subject: "Hi", text: "Hello" }, dependsOn: [], onFailure: "manual", retries: 0 },
        { id: "a2", type: "post_slack", config: { text: "Ping" }, dependsOn: [], onFailure: "stop", retries: 0 },
      ],
    });
    const manual = await runWorkflow(manualWf, payload, { dispatch: fail, runId: "run-7" });
    expect(manual.status).toBe("failed");
    expect(manual.needsAttention).toBe(true);
    expect(manual.note).toMatch(/Needs attention/);
    expect(manual.steps[1]!).toMatchObject({ status: "skipped", attempts: 0 });
  });

  it("enforces timeoutMinutes and never records a timed-out run as succeeded", async () => {
    let nowMs = Date.parse("2026-12-03T12:00:00.000Z");
    const now = () => new Date(nowMs);
    const dispatch: DispatchConnectorAction = async () => {
      nowMs += 2 * 60 * 1000; // each call burns 2 minutes
      return { ok: true, providerId: "x" };
    };
    const wf = baseWorkflow({
      timeoutMinutes: 1,
      actions: [
        { id: "a1", type: "send_email", config: { to: "owner@example.com", subject: "Hi", text: "Hello" }, dependsOn: [], onFailure: "stop", retries: 0 },
        { id: "a2", type: "post_slack", config: { text: "Ping" }, dependsOn: [], onFailure: "stop", retries: 0 },
      ],
    });
    const run = await runWorkflow(wf, payload, { dispatch, now, runId: "run-8" });
    expect(run.status).toBe("partial");
    expect(run.steps[0]!.status).toBe("succeeded");
    expect(run.steps[1]!.status).toBe("failed");
    expect(run.steps[1]!.error).toMatch(/Timed out/);
    expect(run.note).toMatch(/time limit/);
  });

  it("a run with no actions is failed, not succeeded", async () => {
    const { dispatch } = okDispatch();
    const run = await runWorkflow(baseWorkflow({ actions: [] }), payload, { dispatch, runId: "run-9" });
    expect(run.status).toBe("failed");
    expect(run.steps).toEqual([]);
  });

  it("a notConnected dispatcher answer is recorded as a failure with that reason", async () => {
    const dispatch: DispatchConnectorAction = async () => ({
      ok: false,
      error: "Gmail is not connected.",
      notConnected: true,
    });
    const run = await runWorkflow(baseWorkflow(), payload, { dispatch, runId: "run-10" });
    expect(run.status).toBe("failed");
    expect(run.steps[0]!.error).toMatch(/Not connected/);
  });

  it("a payload.-prefixed condition that matches runs — it is not silently skipped", async () => {
    const { dispatch, calls } = okDispatch();
    const wf = baseWorkflow({
      conditions: [{ field: "payload.submission.name", op: "equals", value: "Ana Ruiz" }],
    });
    const run = await runWorkflow(wf, payload, { dispatch, runId: "run-11" });
    expect(run.status).toBe("succeeded");
    expect(calls).toHaveLength(1);
  });
});

describe("runWorkflow template validation (R5)", () => {
  it("a send_email whose To template has no value fails before dispatch — no email is sent", async () => {
    const { dispatch, calls } = okDispatch();
    const wf = baseWorkflow({
      actions: [
        {
          id: "a1",
          type: "send_email",
          config: { to: "{{payload.missingEmail}}", subject: "Hi", text: "Hello" },
          dependsOn: [],
          onFailure: "stop",
          retries: 2,
        },
      ],
    });
    const run = await runWorkflow(wf, payload, { dispatch, runId: "run-r5-1" });
    expect(run.status).toBe("failed");
    expect(run.steps).toEqual([
      {
        actionId: "a1",
        status: "failed",
        error: 'Template {{payload.missingEmail}} has no value in this run\'s payload — "To" is empty, so the email was not sent.',
        attempts: 0,
      },
    ]);
    expect(calls).toHaveLength(0);
  });

  it("the same guard covers calendar events and Slack messages", async () => {
    const { dispatch, calls } = okDispatch();
    const calendar = baseWorkflow({
      actions: [
        {
          id: "c1",
          type: "create_calendar_event",
          config: { summary: "Call", startIso: "{{payload.missingDate}}", endIso: "2026-12-12T11:00:00" },
          dependsOn: [],
          onFailure: "stop",
          retries: 0,
        },
      ],
    });
    const calRun = await runWorkflow(calendar, payload, { dispatch, runId: "run-r5-2" });
    expect(calRun.status).toBe("failed");
    expect(calRun.steps[0]!.error).toMatch(/{{payload\.missingDate}} has no value/);
    expect(calRun.steps[0]!.error).toMatch(/"Starts" is empty/);
    expect(calRun.steps[0]!.attempts).toBe(0);

    const slack = baseWorkflow({
      actions: [
        { id: "s1", type: "post_slack", config: { text: "{{payload.missing}}" }, dependsOn: [], onFailure: "stop", retries: 0 },
      ],
    });
    const slackRun = await runWorkflow(slack, payload, { dispatch, runId: "run-r5-3" });
    expect(slackRun.status).toBe("failed");
    expect(slackRun.steps[0]!.error).toMatch(/{{payload\.missing}} has no value/);
    expect(slackRun.steps[0]!.error).toMatch(/Slack message was not posted/);
    expect(calls).toHaveLength(0);
  });

  it("a required input that is empty with no template also fails, naming the input", async () => {
    const { dispatch, calls } = okDispatch();
    const wf = baseWorkflow({
      actions: [
        { id: "a1", type: "send_email", config: { to: "", subject: "Hi", text: "Hello" }, dependsOn: [], onFailure: "stop", retries: 0 },
      ],
    });
    const run = await runWorkflow(wf, payload, { dispatch, runId: "run-r5-4" });
    expect(run.status).toBe("failed");
    expect(run.steps[0]!.error).toBe('"To" is empty, so the email was not sent.');
    expect(calls).toHaveLength(0);
  });

  it("a validation failure with onFailure skip lets the next action run — the run is partial, never succeeded", async () => {
    const { dispatch, calls } = okDispatch();
    const wf = baseWorkflow({
      actions: [
        {
          id: "a1",
          type: "send_email",
          config: { to: "{{payload.missingEmail}}", subject: "Hi", text: "Hello" },
          dependsOn: [],
          onFailure: "skip",
          retries: 2,
        },
        { id: "a2", type: "post_slack", config: { text: "Ping" }, dependsOn: [], onFailure: "stop", retries: 0 },
      ],
    });
    const run = await runWorkflow(wf, payload, { dispatch, runId: "run-r5-5" });
    expect(run.status).toBe("partial");
    expect(run.steps).toMatchObject([
      { actionId: "a1", status: "failed", attempts: 0 },
      { actionId: "a2", status: "succeeded", attempts: 1 },
    ]);
    expect(calls).toHaveLength(1);
  });
});

describe("cleanRunnableWorkflow", () => {
  const valid = {
    name: "Notify me",
    trigger: { kind: "form", config: {} },
    projectId: "proj-1",
    conditions: [{ field: "submission.type", op: "equals", value: "booking" }],
    actions: [{ id: "a1", type: "send_email", config: { to: "me@example.com" }, dependsOn: [], onFailure: "retry", retries: 2 }],
    timeoutMinutes: 30,
  };

  it("cleans a valid body", () => {
    const { workflow, errors } = cleanRunnableWorkflow(valid);
    expect(errors).toEqual([]);
    expect(workflow?.name).toBe("Notify me");
    expect(workflow?.trigger.kind).toBe("form");
    expect(workflow?.timeoutMinutes).toBe(30);
  });

  it("normalises a payload.-prefixed condition field on clean", () => {
    const { workflow, errors } = cleanRunnableWorkflow({
      ...valid,
      conditions: [{ field: "payload.submission.type", op: "equals", value: "booking" }],
    });
    expect(errors).toEqual([]);
    expect(workflow?.conditions).toEqual([
      { field: "submission.type", op: "equals", value: "booking" },
    ]);
  });

  it("rejects cycles and unknown action types with plain errors", () => {
    const cyclic = cleanRunnableWorkflow({
      ...valid,
      actions: [
        { id: "a1", type: "send_email", config: {}, dependsOn: ["a2"], onFailure: "retry", retries: 0 },
        { id: "a2", type: "post_slack", config: {}, dependsOn: ["a1"], onFailure: "retry", retries: 0 },
      ],
    });
    expect(cyclic.workflow).toBeNull();
    expect(cyclic.errors.join(" ")).toMatch(/loop/);

    const unknown = cleanRunnableWorkflow({
      ...valid,
      actions: [{ id: "a1", type: "send_sms", config: {}, dependsOn: [], onFailure: "retry", retries: 0 }],
    });
    expect(unknown.workflow).toBeNull();
    expect(unknown.errors.join(" ")).toMatch(/unknown type/);
  });

  it("requires a name, at least one action, and a projectId for form triggers", () => {
    expect(cleanRunnableWorkflow({ ...valid, name: "  " }).errors).toContain("Give the workflow a name.");
    expect(cleanRunnableWorkflow({ ...valid, actions: [] }).errors).toContain("Add at least one action.");
    expect(cleanRunnableWorkflow({ ...valid, projectId: undefined }).errors).toContain(
      "A form trigger needs the site (projectId) it watches.",
    );
  });
});

describe("triggerRunnability", () => {
  it("marks form/manual/webhook live, email/record unrunnable, schedule on CRON_SECRET", () => {
    expect(triggerRunnability("form", { cronConfigured: false }).runnable).toBe(true);
    expect(triggerRunnability("manual", { cronConfigured: false }).runnable).toBe(true);
    expect(triggerRunnability("webhook", { cronConfigured: false }).runnable).toBe(true);
    expect(triggerRunnability("email", { cronConfigured: false }).runnable).toBe(false);
    expect(triggerRunnability("record", { cronConfigured: false }).runnable).toBe(false);
    expect(triggerRunnability("schedule", { cronConfigured: false }).runnable).toBe(false);
    expect(triggerRunnability("schedule", { cronConfigured: true }).runnable).toBe(true);
  });
});

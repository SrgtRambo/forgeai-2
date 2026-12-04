// Cloud Workflow Runner engine.
//
// Pure-ish: runWorkflow(workflow, payload, deps) executes one workflow
// against a trigger payload and returns a complete RunRecord. The only
// outside effect is deps.dispatch, the connector dispatcher the
// connectors agent implements (see dispatch.server.ts for the exact
// signature and the wiring seam). Tests inject a fake dispatcher;
// nothing here imports a connector, a database client, or Foundable kit.
//
// Rules the engine enforces (a run that did not execute is NEVER
// recorded as succeeded):
// - Conditions: every condition must pass, or the run is recorded as
//   "skipped — conditions not met" with no actions attempted.
//   Conditions use bare field names ("submission.email"); a condition
//   written with the template prefix ("payload.submission.email") is
//   normalised to the bare name instead of silently never matching.
// - Order: actions run in dependency order (topological sort, stable
//   in the order the person gave them — the same style as
//   workflow-spec's order()). An action starts only after every step
//   it depends on has succeeded; otherwise it is recorded skipped.
// - Templates: {{payload.field}} in action configs is interpolated
//   from the payload (dot paths, e.g. {{payload.submission.email}}).
//   After interpolation every required input must be non-empty — a
//   {{payload.field}} with no value in this run fails the step with
//   the field named, before anything is dispatched. An email is never
//   sent with an empty To, and a run is never recorded as succeeded
//   while a step failed, even one that failed before dispatch.
// - Retries / onFailure: "retry" re-attempts up to `retries` times,
//   then stops the run; "skip" records the failure and continues;
//   "stop" halts immediately; "manual" marks the run as needing a
//   person (needsAttention) and halts.
// - Idempotency: every attempt of one action in one run carries the
//   same key `run:<runId>:<actionId>`, so a retry or a reposted
//   trigger cannot send twice.
// - Timeout: a run still going after workflow.timeoutMinutes is
//   stopped and recorded failed (or partial when some steps
//   succeeded).
import { FAILURE_MODES, TRIGGER_KINDS } from "../workflow-spec";
import type {
  ConditionOp,
  RunnableAction,
  RunnableActionType,
  RunnableCondition,
  RunnableWorkflow,
  RunRecord,
  RunStep,
  TriggerKind,
} from "./types";

export const RUNNABLE_ACTION_TYPES: readonly RunnableActionType[] = [
  "send_email",
  "create_calendar_event",
  "post_slack",
];

export const CONDITION_OPS: readonly ConditionOp[] = [
  "equals",
  "contains",
  "greater_than",
  "less_than",
  "exists",
];

/** The dispatcher the connectors agent implements. One call performs
 *  one connector action as the workflow owner. `ctx.sessionToken` is
 *  the owner's Bearer token when the run started from a signed-in
 *  request (manual run); server-side triggers (form, schedule,
 *  webhook) carry no session, so the dispatcher must act from the
 *  owner's stored connection there. `ctx.idempotencyKey` is always
 *  `run:<runId>:<actionId>` for the action being attempted. */
export type DispatchConnectorAction = (
  action: {
    connector: "gmail" | "google_calendar" | "slack";
    action: "send_email" | "create_event" | "post_message";
    input: Record<string, unknown>;
  },
  ctx: { ownerUserId: string; sessionToken?: string; idempotencyKey: string },
) => Promise<{ ok: true; providerId?: string; via?: "connection" | "webhook" } | { ok: false; error: string; notConnected?: boolean; rateLimited?: boolean }>;

export interface RunnerDeps {
  dispatch: DispatchConnectorAction;
  now?: () => Date;
  /** Override the run id (tests use a fixed one to assert exact
   *  idempotency keys). Defaults to crypto.randomUUID(). */
  runId?: string;
}

/** Which trigger kinds can actually fire in the cloud today, and why.
// form — live: the site submit path runs matching workflows.
// manual — live: POST /api/workflows/:id/run.
// webhook — live: POST /api/workflows/trigger/:id with the secret.
// schedule — live only when an external cron caller is configured:
//   the repo deploys as a Cloudflare Worker via Foundable's build and
//   there is no wrangler.toml / scheduled handler in this repo, so no
//   native Workers cron trigger can be wired here; the secured
//   POST /api/workflows/cron endpoint is the hook instead.
// email — NOT live: connection-events only handles Google Calendar
//   pings; no Gmail watch event reaches this app.
// record — NOT live: no record-change events exist in this app. */
export function triggerRunnability(
  kind: TriggerKind,
  opts: { cronConfigured: boolean },
): { runnable: boolean; reason: string } {
  switch (kind) {
    case "form":
      return { runnable: true, reason: "Runs when a visitor submits a form on the linked site." };
    case "manual":
      return { runnable: true, reason: "Run it from Studio whenever you want." };
    case "webhook":
      return {
        runnable: true,
        reason: "Runs when another service calls this workflow with its secret token.",
      };
    case "schedule":
      return opts.cronConfigured
        ? {
            runnable: true,
            reason: "Runs on its schedule — the timer is set up.",
          }
        : {
            runnable: false,
            reason:
              "Not live yet: scheduled runs need a timer set up first. For now, run it by hand from Studio.",
          };
    case "email":
      return {
        runnable: false,
        reason:
          "Not live yet: nothing watches your inbox for this workflow — it runs when a person starts it instead.",
      };
    case "record":
      return {
        runnable: false,
        reason: "Not live yet: no record-change events exist in this app to start a run.",
      };
    default:
      return { runnable: false, reason: `Unknown trigger kind: ${String(kind)}.` };
  }
}

/** Read a dot path ("submission.email", "name") off a payload object.
 *  Missing segments answer undefined; never throws. */
export function payloadValue(payload: Record<string, unknown>, field: string): unknown {
  let cur: unknown = payload;
  for (const part of field.split(".")) {
    if (!cur || typeof cur !== "object" || Array.isArray(cur)) return undefined;
    cur = (cur as Record<string, unknown>)[part];
  }
  return cur;
}

/** The {{payload.field}} refs inside a value (strings, arrays,
 *  plain objects), in first-seen order, deduplicated. The workflow
 *  compiler uses this to check a template against the trigger's
 *  payload shape before anything is saved as runnable. */
export function templateFields(value: unknown): string[] {
  const out: string[] = [];
  const walk = (v: unknown): void => {
    if (typeof v === "string") {
      for (const m of v.matchAll(TEMPLATE_RE)) {
        const field = m[1];
        if (field && !out.includes(field)) out.push(field);
      }
      return;
    }
    if (Array.isArray(v)) v.forEach(walk);
    else if (v && typeof v === "object") {
      Object.values(v as Record<string, unknown>).forEach(walk);
    }
  };
  walk(value);
  return out;
}

const PAYLOAD_PREFIX = "payload.";

/** Conditions are written with bare field names ("submission.email")
 *  — the same names templates use inside {{payload.…}}. A condition
 *  written with the template prefix ("payload.submission.email") is
 *  the easy mistake to make, and it used to silently never match.
 *  Strip one leading "payload." so the person's intent is honoured.
 *  The compiler and the API cleaner normalise on save; the runner
 *  also accepts the prefix at run time, so workflows saved before
 *  this fix heal instead of silently skipping. */
export function normalizeConditionField(field: string): string {
  const trimmed = field.trim();
  return trimmed.startsWith(PAYLOAD_PREFIX) ? trimmed.slice(PAYLOAD_PREFIX.length) : trimmed;
}

/** One condition against the trigger payload. "exists" needs a
 *  present, non-null, non-empty value; the comparisons stringify
 *  both sides, except greater/less-than which compare numbers and
 *  fail when either side is not a number. A field written with the
 *  "payload." prefix falls back to the bare name when the prefixed
 *  lookup finds nothing — the exact name wins first, so a webhook
 *  payload that genuinely nests under a top-level "payload" key
 *  still reads correctly. */
export function evaluateCondition(
  condition: RunnableCondition,
  payload: Record<string, unknown>,
): boolean {
  let actual = payloadValue(payload, condition.field);
  if (actual === undefined && condition.field.startsWith(PAYLOAD_PREFIX)) {
    actual = payloadValue(payload, condition.field.slice(PAYLOAD_PREFIX.length));
  }
  switch (condition.op) {
    case "exists":
      return actual !== undefined && actual !== null && actual !== "";
    case "equals":
      return actual !== undefined && String(actual) === String(condition.value ?? "");
    case "contains":
      return typeof actual === "string" && actual.includes(String(condition.value ?? ""));
    case "greater_than":
    case "less_than": {
      const a = Number(actual);
      const b = Number(condition.value ?? "");
      if (!Number.isFinite(a) || !Number.isFinite(b)) return false;
      return condition.op === "greater_than" ? a > b : a < b;
    }
    default:
      return false;
  }
}

const TEMPLATE_RE = /\{\{\s*payload\.([\w.]+)\s*\}\}/g;

/** Interpolate {{payload.field}} templates in a string from the
 *  payload; an unknown field becomes an empty string. Recurses into
 *  arrays and plain objects so whole action configs can be passed
 *  through untouched in shape. */
export function interpolateTemplates(value: unknown, payload: Record<string, unknown>): unknown {
  if (typeof value === "string") {
    return value.replace(TEMPLATE_RE, (_m, field: string) => {
      const v = payloadValue(payload, field);
      return v === undefined || v === null ? "" : String(v);
    });
  }
  if (Array.isArray(value)) return value.map((v) => interpolateTemplates(v, payload));
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>).map(([k, v]) => [
        k,
        interpolateTemplates(v, payload),
      ]),
    );
  }
  return value;
}

/** The config keys each action type must carry after interpolation.
 *  Mirrors ACTION_INPUTS in workflow-runnable.ts (which also carries
 *  the builder labels) — the runner enforces the same contract at
 *  runtime, because a workflow saved through the API can carry
 *  anything the compiler never saw. */
export const REQUIRED_ACTION_INPUTS: Record<
  RunnableActionType,
  { key: string; label: string; notSent: string }[]
> = {
  send_email: [
    { key: "to", label: "To", notSent: "the email was not sent" },
    { key: "subject", label: "Subject", notSent: "the email was not sent" },
    { key: "text", label: "Message", notSent: "the email was not sent" },
  ],
  create_calendar_event: [
    { key: "summary", label: "Title", notSent: "the calendar event was not created" },
    { key: "startIso", label: "Starts", notSent: "the calendar event was not created" },
    { key: "endIso", label: "Ends", notSent: "the calendar event was not created" },
  ],
  post_slack: [{ key: "text", label: "Message", notSent: "the Slack message was not posted" }],
};

/** Validate one action's config against the run payload, after
 *  template interpolation. Returns a plain-language error when a
 *  required input is empty — naming the template field when a
 *  {{payload.field}} ref had no value — or null when the action may
 *  be dispatched. Nothing is sent on a failed validation: a run must
 *  never "succeed" while sending a broken message, and an email is
 *  never dispatched with an empty To. */
export function validateActionConfig(
  action: RunnableAction,
  payload: Record<string, unknown>,
): string | null {
  const interpolated = interpolateTemplates(action.config, payload) as Record<string, unknown>;
  for (const { key, label, notSent } of REQUIRED_ACTION_INPUTS[action.type]) {
    const raw = action.config[key];
    const value = interpolated[key];
    const text = value === undefined || value === null ? "" : String(value).trim();
    if (text !== "") continue;
    if (typeof raw === "string") {
      const refs = templateFields(raw);
      if (refs.length > 0) {
        return `Template {{payload.${refs[0]}}} has no value in this run's payload — "${label}" is empty, so ${notSent}.`;
      }
    }
    return `"${label}" is empty, so ${notSent}.`;
  }
  return null;
}

/** Actions in an order where each runs after everything it depends
 *  on; ties keep the order the person gave. Same style as
 *  workflow-spec's order(): a cycle answers cycle: true with the
 *  remaining actions appended in their given order. */
export function orderActions(actions: RunnableAction[]): {
  list: RunnableAction[];
  cycle: boolean;
} {
  const ids = new Set(actions.map((a) => a.id));
  const done = new Set<string>();
  const list: RunnableAction[] = [];
  while (list.length < actions.length) {
    const next = actions.find(
      (a) => !done.has(a.id) && a.dependsOn.filter((d) => ids.has(d)).every((d) => done.has(d)),
    );
    if (!next) return { list: [...list, ...actions.filter((a) => !done.has(a.id))], cycle: true };
    done.add(next.id);
    list.push(next);
  }
  return { list, cycle: false };
}

/** Map one runner action onto one dispatcher call. The config is
 *  passed through (after template interpolation) as the input — the
 *  dispatcher owns the per-connector field mapping. */
export function actionToDispatch(
  action: RunnableAction,
  payload: Record<string, unknown>,
): Parameters<DispatchConnectorAction>[0] {
  const input = interpolateTemplates(action.config, payload) as Record<string, unknown>;
  switch (action.type) {
    case "send_email":
      return { connector: "gmail", action: "send_email", input };
    case "create_calendar_event":
      return { connector: "google_calendar", action: "create_event", input };
    case "post_slack":
      return { connector: "slack", action: "post_message", input };
  }
}

/** Validate + clean an untrusted workflow body (POST / PATCH input),
 *  in the style of workflow-spec's cleanWorkflow. Returns the cleaned
 *  workflow (without id/owner — the caller stamps those) or a list of
 *  plain-language errors. Rejects cycles and unknown action types. */
export function cleanRunnableWorkflow(raw: unknown): {
  workflow: Omit<RunnableWorkflow, "id" | "ownerUserId"> | null;
  errors: string[];
} {
  const errors: string[] = [];
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const str = (v: unknown, max: number) =>
    typeof v === "string" ? v.trim().slice(0, max) : "";
  const idOk = (v: unknown, p: string, i: number) =>
    typeof v === "string" && /^[a-z0-9]{1,24}$/i.test(v) ? v : `${p}${i + 1}`;

  const name = str(r.name, 80);
  if (!name) errors.push("Give the workflow a name.");

  const triggerRaw = (r.trigger && typeof r.trigger === "object" ? r.trigger : {}) as Record<
    string,
    unknown
  >;
  const triggerKind =
    typeof triggerRaw.kind === "string" &&
    TRIGGER_KINDS.some((k) => k.id === triggerRaw.kind)
      ? (triggerRaw.kind as TriggerKind)
      : null;
  if (!triggerKind) errors.push("Choose a trigger kind.");
  const triggerConfig =
    triggerRaw.config && typeof triggerRaw.config === "object" && !Array.isArray(triggerRaw.config)
      ? (triggerRaw.config as Record<string, unknown>)
      : {};

  const projectId =
    typeof r.projectId === "string" && r.projectId.trim() ? r.projectId.trim() : undefined;
  if (triggerKind === "form" && !projectId) {
    errors.push("A form trigger needs the site (projectId) it watches.");
  }

  const conditionsRaw = Array.isArray(r.conditions) ? r.conditions.slice(0, 12) : [];
  const conditions: RunnableCondition[] = [];
  for (const c of conditionsRaw) {
    if (!c || typeof c !== "object") continue;
    const cond = c as Record<string, unknown>;
    // A "payload." prefix is the template syntax leaking into a
    // condition — normalise it to the bare field name (see
    // normalizeConditionField) so a saved workflow never silently
    // never-matches at run time.
    const field = normalizeConditionField(str(cond.field, 120));
    const op = typeof cond.op === "string" && (CONDITION_OPS as readonly string[]).includes(cond.op)
      ? (cond.op as ConditionOp)
      : null;
    if (!field) {
      errors.push("Each condition needs a field to check.");
      continue;
    }
    if (!op) {
      errors.push(`Condition on "${field}" needs a valid comparison.`);
      continue;
    }
    conditions.push({
      field,
      op,
      ...(op === "exists" ? {} : { value: str(cond.value, 500) }),
    });
  }

  const actionsRaw = Array.isArray(r.actions) ? r.actions.slice(0, 12) : [];
  if (actionsRaw.length === 0) errors.push("Add at least one action.");
  const actions: RunnableAction[] = [];
  const seenIds = new Set<string>();
  for (let i = 0; i < actionsRaw.length; i++) {
    const a = actionsRaw[i] as Record<string, unknown>;
    if (!a || typeof a !== "object") continue;
    const id = idOk(a.id, "a", i);
    if (seenIds.has(id)) {
      errors.push(`Two actions share the id "${id}".`);
      continue;
    }
    seenIds.add(id);
    const type =
      typeof a.type === "string" &&
      (RUNNABLE_ACTION_TYPES as readonly string[]).includes(a.type)
        ? (a.type as RunnableActionType)
        : null;
    if (!type) {
      errors.push(`Action "${id}" has an unknown type. Use send_email, create_calendar_event or post_slack.`);
      continue;
    }
    const onFailure =
      typeof a.onFailure === "string" &&
      FAILURE_MODES.some((f) => f.id === a.onFailure)
        ? (a.onFailure as RunnableAction["onFailure"])
        : "retry";
    actions.push({
      id,
      type,
      config:
        a.config && typeof a.config === "object" && !Array.isArray(a.config)
          ? (a.config as Record<string, unknown>)
          : {},
      dependsOn: Array.isArray(a.dependsOn)
        ? a.dependsOn.filter((d): d is string => typeof d === "string").slice(0, 12)
        : [],
      onFailure,
      retries: Math.max(0, Math.min(5, Math.round(Number(a.retries) || 0))),
    });
  }
  for (const a of actions) {
    a.dependsOn = a.dependsOn.filter((d) => d !== a.id && seenIds.has(d));
  }
  if (orderActions(actions).cycle) {
    errors.push("Some actions depend on each other in a loop. Remove one of those dependencies.");
  }

  const timeoutMinutes = Math.max(
    1,
    Math.min(1440, Math.round(Number(r.timeoutMinutes) || 15)),
  );
  const enabled = r.enabled === undefined ? true : r.enabled === true;

  if (errors.length > 0) return { workflow: null, errors };
  return {
    workflow: {
      name,
      enabled,
      trigger: { kind: triggerKind as TriggerKind, config: triggerConfig },
      conditions,
      actions,
      timeoutMinutes,
      ...(projectId ? { projectId } : {}),
    },
    errors: [],
  };
}

/** Short human-readable slice of a trigger payload for the run log. */
export function payloadSummary(payload: Record<string, unknown>): string {
  try {
    return JSON.stringify(payload).slice(0, 200);
  } catch {
    return "";
  }
}

export interface RunOptions {
  /** The owner's Bearer token when the run started from a signed-in
   *  request; omitted for server-side triggers. */
  sessionToken?: string;
}

/**
 * Execute one workflow against one trigger payload and return the
 * complete RunRecord. The caller persists the record (best-effort —
 * a missing runs table never fails the run itself).
 *
 * Status derivation, in order:
 * - conditions fail → "skipped" (steps: [], note explains why).
 * - no actions, or a cycle slipped through → "failed" (nothing ran).
 * - a required input is empty after interpolation → that step fails
 *   before dispatch (0 attempts, the missing field named), and the
 *   run is failed/partial by the step statuses below.
 * - every step succeeded → "succeeded".
 * - some steps succeeded and others failed/skipped → "partial".
 * - no step succeeded → "failed".
 * A run that timed out is failed/partial, never succeeded, and
 * needsAttention is set when an action failed with onFailure
 * "manual".
 */
export async function runWorkflow(
  workflow: RunnableWorkflow,
  payload: Record<string, unknown>,
  deps: RunnerDeps,
  opts: RunOptions = {},
): Promise<RunRecord> {
  const now = deps.now ?? (() => new Date());
  const runId = deps.runId ?? crypto.randomUUID();
  const startedAt = now().toISOString();
  const deadlineMs = now().getTime() + workflow.timeoutMinutes * 60 * 1000;

  const base = {
    id: runId,
    workflowId: workflow.id,
    triggerKind: workflow.trigger.kind,
    payloadSummary: payloadSummary(payload),
    startedAt,
  };

  const failedCondition = workflow.conditions.find((c) => !evaluateCondition(c, payload));
  if (failedCondition) {
    return {
      ...base,
      status: "skipped",
      finishedAt: now().toISOString(),
      steps: [],
      needsAttention: false,
      note: `Skipped — conditions not met: ${failedCondition.field} ${failedCondition.op}${failedCondition.value !== undefined ? ` ${failedCondition.value}` : ""}.`,
    };
  }

  const { list: ordered, cycle } = orderActions(workflow.actions);
  if (workflow.actions.length === 0 || cycle) {
    return {
      ...base,
      status: "failed",
      finishedAt: now().toISOString(),
      steps: [],
      needsAttention: false,
      note:
        workflow.actions.length === 0
          ? "Failed — the workflow has no actions to run."
          : "Failed — the workflow's actions depend on each other in a loop.",
    };
  }

  const steps: RunStep[] = [];
  const byId = new Map<string, RunStep>();
  let needsAttention = false;
  let timedOut = false;
  let halted = false;

  for (const action of ordered) {
    if (halted) {
      const step: RunStep = { actionId: action.id, status: "skipped", attempts: 0 };
      steps.push(step);
      byId.set(action.id, step);
      continue;
    }
    // An action starts only after every step it depends on has
    // succeeded; a failed or skipped dependency skips this step.
    const blockedBy = action.dependsOn.find((d) => byId.get(d)?.status !== "succeeded");
    if (blockedBy) {
      const step: RunStep = {
        actionId: action.id,
        status: "skipped",
        error: `Skipped — it depends on "${blockedBy}", which did not succeed.`,
        attempts: 0,
      };
      steps.push(step);
      byId.set(action.id, step);
      continue;
    }
    if (now().getTime() > deadlineMs) {
      timedOut = true;
      halted = true;
      const step: RunStep = {
        actionId: action.id,
        status: "failed",
        error: "Timed out — the workflow's time limit was reached.",
        attempts: 0,
      };
      steps.push(step);
      byId.set(action.id, step);
      continue;
    }

    const maxAttempts = action.onFailure === "retry" ? 1 + action.retries : 1;
    let lastError = "The action could not be completed.";
    let providerId: string | undefined;
    let via: "connection" | "webhook" | undefined;
    let attempts = 0;
    let ok = false;
    const validationError = validateActionConfig(action, payload);
    if (validationError) {
      // A required input is empty after interpolation — usually a
      // {{payload.field}} with no value in this run. Nothing is
      // dispatched, so the step fails here with 0 attempts; retrying
      // could never help. The onFailure rule below decides the run.
      lastError = validationError;
    } else {
      for (let attempt = 1; attempt <= maxAttempts; attempt++) {
        attempts = attempt;
        if (now().getTime() > deadlineMs) {
          timedOut = true;
          lastError = "Timed out — the workflow's time limit was reached.";
          break;
        }
        let answer: Awaited<ReturnType<DispatchConnectorAction>>;
        try {
          answer = await deps.dispatch(actionToDispatch(action, payload), {
            ownerUserId: workflow.ownerUserId,
            ...(opts.sessionToken ? { sessionToken: opts.sessionToken } : {}),
            idempotencyKey: `run:${runId}:${action.id}`,
          });
        } catch (e) {
          answer = {
            ok: false,
            error: e instanceof Error ? e.message : "The connector could not be reached.",
          };
        }
        if (answer.ok) {
          ok = true;
          providerId = answer.providerId;
          via = answer.via;
          break;
        }
        lastError = answer.error || lastError;
        if (answer.notConnected) {
          lastError = `Not connected: ${answer.error || "connect the account in Studio first."}`;
        }
      }
    }

    if (ok) {
      const step: RunStep = {
        actionId: action.id,
        status: "succeeded",
        ...(providerId ? { providerId } : {}),
        // Which path delivered it (R40): a Slack post that fell back
        // to the stored webhook may have reached a different channel
        // than the one the action asked for, so the run log says so.
        ...(via ? { via } : {}),
        attempts,
      };
      steps.push(step);
      byId.set(action.id, step);
      continue;
    }

    const step: RunStep = { actionId: action.id, status: "failed", error: lastError, attempts };
    steps.push(step);
    byId.set(action.id, step);
    switch (action.onFailure) {
      case "skip":
        // Record the failure and continue with the next action.
        break;
      case "manual":
        needsAttention = true;
        halted = true;
        break;
      case "retry":
      case "stop":
      default:
        halted = true;
        break;
    }
  }

  // Derive the status from step statuses, not from attempt counts:
  // a step that failed before dispatch (a required input was empty
  // after interpolation) has 0 attempts but still failed — the run
  // must never read "succeeded" while any step failed.
  const succeededSteps = steps.filter((s) => s.status === "succeeded").length;
  const failedSteps = steps.filter((s) => s.status === "failed").length;
  const status =
    failedSteps === 0 && succeededSteps > 0 && !timedOut
      ? "succeeded"
      : succeededSteps > 0
        ? "partial"
        : "failed";

  return {
    ...base,
    status,
    finishedAt: now().toISOString(),
    steps,
    needsAttention,
    ...(timedOut ? { note: "Stopped — the workflow's time limit was reached." } : {}),
    ...(needsAttention
      ? {
          note: "Needs attention — an action failed and is handed to a person to finish by hand.",
        }
      : {}),
  };
}

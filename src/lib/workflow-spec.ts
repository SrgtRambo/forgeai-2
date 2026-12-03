// Workflow Automation: what a person specifies in the guided flow,
// and the deterministic compiler that turns it into a Markdown
// workflow specification (the human-readable companion to the
// runnable workflow — see src/lib/workflow-runnable.ts, which turns
// the same answers into the runner's executable definition).
//
// The builder collects everything in runner terms: ONE trigger kind
// (form / manual / webhook / schedule — email and record triggers
// cannot fire and are compiled to manual, see workflow-runnable),
// structured conditions on real payload fields, and actions chosen
// from the three real connector actions only (send_email,
// create_calendar_event, post_slack) with the inputs the dispatcher
// actually needs. Nothing here runs an automation, calls a model or
// contacts any service: the same inputs always compile to the same
// document, and the runnable definition is derived from the same
// answers by workflow-runnable.ts.

export const TRIGGER_KINDS = [
  { id: "form", label: "Form submitted" },
  { id: "record", label: "New or changed record" },
  { id: "email", label: "Email received" },
  { id: "schedule", label: "On a schedule" },
  { id: "webhook", label: "Webhook / event from another app" },
  { id: "manual", label: "Started by a person" },
] as const;

export const CONDITION_OPS = ["equals", "contains", "greater_than", "less_than", "exists"] as const;

export const FAILURE_MODES = [
  { id: "retry", label: "Retry, then alert" },
  { id: "skip", label: "Skip and continue" },
  { id: "stop", label: "Stop the run" },
  { id: "manual", label: "Hand to a person" },
] as const;

/** The three connector actions a workflow can perform, in the
 *  runner's names (the dispatcher calls the calendar one
 *  "create_event" and the Slack one "post_message"). */
export const RUNNABLE_ACTION_IDS = ["send_email", "create_calendar_event", "post_slack"] as const;

export const WF_LIMITS = {
  name: 80,
  purpose: 500,
  owner: 80,
  context: 600,
  short: 120,
  detail: 400,
  notes: 600,
} as const;
export const MAX_ITEMS = 12;

export interface WfTrigger {
  kind: string;
  detail: string;
  projectId?: string;
  intervalMinutes?: number;
}
export interface WfCondition {
  id: string;
  field: string;
  op: string;
  value: string;
}
export interface WfAction {
  id: string;
  name: string;
  /** One of RUNNABLE_ACTION_IDS, or "" until the person picks one. */
  type: string;
  /** Inputs in runner terms (startIso/endIso for calendar events);
   *  values may contain {{payload.field}} templates. */
  config: Record<string, string>;
  dependsOn: string[];
  onFailure: string;
  retries: number;
}
export interface WorkflowRequest {
  name: string;
  purpose: string;
  owner: string;
  context: string;
  trigger: WfTrigger;
  conditions: WfCondition[];
  actions: WfAction[];
  alertWho: string;
  fallback: string;
  timeoutMinutes: number;
  idempotency: string;
}

export interface WorkflowPlan {
  kind: "workflow";
  request: WorkflowRequest;
  markdown: string;
  /** True once the person edits the Markdown by hand. */
  edited: boolean;
  /** Kept empty so code written for website drafts reads a workflow row safely. */
  sections: never[];
}

let seq = 0;
export const newId = (p: string) => `${p}${Date.now().toString(36)}${(seq++).toString(36)}`;

export const emptyWorkflow = (): WorkflowRequest => ({
  name: "",
  purpose: "",
  owner: "",
  context: "",
  trigger: { kind: "form", detail: "" },
  conditions: [],
  actions: [
    { id: "a1", name: "", type: "", config: {}, dependsOn: [], onFailure: "retry", retries: 2 },
  ],
  alertWho: "",
  fallback: "",
  timeoutMinutes: 15,
  idempotency: "",
});

const t = (v: unknown, max: number) =>
  typeof v === "string" ? v.replace(/\r/g, "").trim().slice(0, max) : "";
const id = (v: unknown, p: string, i: number) =>
  typeof v === "string" && /^[a-z0-9]{1,24}$/i.test(v) ? v : `${p}${i + 1}`;
const arr = (v: unknown) =>
  Array.isArray(v)
    ? v
        .slice(0, MAX_ITEMS)
        .filter((x): x is Record<string, unknown> => !!x && typeof x === "object")
    : [];

/** Infer the runnable action type from an old free-text system name
 *  (migration for plans saved before actions became typed). */
function inferActionType(system: string): string {
  const s = system.toLowerCase();
  if (/gmail|email|mail/.test(s)) return "send_email";
  if (/calendar/.test(s)) return "create_calendar_event";
  if (/slack/.test(s)) return "post_slack";
  return "";
}

/** Clean + migrate an untrusted workflow request. Old saved plans
 *  (multi-trigger, prose conditions, free-text actions, a
 *  dependencies list) load into the new model: the first trigger
 *  becomes the trigger, prose conditions are dropped (they cannot
 *  run as gates), old actions keep their name with the type inferred
 *  from the system and empty inputs to fill in, and dependencies are
 *  dropped (connections are derived from the action types now). */
export function cleanWorkflow(raw: unknown): WorkflowRequest {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const triggerRaw =
    (r.trigger && typeof r.trigger === "object" ? (r.trigger as Record<string, unknown>) : null) ??
    (Array.isArray(r.triggers) && r.triggers[0] && typeof r.triggers[0] === "object"
      ? (r.triggers[0] as Record<string, unknown>)
      : null);
  const kind =
    triggerRaw &&
    typeof triggerRaw.kind === "string" &&
    TRIGGER_KINDS.some((k) => k.id === triggerRaw.kind)
      ? String(triggerRaw.kind)
      : "manual";
  const triggerProjectId =
    typeof triggerRaw?.projectId === "string" ? triggerRaw.projectId.trim() : "";
  const triggerInterval = Number(triggerRaw?.intervalMinutes);
  const trigger: WfTrigger = {
    kind,
    detail: t(triggerRaw?.detail, WF_LIMITS.detail),
    ...(triggerProjectId ? { projectId: triggerProjectId.slice(0, 120) } : {}),
    ...(Number.isFinite(triggerInterval) && triggerInterval > 0
      ? { intervalMinutes: Math.round(triggerInterval) }
      : {}),
  };
  const conditions = arr(r.conditions)
    .filter((c) => typeof c.field === "string")
    .map((c, i) => ({
      id: id(c.id, "c", i),
      field: t(c.field, 120),
      op:
        typeof c.op === "string" && (CONDITION_OPS as readonly string[]).includes(c.op)
          ? String(c.op)
          : "contains",
      value: t(c.value, 500),
    }));
  const actions = arr(r.actions).map((a, i) => {
    const type =
      typeof a.type === "string" && (RUNNABLE_ACTION_IDS as readonly string[]).includes(a.type)
        ? String(a.type)
        : inferActionType(t(a.system, WF_LIMITS.short));
    const config =
      a.config && typeof a.config === "object" && !Array.isArray(a.config)
        ? Object.fromEntries(
            Object.entries(a.config as Record<string, unknown>)
              .filter(([, v]) => typeof v === "string")
              .map(([k, v]) => [k, (v as string).slice(0, 2000)]),
          )
        : {};
    return {
      id: id(a.id, "a", i),
      name: t(a.name, WF_LIMITS.short),
      type,
      config,
      dependsOn: Array.isArray(a.dependsOn)
        ? a.dependsOn.filter((d): d is string => typeof d === "string").slice(0, MAX_ITEMS)
        : [],
      onFailure: FAILURE_MODES.some((f) => f.id === a.onFailure) ? String(a.onFailure) : "retry",
      retries: Math.max(0, Math.min(5, Math.round(Number(a.retries) || 0))),
    };
  });
  const ids = new Set(actions.map((a) => a.id));
  for (const a of actions) a.dependsOn = a.dependsOn.filter((d) => d !== a.id && ids.has(d));
  return {
    name: t(r.name, WF_LIMITS.name),
    purpose: t(r.purpose, WF_LIMITS.purpose),
    owner: t(r.owner, WF_LIMITS.owner),
    context: t(r.context, WF_LIMITS.context),
    trigger,
    conditions,
    actions,
    alertWho: t(r.alertWho, WF_LIMITS.short),
    fallback: t(r.fallback, WF_LIMITS.notes),
    timeoutMinutes: Math.max(1, Math.min(1440, Math.round(Number(r.timeoutMinutes) || 15))),
    idempotency: t(r.idempotency, WF_LIMITS.detail),
  };
}

export function cleanWorkflowPlan(raw: unknown): WorkflowPlan | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  if (r.kind !== "workflow") return null;
  return {
    kind: "workflow",
    request: cleanWorkflow(r.request),
    markdown: typeof r.markdown === "string" ? r.markdown.slice(0, 60000) : "",
    edited: r.edited === true,
    sections: [],
  };
}

/** What blocks compiling, in the person's terms. The runnable
 *  compiler (workflow-runnable.ts) adds its own errors for anything
 *  that cannot run — the builder shows both together. */
export function workflowProblems(r: WorkflowRequest): string[] {
  const out: string[] = [];
  if (!r.name.trim()) out.push("Give the workflow a name.");
  if (r.purpose.trim().length < 10)
    out.push("Describe what the workflow is for in at least 10 characters.");
  if (!r.trigger.detail.trim() && !r.trigger.projectId?.trim() && !r.trigger.intervalMinutes) {
    out.push("Describe what starts the workflow.");
  }
  if (!r.actions.some((a) => a.name.trim() || a.type)) out.push("Add at least one action.");
  if (order(r.actions).cycle)
    out.push("Some actions depend on each other in a loop. Remove one of those dependencies.");
  return out;
}

/** Actions in an order where each runs after everything it depends on; ties keep the order the person gave. */
function order(actions: WfAction[]): { list: WfAction[]; cycle: boolean } {
  const named = actions.filter((a) => a.name.trim() || a.type);
  const ids = new Set(named.map((a) => a.id));
  const done = new Set<string>();
  const list: WfAction[] = [];
  while (list.length < named.length) {
    const next = named.find(
      (a) => !done.has(a.id) && a.dependsOn.filter((d) => ids.has(d)).every((d) => done.has(d)),
    );
    if (!next) return { list: [...list, ...named.filter((a) => !done.has(a.id))], cycle: true };
    done.add(next.id);
    list.push(next);
  }
  return { list, cycle: false };
}

const label = (opts: readonly { id: string; label: string }[], v: string) =>
  opts.find((o) => o.id === v)?.label ?? v;
const line = (s: string) => s.replace(/\s*\n\s*/g, " ").trim();
const or = (s: string, fallback: string) => (line(s) ? line(s) : fallback);
const NOT_SET = "_Not specified._";

const ACTION_LABELS: Record<string, string> = {
  send_email: "Send an email (Gmail)",
  create_calendar_event: "Create a calendar event (Google Calendar)",
  post_slack: "Post to Slack",
};
const ACTION_INPUT_LABELS: Record<string, string> = {
  to: "To",
  subject: "Subject",
  text: "Message",
  summary: "Title",
  startIso: "Starts",
  endIso: "Ends",
  description: "Details",
  attendeeEmail: "Guest email",
  channel: "Channel",
};
const CONNECTION_NEEDED: Record<string, string> = {
  send_email: "Gmail — connect Gmail in Studio first.",
  create_calendar_event: "Google Calendar — connect Google Calendar in Studio first.",
  post_slack: "Slack — connect Slack in Studio first (webhook or Foundable Slack connection).",
};

/** What the trigger does in the cloud, in plain language. */
function triggerSentence(trigger: WfTrigger): string {
  switch (trigger.kind) {
    case "form":
      return "It runs when a visitor submits a form on the linked site.";
    case "manual":
      return "It runs when a person starts it from Studio.";
    case "webhook":
      return "It runs when its webhook URL is called with the secret token.";
    case "schedule":
      return "It runs on a schedule, once CRON_SECRET is set in Foundable Secrets and an external caller hits POST /api/workflows/cron. There is no native Workers cron trigger in this repo.";
    case "email":
      return "The brief asked for an email trigger, which cannot fire in the cloud — no Gmail watch event reaches this app. It runs when a person starts it instead.";
    case "record":
      return "The brief asked for a record trigger, which cannot fire in the cloud — no record-change events exist in this app. It runs when a person starts it instead.";
    default:
      return "Its trigger is not set.";
  }
}

/** Deterministic: the same request always gives the same Markdown.
 *  This document is the human-readable companion to the runnable
 *  workflow the same answers compile to — it describes what runs,
 *  never a spec to build from scratch. */
export function compileWorkflow(r: WorkflowRequest): string {
  const { list: steps } = order(r.actions);
  const stepNo = new Map(steps.map((a, i) => [a.id, i + 1]));
  const conditions = r.conditions.filter((c) => c.field.trim());
  const types = [...new Set(steps.map((a) => a.type).filter(Boolean))];

  const md: string[] = [];
  md.push(`# ${line(r.name) || "Untitled workflow"} — Workflow Specification`, "");
  md.push(
    `> **Runnable workflow.** This document describes the workflow saved as a runnable workflow in Studio. ${triggerSentence(r.trigger)}`,
    "",
  );
  md.push("## 1. Overview", "");
  md.push(`- **Purpose:** ${or(r.purpose, NOT_SET)}`);
  md.push(`- **Owner:** ${or(r.owner, NOT_SET)}`);
  md.push(
    `- **Steps:** ${steps.length} action${steps.length === 1 ? "" : "s"}, ${conditions.length} condition${conditions.length === 1 ? "" : "s"}`,
  );
  md.push(
    `- **Run time limit:** ${r.timeoutMinutes} minute${r.timeoutMinutes === 1 ? "" : "s"} per run`,
  );
  if (line(r.context)) md.push("", "### Business context", "", line(r.context));
  md.push("");

  md.push(
    "## 2. Trigger",
    "",
    `${label(TRIGGER_KINDS, r.trigger.kind)}: ${or(r.trigger.detail, NOT_SET)}`,
    "",
  );
  if (r.trigger.kind === "form")
    md.push(`- **Site it watches:** ${or(r.trigger.projectId ?? "", NOT_SET)}`, "");
  if (r.trigger.kind === "schedule")
    md.push(
      `- **Runs every:** ${r.trigger.intervalMinutes ? `${r.trigger.intervalMinutes} minutes` : NOT_SET}`,
      "",
    );
  md.push("");

  md.push("## 3. Conditions", "");
  if (conditions.length === 0) md.push("No conditions: every trigger runs all actions below.");
  else {
    md.push(
      "Checked after the trigger, before the actions. Every condition must pass or the run is recorded as skipped:",
      "",
    );
    conditions.forEach((c, i) => {
      md.push(
        `${i + 1}. **If** ${line(c.field)} ${line(c.op)}${c.op === "exists" ? "" : ` “${line(c.value)}”`}`,
      );
    });
  }
  md.push("");

  md.push(
    "## 4. Actions",
    "",
    "Run in this order; each starts only after every step it depends on has succeeded.",
    "",
  );
  if (steps.length === 0) md.push(NOT_SET);
  steps.forEach((a, i) => {
    const after = a.dependsOn
      .map((d) => stepNo.get(d))
      .filter((n): n is number => !!n)
      .sort((x, y) => x - y);
    md.push(`### Step ${i + 1}: ${line(a.name) || ACTION_LABELS[a.type] || "Untitled action"}`, "");
    md.push(`- **Performs:** ${or(ACTION_LABELS[a.type] ?? "", NOT_SET)}`);
    const inputs = Object.entries(a.config).filter(([, v]) => String(v).trim());
    if (inputs.length > 0) {
      md.push(`- **Inputs:**`);
      inputs.forEach(([k, v]) => md.push(`  - ${ACTION_INPUT_LABELS[k] ?? k}: ${line(String(v))}`));
    } else {
      md.push(`- **Inputs:** ${NOT_SET}`);
    }
    md.push(
      `- **Runs after:** ${after.length ? after.map((n) => `Step ${n}`).join(", ") : i === 0 ? "the trigger and conditions" : "the trigger and conditions (no dependency on other steps)"}`,
    );
    md.push(`- **If it fails:** ${failureText(a)}`);
    md.push("");
  });

  md.push("## 5. Connections needed", "");
  if (types.length === 0) md.push(NOT_SET);
  types.forEach((ty) =>
    md.push(
      `- **${ACTION_LABELS[ty] ?? ty}:** ${CONNECTION_NEEDED[ty] ?? "connect it in Studio first."}`,
    ),
  );
  md.push("", "Connections live in Studio, not in this document.", "");

  md.push("## 6. Failure handling", "");
  md.push(`- **Alert:** ${or(r.alertWho, NOT_SET)}`);
  md.push(`- **Manual fallback:** ${or(r.fallback, NOT_SET)}`);
  md.push(`- **Duplicate protection:** ${or(r.idempotency, NOT_SET)}`);
  md.push(
    `- **Time limit:** a run still going after ${r.timeoutMinutes} minute${r.timeoutMinutes === 1 ? "" : "s"} is stopped and treated as failed.`,
  );
  md.push("", "| Step | On failure | Retries |", "| --- | --- | --- |");
  steps.forEach((a, i) =>
    md.push(
      `| ${i + 1}. ${line(a.name || ACTION_LABELS[a.type] || "Untitled action").replace(/\|/g, "/")} | ${label(FAILURE_MODES, a.onFailure)} | ${a.onFailure === "retry" ? a.retries : 0} |`,
    ),
  );
  md.push("");

  const open = openQuestions(r, steps);
  md.push("## 7. Open questions before running", "");
  if (open.length === 0) md.push("None found: every section above is filled in.");
  open.forEach((q) => md.push(`- [ ] ${q}`));
  md.push("");
  return md.join("\n");
}

function failureText(a: WfAction): string {
  switch (a.onFailure) {
    case "retry":
      return a.retries > 0
        ? `retry up to ${a.retries} time${a.retries === 1 ? "" : "s"}, then alert and stop the run.`
        : "alert and stop the run.";
    case "skip":
      return "record the failure, skip this step and continue; steps that depend on it are skipped too.";
    case "stop":
      return "stop the run immediately and alert.";
    default:
      return "pause the run and hand it to a person to finish by hand.";
  }
}

function openQuestions(r: WorkflowRequest, steps: WfAction[]): string[] {
  const q: string[] = [];
  if (!r.owner.trim()) q.push("Who owns this workflow and approves changes to it?");
  if (r.trigger.kind === "form" && !r.trigger.projectId?.trim())
    q.push("Which site (project id) does the form trigger watch?");
  if (r.trigger.kind === "schedule" && !r.trigger.intervalMinutes)
    q.push("How often should the schedule trigger run?");
  if (r.trigger.kind === "schedule")
    q.push(
      "Is CRON_SECRET set in Foundable Secrets, and is an external caller hitting POST /api/workflows/cron?",
    );
  steps
    .filter((a) => !a.type)
    .forEach((a) =>
      q.push(
        `Which real action performs “${line(a.name)}” — send an email, create a calendar event, or post to Slack?`,
      ),
    );
  if (!r.alertWho.trim()) q.push("Who is alerted when a run fails?");
  if (!r.fallback.trim()) q.push("What should a person do by hand if the workflow is down?");
  if (!r.idempotency.trim() && r.trigger.detail.trim())
    q.push("How is the same trigger prevented from running the workflow twice?");
  return q;
}

export const specFileName = (name: string) =>
  `${(
    name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "") || "workflow"
  ).slice(0, 60)}-workflow-spec.md`;

/** A coherent fictional brief covering every Workflow Automation step, written in runnable terms: a form trigger, a
 *  gate condition on the submission, and one of each real connector action. The project id is left empty on purpose —
 *  the person adds the site this watches; the review step says so. */
export const sampleWorkflow = (): WorkflowRequest => ({
  name: "New repair booking follow-up",
  purpose:
    "Confirm every repair booking within minutes, reserve a mechanic slot and remind the customer the day before drop-off.",
  owner: "Workshop manager",
  context:
    "Spoke & Chain Cycles is a small fictional bicycle repair shop with three mechanics. Bookings arrive through the website form and need a confirmed slot before the bike is dropped off.",
  trigger: { kind: "form", detail: "Repair booking form on the website is submitted" },
  conditions: [{ id: "c1", field: "submission.message", op: "contains", value: "e-bike" }],
  actions: [
    {
      id: "a1",
      name: "Reserve mechanic slot",
      type: "create_calendar_event",
      config: {
        summary: "Repair: {{payload.submission.name}}",
        description: "{{payload.submission.message}}",
        startIso: "{{payload.submission.bookingDate}}T09:00:00",
        endIso: "{{payload.submission.bookingDate}}T10:00:00",
      },
      dependsOn: [],
      onFailure: "retry",
      retries: 2,
    },
    {
      id: "a2",
      name: "Send confirmation email",
      type: "send_email",
      config: {
        to: "{{payload.submission.email}}",
        subject: "Booking confirmed — {{payload.submission.name}}",
        text: "Thanks {{payload.submission.name}}! Your repair is booked for {{payload.submission.bookingDate}} at {{payload.submission.bookingTime}}.",
      },
      dependsOn: ["a1"],
      onFailure: "retry",
      retries: 3,
    },
    {
      id: "a3",
      name: "Tell the workshop",
      type: "post_slack",
      config: {
        text: "New repair booking: {{payload.submission.name}} — {{payload.submission.message}}",
      },
      dependsOn: ["a1"],
      onFailure: "skip",
      retries: 0,
    },
  ],
  alertWho: "Workshop manager, by text message",
  fallback: "Front desk phones the customer and writes the booking in the paper diary.",
  timeoutMinutes: 15,
  idempotency: "Skip if a booking with the same reference already has a calendar slot.",
});

/** Fills only what is still empty; every answer the person typed or chose stays as it is. */
export function mergeSampleWorkflow(
  r: WorkflowRequest,
  touched: ReadonlySet<string>,
): { next: WorkflowRequest; filled: number; kept: number } {
  const s = sampleWorkflow();
  const next: WorkflowRequest = { ...r };
  let filled = 0,
    kept = 0;
  for (const k of [
    "name",
    "purpose",
    "owner",
    "context",
    "alertWho",
    "fallback",
    "idempotency",
  ] as const) {
    if (r[k].trim()) kept++;
    else {
      next[k] = s[k];
      filled++;
    }
  }
  if (r.trigger.detail.trim() || r.trigger.projectId?.trim()) kept++;
  else {
    next.trigger = s.trigger;
    filled++;
  }
  if (r.conditions.some((x) => x.field.trim())) kept++;
  else {
    next.conditions = s.conditions;
    filled++;
  }
  if (r.actions.some((x) => x.name.trim() || x.type)) kept++;
  else {
    next.actions = s.actions;
    filled++;
  }
  if (touched.has("timeoutMinutes")) kept++;
  else {
    next.timeoutMinutes = s.timeoutMinutes;
    filled++;
  }
  return { next, filled, kept };
}

// Workflow Automation: what a person specifies in the guided flow, and the deterministic compiler that turns it into a
// Markdown workflow specification. Nothing here runs an automation, calls a model or contacts any service: the same
// inputs always compile to the same document.

export const TRIGGER_KINDS = [
  { id: "form", label: "Form submitted" },
  { id: "record", label: "New or changed record" },
  { id: "email", label: "Email received" },
  { id: "schedule", label: "On a schedule" },
  { id: "webhook", label: "Webhook / event from another app" },
  { id: "manual", label: "Started by a person" },
] as const;

export const FAILURE_MODES = [
  { id: "retry", label: "Retry, then alert" },
  { id: "skip", label: "Skip and continue" },
  { id: "stop", label: "Stop the run" },
  { id: "manual", label: "Hand to a person" },
] as const;

export const WF_LIMITS = { name: 80, purpose: 500, owner: 80, context: 600, short: 120, detail: 400, notes: 600 } as const;
export const MAX_ITEMS = 12;

export interface WfTrigger { id: string; kind: string; detail: string }
export interface WfCondition { id: string; when: string; then: string; otherwise: string }
export interface WfAction { id: string; name: string; system: string; detail: string; dependsOn: string[]; onFailure: string; retries: number }
export interface WfDependency { id: string; system: string; access: string }
export interface WorkflowRequest {
  name: string;
  purpose: string;
  owner: string;
  context: string;
  triggers: WfTrigger[];
  conditions: WfCondition[];
  actions: WfAction[];
  dependencies: WfDependency[];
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
  name: "", purpose: "", owner: "", context: "",
  triggers: [{ id: "t1", kind: "form", detail: "" }],
  conditions: [],
  actions: [{ id: "a1", name: "", system: "", detail: "", dependsOn: [], onFailure: "retry", retries: 2 }],
  dependencies: [],
  alertWho: "", fallback: "", timeoutMinutes: 15, idempotency: "",
});

const t = (v: unknown, max: number) => (typeof v === "string" ? v.replace(/\r/g, "").trim().slice(0, max) : "");
const id = (v: unknown, p: string, i: number) => (typeof v === "string" && /^[a-z0-9]{1,24}$/i.test(v) ? v : `${p}${i + 1}`);
const arr = (v: unknown) => (Array.isArray(v) ? v.slice(0, MAX_ITEMS).filter((x): x is Record<string, unknown> => !!x && typeof x === "object") : []);

export function cleanWorkflow(raw: unknown): WorkflowRequest {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const actions = arr(r.actions).map((a, i) => ({
    id: id(a.id, "a", i), name: t(a.name, WF_LIMITS.short), system: t(a.system, WF_LIMITS.short), detail: t(a.detail, WF_LIMITS.detail),
    dependsOn: Array.isArray(a.dependsOn) ? a.dependsOn.filter((d): d is string => typeof d === "string").slice(0, MAX_ITEMS) : [],
    onFailure: FAILURE_MODES.some((f) => f.id === a.onFailure) ? String(a.onFailure) : "retry",
    retries: Math.max(0, Math.min(5, Math.round(Number(a.retries) || 0))),
  }));
  const ids = new Set(actions.map((a) => a.id));
  for (const a of actions) a.dependsOn = a.dependsOn.filter((d) => d !== a.id && ids.has(d));
  return {
    name: t(r.name, WF_LIMITS.name), purpose: t(r.purpose, WF_LIMITS.purpose), owner: t(r.owner, WF_LIMITS.owner), context: t(r.context, WF_LIMITS.context),
    triggers: arr(r.triggers).map((x, i) => ({ id: id(x.id, "t", i), kind: TRIGGER_KINDS.some((k) => k.id === x.kind) ? String(x.kind) : "manual", detail: t(x.detail, WF_LIMITS.detail) })),
    conditions: arr(r.conditions).map((x, i) => ({ id: id(x.id, "c", i), when: t(x.when, WF_LIMITS.detail), then: t(x.then, WF_LIMITS.detail), otherwise: t(x.otherwise, WF_LIMITS.detail) })),
    actions,
    dependencies: arr(r.dependencies).map((x, i) => ({ id: id(x.id, "d", i), system: t(x.system, WF_LIMITS.short), access: t(x.access, WF_LIMITS.detail) })),
    alertWho: t(r.alertWho, WF_LIMITS.short), fallback: t(r.fallback, WF_LIMITS.notes),
    timeoutMinutes: Math.max(1, Math.min(1440, Math.round(Number(r.timeoutMinutes) || 15))),
    idempotency: t(r.idempotency, WF_LIMITS.detail),
  };
}

export function cleanWorkflowPlan(raw: unknown): WorkflowPlan | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  if (r.kind !== "workflow") return null;
  return { kind: "workflow", request: cleanWorkflow(r.request), markdown: typeof r.markdown === "string" ? r.markdown.slice(0, 60000) : "", edited: r.edited === true, sections: [] };
}

/** What blocks compiling, in the person's terms. */
export function workflowProblems(r: WorkflowRequest): string[] {
  const out: string[] = [];
  if (!r.name.trim()) out.push("Give the workflow a name.");
  if (r.purpose.trim().length < 10) out.push("Describe what the workflow is for in at least 10 characters.");
  if (!r.triggers.some((x) => x.detail.trim())) out.push("Describe at least one trigger.");
  if (!r.actions.some((a) => a.name.trim())) out.push("Name at least one action.");
  if (order(r.actions).cycle) out.push("Some actions depend on each other in a loop. Remove one of those dependencies.");
  return out;
}

/** Actions in an order where each runs after everything it depends on; ties keep the order the person gave. */
function order(actions: WfAction[]): { list: WfAction[]; cycle: boolean } {
  const named = actions.filter((a) => a.name.trim());
  const ids = new Set(named.map((a) => a.id));
  const done = new Set<string>();
  const list: WfAction[] = [];
  while (list.length < named.length) {
    const next = named.find((a) => !done.has(a.id) && a.dependsOn.filter((d) => ids.has(d)).every((d) => done.has(d)));
    if (!next) return { list: [...list, ...named.filter((a) => !done.has(a.id))], cycle: true };
    done.add(next.id); list.push(next);
  }
  return { list, cycle: false };
}

const label = (opts: readonly { id: string; label: string }[], v: string) => opts.find((o) => o.id === v)?.label ?? v;
const line = (s: string) => s.replace(/\s*\n\s*/g, " ").trim();
const or = (s: string, fallback: string) => (line(s) ? line(s) : fallback);
const NOT_SET = "_Not specified._";

/** Deterministic: the same request always gives the same Markdown. */
export function compileWorkflow(r: WorkflowRequest): string {
  const { list: steps } = order(r.actions);
  const stepNo = new Map(steps.map((a, i) => [a.id, i + 1]));
  const triggers = r.triggers.filter((x) => x.detail.trim());
  const conditions = r.conditions.filter((c) => c.when.trim());
  const deps = r.dependencies.filter((d) => d.system.trim());
  const systems = [...new Set([...deps.map((d) => line(d.system)), ...steps.map((a) => line(a.system)).filter(Boolean)])];
  const undeclared = systems.filter((s) => !deps.some((d) => line(d.system).toLowerCase() === s.toLowerCase()));

  const md: string[] = [];
  md.push(`# ${line(r.name) || "Untitled workflow"} — Workflow Specification`, "");
  md.push("> **Specification only.** This document describes a workflow for a person or an automation tool to build. It is not executable automation: nothing in it runs, connects to an app or sends anything by itself.", "");
  md.push("## 1. Overview", "");
  md.push(`- **Purpose:** ${or(r.purpose, NOT_SET)}`);
  md.push(`- **Owner:** ${or(r.owner, NOT_SET)}`);
  md.push(`- **Steps:** ${steps.length} action${steps.length === 1 ? "" : "s"}, ${triggers.length} trigger${triggers.length === 1 ? "" : "s"}, ${conditions.length} condition${conditions.length === 1 ? "" : "s"}`);
  md.push(`- **Run time limit:** ${r.timeoutMinutes} minute${r.timeoutMinutes === 1 ? "" : "s"} per run`);
  if (line(r.context)) md.push("", "### Business context", "", line(r.context));
  md.push("");

  md.push("## 2. Triggers", "", "The workflow starts when **any** of these happens:", "");
  if (triggers.length === 0) md.push(NOT_SET);
  triggers.forEach((x, i) => md.push(`${i + 1}. **${label(TRIGGER_KINDS, x.kind)}:** ${line(x.detail)}`));
  md.push("");

  md.push("## 3. Conditions", "");
  if (conditions.length === 0) md.push("No conditions: every trigger runs all actions below.");
  else {
    md.push("Checked in order after the trigger, before the actions:", "");
    conditions.forEach((c, i) => {
      md.push(`${i + 1}. **If** ${line(c.when)}`);
      md.push(`   - **Then:** ${or(c.then, "continue with the actions below.")}`);
      md.push(`   - **Otherwise:** ${or(c.otherwise, "continue with the actions below.")}`);
    });
  }
  md.push("");

  md.push("## 4. Actions", "", "Run in this order; each starts only after every step it depends on has succeeded.", "");
  if (steps.length === 0) md.push(NOT_SET);
  steps.forEach((a, i) => {
    const after = a.dependsOn.map((d) => stepNo.get(d)).filter((n): n is number => !!n).sort((x, y) => x - y);
    md.push(`### Step ${i + 1}: ${line(a.name)}`, "");
    md.push(`- **System:** ${or(a.system, NOT_SET)}`);
    md.push(`- **Does:** ${or(a.detail, NOT_SET)}`);
    md.push(`- **Runs after:** ${after.length ? after.map((n) => `Step ${n}`).join(", ") : i === 0 ? "the trigger and conditions" : "the trigger and conditions (no dependency on other steps)"}`);
    md.push(`- **If it fails:** ${failureText(a)}`);
    md.push("");
  });

  md.push("## 5. Dependencies", "");
  if (deps.length === 0 && systems.length === 0) md.push(NOT_SET);
  deps.forEach((d) => md.push(`- **${line(d.system)}:** ${or(d.access, "access not described")}`));
  undeclared.forEach((s) => md.push(`- **${s}:** used by a step; access still to be described`));
  md.push("");

  md.push("## 6. Failure handling", "");
  md.push(`- **Alert:** ${or(r.alertWho, NOT_SET)}`);
  md.push(`- **Manual fallback:** ${or(r.fallback, NOT_SET)}`);
  md.push(`- **Duplicate protection:** ${or(r.idempotency, NOT_SET)}`);
  md.push(`- **Time limit:** a run still going after ${r.timeoutMinutes} minute${r.timeoutMinutes === 1 ? "" : "s"} is stopped and treated as failed.`);
  md.push("", "| Step | On failure | Retries |", "| --- | --- | --- |");
  steps.forEach((a, i) => md.push(`| ${i + 1}. ${line(a.name).replace(/\|/g, "/")} | ${label(FAILURE_MODES, a.onFailure)} | ${a.onFailure === "retry" ? a.retries : 0} |`));
  md.push("");

  const open = openQuestions(r, steps, triggers, undeclared);
  md.push("## 7. Open questions before building", "");
  if (open.length === 0) md.push("None found: every section above is filled in.");
  open.forEach((q) => md.push(`- [ ] ${q}`));
  md.push("");
  return md.join("\n");
}

function failureText(a: WfAction): string {
  switch (a.onFailure) {
    case "retry": return a.retries > 0 ? `retry up to ${a.retries} time${a.retries === 1 ? "" : "s"}, then alert and stop the run.` : "alert and stop the run.";
    case "skip": return "record the failure, skip this step and continue; steps that depend on it are skipped too.";
    case "stop": return "stop the run immediately and alert.";
    default: return "pause the run and hand it to a person to finish by hand.";
  }
}

function openQuestions(r: WorkflowRequest, steps: WfAction[], triggers: WfTrigger[], undeclared: string[]): string[] {
  const q: string[] = [];
  if (!r.owner.trim()) q.push("Who owns this workflow and approves changes to it?");
  steps.filter((a) => !a.system.trim()).forEach((a) => q.push(`Which system performs “${line(a.name)}”?`));
  undeclared.forEach((s) => q.push(`What access or account does ${s} need?`));
  if (!r.alertWho.trim()) q.push("Who is alerted when a run fails?");
  if (!r.fallback.trim()) q.push("What should a person do by hand if the workflow is down?");
  if (!r.idempotency.trim() && triggers.length > 0) q.push("How is the same trigger prevented from running the workflow twice?");
  return q;
}

export const specFileName = (name: string) => `${(name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "workflow").slice(0, 60)}-workflow-spec.md`;


/** A coherent fictional brief covering every Workflow Automation step, including conditions, systems and failure handling. */
export const sampleWorkflow = (): WorkflowRequest => ({
  name: "New repair booking follow-up",
  purpose: "Confirm every repair booking within minutes, reserve a mechanic slot and remind the customer the day before drop-off.",
  owner: "Workshop manager",
  context: "Spoke & Chain Cycles is a small fictional bicycle repair shop with three mechanics. Bookings arrive through the website form and need a confirmed slot before the bike is dropped off.",
  triggers: [
    { id: "t1", kind: "form", detail: "Repair booking form on the website is submitted" },
    { id: "t2", kind: "email", detail: "Customer replies to the booking confirmation asking to change the time" },
  ],
  conditions: [
    { id: "c1", when: "The bike is an e-bike", then: "Assign the e-bike certified mechanic", otherwise: "Assign the next free mechanic" },
  ],
  actions: [
    { id: "a1", name: "Reserve mechanic slot", system: "Google Calendar", detail: "Create a calendar event on the workshop calendar for the requested drop-off time", dependsOn: [], onFailure: "retry", retries: 2 },
    { id: "a2", name: "Send confirmation email", system: "Gmail", detail: "Email the customer their drop-off time and booking reference", dependsOn: ["a1"], onFailure: "retry", retries: 3 },
    { id: "a3", name: "Log the booking", system: "Google Sheets", detail: "Add a row with customer, bike, issue and slot to the bookings sheet", dependsOn: ["a1"], onFailure: "skip", retries: 0 },
    { id: "a4", name: "Send day-before reminder", system: "Gmail", detail: "Email a reminder the afternoon before drop-off", dependsOn: ["a2"], onFailure: "manual", retries: 0 },
  ],
  dependencies: [
    { id: "d1", system: "Google Calendar", access: "Edit access to the Workshop calendar" },
    { id: "d2", system: "Gmail", access: "Permission to send from bookings@spokechain.example" },
    { id: "d3", system: "Google Sheets", access: "Edit access to the Bookings sheet" },
  ],
  alertWho: "Workshop manager, by text message",
  fallback: "Front desk phones the customer and writes the booking in the paper diary.",
  timeoutMinutes: 15,
  idempotency: "Skip if a booking with the same reference already has a calendar slot.",
});

/** Fills only what is still empty; every answer the person typed or chose stays as it is. */
export function mergeSampleWorkflow(r: WorkflowRequest, touched: ReadonlySet<string>): { next: WorkflowRequest; filled: number; kept: number } {
  const s = sampleWorkflow();
  const next: WorkflowRequest = { ...r };
  let filled = 0, kept = 0;
  for (const k of ["name", "purpose", "owner", "context", "alertWho", "fallback", "idempotency"] as const) {
    if (r[k].trim()) kept++; else { next[k] = s[k]; filled++; }
  }
  if (r.triggers.some((x) => x.detail.trim())) kept++; else { next.triggers = s.triggers; filled++; }
  if (r.conditions.some((x) => x.when.trim())) kept++; else { next.conditions = s.conditions; filled++; }
  if (r.actions.some((x) => x.name.trim())) kept++; else { next.actions = s.actions; filled++; }
  if (r.dependencies.some((x) => x.system.trim())) kept++; else { next.dependencies = s.dependencies; filled++; }
  if (touched.has("timeoutMinutes")) kept++; else { next.timeoutMinutes = s.timeoutMinutes; filled++; }
  return { next, filled, kept };
}

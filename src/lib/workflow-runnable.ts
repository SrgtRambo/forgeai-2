// The compiler that turns a guided WorkflowRequest (what the
// Studio builder collects) into a runnable workflow definition in
// the runner's exact schema — plus the strict validation that keeps
// an unrunnable workflow from ever being saved as runnable.
//
// The runner's action types are its own names (send_email,
// create_calendar_event, post_slack); the dispatcher maps them to
// its canonical action names (send_email, create_event,
// post_message) — the only three connector actions that exist.
// Nothing here invents an action, a trigger, or a payload field.
//
// Honesty rules, enforced here and nowhere else:
// - email / record triggers cannot fire in the cloud (no Gmail
//   watch event reaches this app; no record-change events exist),
//   so a brief asking for one is compiled to the closest runnable
//   equivalent — a manual trigger, started by a person — and the
//   substitution is reported in `notes`, never hidden.
// - schedule triggers are compiled as-is but only run once
//   CRON_SECRET is set in Foundable Secrets and an external caller
//   hits POST /api/workflows/cron; the note says so.
// - template refs and condition fields are checked against the
//   trigger's real payload shape (form: the submission fields the
//   submit hook actually sends; schedule: only triggeredAt/kind;
//   manual/webhook: caller-defined, accepted on trust with a note).
// - a workflow that fails validation returns workflow: null and
//   plain-language errors naming exactly what is unrunnable and why.
import { normalizeConditionField, orderActions, templateFields, triggerRunnability } from "./workflow-runner/runner";
import type {
  RunnableAction,
  RunnableActionType,
  RunnableCondition,
  RunnableWorkflow,
  TriggerKind,
} from "./workflow-runner/types";
import { CONDITION_OPS, TRIGGER_KINDS } from "./workflow-spec";
import type { WorkflowRequest } from "./workflow-spec";

export const RUNNABLE_ACTION_TYPES: readonly RunnableActionType[] = [
  "send_email",
  "create_calendar_event",
  "post_slack",
];

export const ACTION_LABELS: Record<RunnableActionType, string> = {
  send_email: "Send an email (Gmail)",
  create_calendar_event: "Create a calendar event (Google Calendar)",
  post_slack: "Post to Slack",
};

/** The config keys each action needs, in runner terms (the
 *  dispatcher takes startIso/endIso for calendar events). */
export const ACTION_INPUTS: Record<
  RunnableActionType,
  { key: string; label: string; required: boolean }[]
> = {
  send_email: [
    { key: "to", label: "To", required: true },
    { key: "subject", label: "Subject", required: true },
    { key: "text", label: "Message", required: true },
  ],
  create_calendar_event: [
    { key: "summary", label: "Title", required: true },
    { key: "startIso", label: "Starts", required: true },
    { key: "endIso", label: "Ends", required: true },
    { key: "description", label: "Details", required: false },
    { key: "attendeeEmail", label: "Guest email", required: false },
  ],
  post_slack: [
    { key: "text", label: "Message", required: true },
    { key: "channel", label: "Channel", required: false },
  ],
};

export interface TriggerPayloadShape {
  /** Exact dot paths a template or condition may reference. Empty
   *  when the shape is caller-defined (manual, webhook). */
  fields: string[];
  /** True when refs outside `fields` are rejected; false when the
   *  shape is caller-defined and refs are accepted on trust. */
  strict: boolean;
  /** Plain-language description, shown in the builder as a hint. */
  description: string;
}

/** What each trigger actually carries when it fires. Form is the
 *  submission the site submit hook builds (see
 *  handlers.server.ts createFormSubmissionTrigger); schedule is the
 *  cron call's { triggeredAt, kind }. Manual runs start with
 *  whatever payload the caller passes to POST /:id/run (empty when
 *  run from Studio); webhook runs carry the request JSON body. */
export const PAYLOAD_SHAPES: Record<TriggerKind, TriggerPayloadShape> = {
  form: {
    fields: [
      "submission.id",
      "submission.type",
      "submission.name",
      "submission.email",
      "submission.phone",
      "submission.message",
      "submission.bookingDate",
      "submission.bookingTime",
      "projectId",
    ],
    strict: true,
    description:
      "A form submission carries submission.name, submission.email, submission.phone, submission.message, submission.bookingDate, submission.bookingTime, plus projectId.",
  },
  manual: {
    fields: [],
    strict: false,
    description:
      "A manual run carries whatever payload you send when you run it — empty when run from Studio.",
  },
  webhook: {
    fields: [],
    strict: false,
    description: "A webhook run carries whatever JSON the caller posts to the webhook URL.",
  },
  schedule: {
    fields: ["triggeredAt", "kind"],
    strict: true,
    description: "A schedule run carries only triggeredAt and kind — no submission data.",
  },
  email: {
    fields: [],
    strict: false,
    description: "Email triggers cannot fire in the cloud — see the substitution note.",
  },
  record: {
    fields: [],
    strict: false,
    description: "Record triggers cannot fire in the cloud — see the substitution note.",
  },
};

const FIELD_RE = /^[a-zA-Z][\w.]*$/;
const looksLikeEmail = (v: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v);

export interface CompiledRunnable {
  workflow: Omit<RunnableWorkflow, "id" | "ownerUserId"> | null;
  errors: string[];
  /** Non-blocking: substitutions and set-up the owner still has to do. */
  notes: string[];
}

/** Compile a guided workflow request into the runner's schema.
 *  Returns workflow: null with plain-language errors when anything
 *  in it cannot run; notes record substitutions (email/record →
 *  manual) and set-up still needed (CRON_SECRET, connections). */
export function compileRunnableWorkflow(request: WorkflowRequest): CompiledRunnable {
  const errors: string[] = [];
  const notes: string[] = [];

  const name = request.name.trim();
  if (!name) errors.push("Give the workflow a name.");

  // --- Trigger: one kind, and email/record become manual. ---
  const kind = request.trigger.kind as TriggerKind;
  if (!TRIGGER_KINDS.some((k) => k.id === kind)) {
    errors.push("Choose a trigger kind.");
    return { workflow: null, errors, notes };
  }
  let effectiveKind = kind;
  if (kind === "email" || kind === "record") {
    const label = TRIGGER_KINDS.find((k) => k.id === kind)?.label ?? kind;
    notes.push(
      `Your brief asked for a ${label.toLowerCase()} trigger, which cannot fire in the cloud — ` +
        (kind === "email"
          ? "no Gmail watch event reaches this app. This workflow runs when a person starts it instead (manual trigger)."
          : "no record-change events exist in this app. This workflow runs when a person starts it instead (manual trigger)."),
    );
    effectiveKind = "manual";
  }
  if (effectiveKind === "schedule") {
    notes.push(
      "Schedule triggers run only once CRON_SECRET is set in Foundable Secrets and an external caller " +
        "(cron-job.org / GitHub Actions) hits POST /api/workflows/cron. There is no native Workers cron trigger in this repo.",
    );
  }
  const shape = PAYLOAD_SHAPES[effectiveKind];
  const triggerConfig: Record<string, unknown> = {};
  if (effectiveKind === "form") {
    const projectId = request.trigger.projectId?.trim() ?? "";
    if (!projectId) {
      errors.push("A form trigger needs the site (project) it watches — add the project id.");
    }
  }
  if (effectiveKind === "schedule") {
    const minutes = request.trigger.intervalMinutes;
    if (!Number.isFinite(minutes) || (minutes as number) <= 0) {
      errors.push("A schedule trigger needs how often it runs, in minutes.");
    } else {
      triggerConfig.intervalMinutes = Math.round(minutes as number);
    }
  }

  const checkRef = (field: string, where: string): void => {
    if (!shape.strict) return;
    if (!shape.fields.includes(field)) {
      errors.push(
        `${where} uses "${field}", but a ${effectiveKind} run never carries that field. ` +
          (effectiveKind === "form"
            ? "Form runs carry submission.name, submission.email, submission.phone, submission.message, submission.bookingDate, submission.bookingTime, and projectId."
            : "Schedule runs carry only triggeredAt and kind."),
      );
    }
  };

  // --- Conditions: real fields, real comparisons. ---
  const conditions: RunnableCondition[] = [];
  for (const c of request.conditions) {
    const rawField = c.field.trim();
    // Templates use {{payload.…}}, so a condition written as
    // "payload.submission.email" is the easy mistake — normalise it
    // to the bare field name and say so, instead of saving a
    // condition that would silently never match at run time.
    const field = normalizeConditionField(rawField);
    if (field !== rawField) {
      notes.push(
        `Condition field "${rawField}" was saved as "${field}" — conditions use field names without the payload. prefix (templates in actions use {{payload.…}}).`,
      );
    }
    if (!field) {
      errors.push("Each condition needs a field to check.");
      continue;
    }
    if (!FIELD_RE.test(field)) {
      errors.push(`"${field}" is not a valid field name — use dot paths like submission.email.`);
      continue;
    }
    if (!(CONDITION_OPS as readonly string[]).includes(c.op)) {
      errors.push(`Condition on "${field}" needs a valid comparison.`);
      continue;
    }
    if (c.op !== "exists" && !c.value.trim()) {
      errors.push(`Condition on "${field}" needs a value to compare against.`);
      continue;
    }
    checkRef(field, `Condition on "${field}"`);
    conditions.push({
      field,
      op: c.op as RunnableCondition["op"],
      ...(c.op === "exists" ? {} : { value: c.value.trim() }),
    });
  }

  // --- Actions: only the three real connector actions, with the
  // inputs the dispatcher actually needs. ---
  const named = request.actions.filter((a) => a.name.trim() || a.type);
  if (named.length === 0) errors.push("Add at least one action.");
  const actions: RunnableAction[] = [];
  const seenIds = new Set<string>();
  for (let i = 0; i < named.length; i++) {
    const a = named[i]!;
    const label = a.name.trim() || ACTION_LABELS[a.type as RunnableActionType] || `Action ${i + 1}`;
    if (!a.type || !(RUNNABLE_ACTION_TYPES as readonly string[]).includes(a.type)) {
      errors.push(
        `"${label}" needs a real action — send an email, create a calendar event, or post to Slack.`,
      );
      continue;
    }
    const type = a.type as RunnableActionType;
    const config: Record<string, unknown> = {};
    for (const input of ACTION_INPUTS[type]) {
      const raw =
        typeof a.config[input.key] === "string" ? (a.config[input.key] as string).trim() : "";
      if (input.required && !raw) {
        errors.push(`"${label}" needs ${input.label.toLowerCase() || input.key} filled in.`);
        continue;
      }
      if (raw) config[input.key] = raw;
    }
    const isTemplate = (v: string) => v.includes("{{");
    if (
      type === "send_email" &&
      typeof config.to === "string" &&
      !isTemplate(config.to) &&
      !looksLikeEmail(config.to)
    ) {
      errors.push(
        `"${label}" needs a valid email address in To (or a {{payload.field}} template).`,
      );
    }
    for (const key of ["startIso", "endIso"] as const) {
      if (
        type === "create_calendar_event" &&
        typeof config[key] === "string" &&
        !isTemplate(config[key] as string) &&
        !Number.isFinite(Date.parse(config[key] as string))
      ) {
        errors.push(
          `"${label}" needs a real date-time for ${key === "startIso" ? "Starts" : "Ends"} (or a {{payload.field}} template).`,
        );
      }
    }
    if (
      type === "create_calendar_event" &&
      typeof config.startIso === "string" &&
      typeof config.endIso === "string" &&
      !isTemplate(config.startIso) &&
      !isTemplate(config.endIso) &&
      Date.parse(config.startIso) >= Date.parse(config.endIso)
    ) {
      errors.push(`"${label}" ends before it starts — Ends must be after Starts.`);
    }
    for (const ref of templateFields(config)) checkRef(ref, `"${label}"`);
    const id = /^[a-z0-9]{1,24}$/i.test(a.id) ? a.id : `a${i + 1}`;
    if (seenIds.has(id)) {
      errors.push(`Two actions share the id "${id}".`);
      continue;
    }
    seenIds.add(id);
    actions.push({
      id,
      type,
      config,
      dependsOn: Array.isArray(a.dependsOn)
        ? a.dependsOn.filter((d): d is string => typeof d === "string")
        : [],
      onFailure: ["retry", "skip", "stop", "manual"].includes(a.onFailure)
        ? (a.onFailure as RunnableAction["onFailure"])
        : "retry",
      retries: Math.max(0, Math.min(5, Math.round(Number(a.retries) || 0))),
    });
  }
  // dependsOn may name an action defined later in the list; keep only
  // ids that exist, after all actions are known.
  for (const a of actions) {
    a.dependsOn = (a.dependsOn as string[]).filter((d) => d !== a.id && seenIds.has(d));
  }
  if (actions.length > 0 && orderActions(actions).cycle) {
    errors.push("Some actions depend on each other in a loop. Remove one of those dependencies.");
  }

  const timeoutMinutes = Math.max(
    1,
    Math.min(1440, Math.round(Number(request.timeoutMinutes) || 15)),
  );

  if (errors.length > 0) return { workflow: null, errors, notes };
  const workflow: Omit<RunnableWorkflow, "id" | "ownerUserId"> = {
    name,
    enabled: true,
    trigger: { kind: effectiveKind, config: triggerConfig },
    conditions,
    actions,
    timeoutMinutes,
  };
  if (effectiveKind === "form") {
    workflow.projectId = request.trigger.projectId!.trim();
  }
  return { workflow, errors: [], notes };
}

/** The runner's live-ness verdict for a compiled workflow's
 *  trigger, in the API's own words — the builder renders this
 *  verbatim and never guesses. */
export function runnableVerdict(
  kind: TriggerKind,
  opts: { cronConfigured: boolean },
): { runnable: boolean; reason: string } {
  return triggerRunnability(kind, opts);
}

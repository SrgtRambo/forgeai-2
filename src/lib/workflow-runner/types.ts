// Cloud Workflow Runner: the types a runnable workflow is made of.
//
// This is the executable counterpart of the Workflow Specification in
// src/lib/workflow-spec.ts (TRIGGER_KINDS, FAILURE_MODES, the
// dependency-order style). The spec compiles what a person describes
// into Markdown; this module describes what the runner executes.
// A RunnableWorkflow is stored as the `definition` jsonb of one
// forge_workflows row (see supabase/migrations/20261203_forge_workflows.sql).
import type { TRIGGER_KINDS } from "../workflow-spec";

/** Every trigger kind the Studio offers. Copied from workflow-spec's
 *  TRIGGER_KINDS so the runner and the spec can never drift apart in
 *  spelling; the runnability of each kind lives in runner.ts
 *  (triggerRunnability) — a kind with no working cloud path is
 *  reported unrunnable, never presented as live. */
export type TriggerKind = (typeof TRIGGER_KINDS)[number]["id"];

export type ConditionOp = "equals" | "contains" | "greater_than" | "less_than" | "exists";

export interface RunnableCondition {
  field: string;
  op: ConditionOp;
  value?: string;
}

export type RunnableActionType = "send_email" | "create_calendar_event" | "post_slack";

export interface RunnableAction {
  id: string;
  type: RunnableActionType;
  /** Values may contain {{payload.field}} templates; the runner
   *  interpolates them from the trigger payload before dispatch.
   *  Expected keys per type (the connector dispatcher maps them):
   *  - send_email: { to, subject, text }
   *  - create_calendar_event: { summary, description?, startIso, endIso, attendeeEmail? }
   *    (startIso/endIso are ISO-8601 date-times — the dispatcher's
   *    input shape in src/lib/connectors/dispatch.ts)
   *  - post_slack: { channel, text } */
  config: Record<string, unknown>;
  dependsOn: string[];
  onFailure: "retry" | "skip" | "stop" | "manual";
  retries: number;
}

export interface RunnableWorkflow {
  id: string;
  ownerUserId: string;
  /** The generated site this workflow watches, for form triggers.
   *  Undefined for owner-wide workflows (manual, schedule, webhook). */
  projectId?: string;
  name: string;
  enabled: boolean;
  trigger: { kind: TriggerKind; config: Record<string, unknown> };
  conditions: RunnableCondition[];
  actions: RunnableAction[];
  /** Per-run time limit; a run still going after this is stopped. */
  timeoutMinutes: number;
  /** Only for webhook triggers: the secret token is stored in the
   *  forge_workflows row (webhook_token column), never in the
   *  definition, and is returned once, at creation, never in lists. */
  webhookToken?: string;
}

export type RunStatus = "succeeded" | "failed" | "partial" | "skipped";

export type StepStatus = "succeeded" | "failed" | "skipped";

export interface RunStep {
  actionId: string;
  status: StepStatus;
  /** The provider-side id of the thing the action created (Gmail
   *  message id, Calendar event id, Slack message ts), when the
   *  dispatcher reports one. */
  providerId?: string;
  /** Slack only: which path delivered the message — the Foundable
   *  connection or the stored webhook (R40). */
  via?: "connection" | "webhook";
  error?: string;
  attempts: number;
}

export interface RunRecord {
  id: string;
  workflowId: string;
  status: RunStatus;
  /** "skipped" when the conditions did not pass: the run is recorded,
   *  never silently dropped, and never recorded as succeeded. */
  triggerKind: TriggerKind;
  /** Short human-readable slice of the trigger payload (≤ 200 chars). */
  payloadSummary: string;
  startedAt: string;
  finishedAt: string;
  steps: RunStep[];
  /** True when an action failed with onFailure "manual": a person has
   *  to finish the run by hand. */
  needsAttention: boolean;
  /** Plain-language note: why a run was skipped, what needs a person,
   *  or why it failed before any action ran. */
  note?: string;
}

/** What the API returns for one workflow: the stored definition plus
 *  whether its trigger can actually fire in the cloud right now.
 *  The Studio UI renders `runnable: false` workflows as "not live
 *  yet" with `runnableReason` as the explanation — it must never
 *  present them as working. */
export interface WorkflowResponse {
  id: string;
  ownerUserId: string;
  projectId?: string;
  name: string;
  enabled: boolean;
  trigger: { kind: TriggerKind; config: Record<string, unknown> };
  conditions: RunnableCondition[];
  actions: RunnableAction[];
  timeoutMinutes: number;
  runnable: boolean;
  runnableReason: string;
  createdAt: string;
  updatedAt: string;
  /** Creation response only, for webhook triggers: the secret token
   *  and the URL to call with it. Never returned by list/get. */
  webhookToken?: string;
  webhookUrl?: string;
}

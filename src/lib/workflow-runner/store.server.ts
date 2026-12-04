// Workflow storage: reads/writes for forge_workflows and
// forge_workflow_runs (supabase/migrations/20261203_forge_workflows.sql).
//
// Handler-factory pattern, like site-submissions.server.ts: these
// functions take the minimal Supabase-client slice (SubmissionsDb —
// the same from/select/insert/update shape the other handlers use),
// so tests inject an in-memory fake. The real routes pass
// serverBackend() (service role, so RLS is skipped server-side and
// ownership is enforced here in code).
//
// Missing tables are tolerated everywhere: until Ted applies the
// migration in the live DB, every read answers { unavailable: true }
// and every write is a silent no-op — the API turns that into
// "workflows unavailable, migration pending" and nothing executes:
// without the workflows table no workflow can be loaded, so create,
// list, run, trigger and cron all answer 503. (insertRun's
// best-effort insert only matters once the tables exist — a run whose
// record insert fails is still returned to its caller; that state
// cannot occur while the migration is missing, since both tables
// come from the same migration.) A missing table is detected from
// Supabase's "does not exist" error text (the DbResult error shape
// carries no code).
import type { SubmissionsDb } from "../site-submissions.server";
import type { RunRecord, RunnableWorkflow, TriggerKind } from "./types";
import { isMissingTableError } from "../db-errors";

export { isMissingTableError } from "../db-errors";

export const WORKFLOWS_TABLE = "forge_workflows";
export const RUNS_TABLE = "forge_workflow_runs";

export type StoreResult<T> =
  | { ok: true; value: T }
  | { ok: false; unavailable: true; missingTable: boolean };

const unavailableFor = (error: { message: string } | null | undefined) =>
  ({ ok: false, unavailable: true, missingTable: isMissingTableError(error) }) as const;

/** One stored workflow row, as the API returns it (definition jsonb
 *  flattened, webhook token never included). */
export interface StoredWorkflow {
  id: string;
  ownerUserId: string;
  projectId?: string;
  name: string;
  enabled: boolean;
  trigger: { kind: TriggerKind; config: Record<string, unknown> };
  conditions: RunnableWorkflow["conditions"];
  actions: RunnableWorkflow["actions"];
  timeoutMinutes: number;
  createdAt: string;
  updatedAt: string;
  /** Present only when the caller asked for it (creation response):
   *  the token is stored in the row's webhook_token column and is
   *  never returned by list/get. */
  webhookToken?: string;
}

function rowToWorkflow(row: Record<string, unknown>): StoredWorkflow {
  const def = (row.definition ?? {}) as Record<string, unknown>;
  const trigger = (def.trigger ?? {}) as Record<string, unknown>;
  return {
    id: String(row.id),
    ownerUserId: String(row.owner_id),
    ...(typeof row.project_id === "string" && row.project_id ? { projectId: row.project_id } : {}),
    name: String(def.name ?? row.name ?? ""),
    enabled: row.enabled !== false,
    trigger: {
      kind: (trigger.kind as TriggerKind) ?? "manual",
      config:
        trigger.config && typeof trigger.config === "object"
          ? (trigger.config as Record<string, unknown>)
          : {},
    },
    conditions: Array.isArray(def.conditions) ? (def.conditions as StoredWorkflow["conditions"]) : [],
    actions: Array.isArray(def.actions) ? (def.actions as StoredWorkflow["actions"]) : [],
    timeoutMinutes: typeof def.timeoutMinutes === "number" ? def.timeoutMinutes : 15,
    createdAt: String(row.created_at ?? ""),
    updatedAt: String(row.updated_at ?? ""),
  };
}

function rowToRun(row: Record<string, unknown>): RunRecord {
  return {
    id: String(row.id),
    workflowId: String(row.workflow_id),
    status: (row.status as RunRecord["status"]) ?? "failed",
    triggerKind: (row.trigger_kind as TriggerKind) ?? "manual",
    payloadSummary: String(row.payload_summary ?? ""),
    startedAt: String(row.started_at ?? ""),
    finishedAt: String(row.finished_at ?? ""),
    steps: Array.isArray(row.steps) ? (row.steps as RunRecord["steps"]) : [],
    needsAttention: row.needs_attention === true,
    ...(typeof row.note === "string" && row.note ? { note: row.note } : {}),
  };
}

export function toRunnableWorkflow(stored: StoredWorkflow): RunnableWorkflow {
  return {
    id: stored.id,
    ownerUserId: stored.ownerUserId,
    ...(stored.projectId ? { projectId: stored.projectId } : {}),
    name: stored.name,
    enabled: stored.enabled,
    trigger: stored.trigger,
    conditions: stored.conditions,
    actions: stored.actions,
    timeoutMinutes: stored.timeoutMinutes,
  };
}

/** List one owner's workflows, newest first. */
export async function listWorkflows(
  db: SubmissionsDb,
  ownerUserId: string,
): Promise<StoreResult<StoredWorkflow[]>> {
  try {
    const { data, error } = await db
      .from(WORKFLOWS_TABLE)
      .select("id, owner_id, project_id, name, enabled, definition, created_at, updated_at")
      .eq("owner_id", ownerUserId)
      .order("created_at", { ascending: false })
      .limit(100);
    if (error) return unavailableFor(error);
    return { ok: true, value: ((data ?? []) as Record<string, unknown>[]).map(rowToWorkflow) };
  } catch {
    return unavailableFor(null);
  }
}

/** One workflow when the caller owns it, else null (unknown id and
 *  not-the-owner answer identically). */
export async function getWorkflow(
  db: SubmissionsDb,
  ownerUserId: string,
  workflowId: string,
): Promise<StoreResult<StoredWorkflow | null>> {
  try {
    const { data, error } = await db
      .from(WORKFLOWS_TABLE)
      .select("id, owner_id, project_id, name, enabled, definition, created_at, updated_at")
      .eq("id", workflowId)
      .maybeSingle();
    if (error) return unavailableFor(error);
    if (!data) return { ok: true, value: null };
    const row = data as Record<string, unknown>;
    if (row.owner_id !== ownerUserId) return { ok: true, value: null };
    return { ok: true, value: rowToWorkflow(row) };
  } catch {
    return unavailableFor(null);
  }
}

/** Insert a workflow row. The definition jsonb carries the whole
 *  runnable shape; the webhook token lives in its own column so it
 *  is never returned by a list. The id comes back from the insert. */
export async function insertWorkflow(
  db: SubmissionsDb,
  args: {
    ownerUserId: string;
    workflow: Omit<RunnableWorkflow, "id" | "ownerUserId">;
    webhookToken: string | null;
  },
): Promise<StoreResult<StoredWorkflow & { webhookToken?: string }>> {
  const definition = {
    name: args.workflow.name,
    trigger: args.workflow.trigger,
    conditions: args.workflow.conditions,
    actions: args.workflow.actions,
    timeoutMinutes: args.workflow.timeoutMinutes,
  };
  try {
    const { data, error } = await db
      .from(WORKFLOWS_TABLE)
      .insert({
        owner_id: args.ownerUserId,
        ...(args.workflow.projectId ? { project_id: args.workflow.projectId } : {}),
        name: args.workflow.name,
        enabled: args.workflow.enabled,
        definition,
        ...(args.webhookToken ? { webhook_token: args.webhookToken } : {}),
      })
      .select("id, owner_id, project_id, name, enabled, definition, created_at, updated_at")
      .single();
    if (error) return unavailableFor(error);
    if (!data) return unavailableFor(null);
    const stored = rowToWorkflow(data as Record<string, unknown>);
    return {
      ok: true,
      value: { ...stored, ...(args.webhookToken ? { webhookToken: args.webhookToken } : {}) },
    };
  } catch {
    return unavailableFor(null);
  }
}

/** Flip one owned workflow on/off. Returns the updated row, or null
 *  when the id is unknown / not the caller's. */
export async function updateWorkflowEnabled(
  db: SubmissionsDb,
  ownerUserId: string,
  workflowId: string,
  enabled: boolean,
): Promise<StoreResult<StoredWorkflow | null>> {
  const found = await getWorkflow(db, ownerUserId, workflowId);
  if (!found.ok) return found;
  if (!found.value) return { ok: true, value: null };
  try {
    const { data, error } = await db
      .from(WORKFLOWS_TABLE)
      .update({ enabled, updated_at: new Date().toISOString() })
      .eq("id", workflowId)
      .select("id, owner_id, project_id, name, enabled, definition, created_at, updated_at")
      .single();
    if (error) return unavailableFor(error);
    if (!data) return { ok: true, value: null };
    return { ok: true, value: rowToWorkflow(data as Record<string, unknown>) };
  } catch {
    return unavailableFor(null);
  }
}

/** Enabled workflows for one trigger kind (optionally scoped to one
 *  project). Used by the form-submission hook and the cron endpoint.
 *  Disabled workflows never run from a trigger. */
export async function listEnabledWorkflowsForTrigger(
  db: SubmissionsDb,
  ownerUserId: string,
  kind: TriggerKind,
  projectId?: string,
): Promise<StoreResult<StoredWorkflow[]>> {
  const listed = await listWorkflows(db, ownerUserId);
  if (!listed.ok) return listed;
  return {
    ok: true,
    value: listed.value.filter(
      (w) =>
        w.enabled &&
        w.trigger.kind === kind &&
        (projectId === undefined || w.projectId === undefined || w.projectId === projectId),
    ),
  };
}

/** Record one finished run. Best-effort, once the tables exist: a
 *  failed write answers { recorded: false } and the caller still
 *  returns the run to whoever started it — the run happened, it just
 *  was not logged. That only applies after the migration is applied:
 *  while it is missing, no run can start at all (the workflow row
 *  cannot load), so nothing executes. Never throws. */
export async function insertRun(
  db: SubmissionsDb,
  run: RunRecord,
  ownerUserId: string,
): Promise<{ recorded: boolean }> {
  try {
    const { error } = await db
      .from(RUNS_TABLE)
      .insert({
        id: run.id,
        workflow_id: run.workflowId,
        owner_id: ownerUserId,
        status: run.status,
        trigger_kind: run.triggerKind,
        payload_summary: run.payloadSummary,
        note: run.note ?? null,
        needs_attention: run.needsAttention,
        steps: run.steps,
        started_at: run.startedAt,
        finished_at: run.finishedAt,
      })
      .select("id")
      .single();
    return { recorded: !error };
  } catch {
    return { recorded: false };
  }
}

/** Runs for one owned workflow, newest first. The ownership check
 *  runs first: an unknown id or another owner's id answers null
 *  (the handler turns that into 404). */
export async function listRuns(
  db: SubmissionsDb,
  ownerUserId: string,
  workflowId: string,
): Promise<StoreResult<RunRecord[] | null>> {
  const found = await getWorkflow(db, ownerUserId, workflowId);
  if (!found.ok) return found;
  if (!found.value) return { ok: true, value: null };
  try {
    const { data, error } = await db
      .from(RUNS_TABLE)
      .select("id, workflow_id, status, trigger_kind, payload_summary, note, needs_attention, steps, started_at, finished_at")
      .eq("workflow_id", workflowId)
      .order("created_at", { ascending: false })
      .limit(100);
    if (error) return unavailableFor(error);
    return { ok: true, value: ((data ?? []) as Record<string, unknown>[]).map(rowToRun) };
  } catch {
    return unavailableFor(null);
  }
}

/** The most recent run for one workflow (for the cron "due" check),
 *  or null when it never ran. A missing runs table answers null —
 *  the workflow is then due. */
export async function latestRun(
  db: SubmissionsDb,
  workflowId: string,
): Promise<RunRecord | null> {
  try {
    const { data, error } = await db
      .from(RUNS_TABLE)
      .select("id, workflow_id, status, trigger_kind, payload_summary, note, needs_attention, steps, started_at, finished_at")
      .eq("workflow_id", workflowId)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (error || !data) return null;
    return rowToRun(data as Record<string, unknown>);
  } catch {
    return null;
  }
}

/** The owner of one project (forge_projects.user_id), or null when
 *  the project is unknown. Used by the form-submission hook, which
 *  runs with no signed-in user. */
export async function projectOwner(
  db: SubmissionsDb,
  projectId: string,
): Promise<string | null> {
  try {
    const { data, error } = await db
      .from("forge_projects")
      .select("id, user_id")
      .eq("id", projectId)
      .maybeSingle();
    if (error || !data) return null;
    const userId = (data as { user_id?: unknown }).user_id;
    return typeof userId === "string" ? userId : null;
  } catch {
    return null;
  }
}

/** Read one workflow's stored webhook token (for the signed trigger
 *  endpoint). Returns null when the id is unknown or the workflow
 *  has no token; the handler answers 404 either way. */
export async function workflowWebhookToken(
  db: SubmissionsDb,
  workflowId: string,
): Promise<string | null> {
  try {
    const { data, error } = await db
      .from(WORKFLOWS_TABLE)
      .select("id, webhook_token")
      .eq("id", workflowId)
      .maybeSingle();
    if (error || !data) return null;
    const token = (data as { webhook_token?: unknown }).webhook_token;
    return typeof token === "string" && token ? token : null;
  } catch {
    return null;
  }
}

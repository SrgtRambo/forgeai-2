// Workflow API handlers (server).
//
// Handler factories take their dependencies (a Supabase client, an
// authenticate function, the connector dispatcher) so tests inject
// fakes — serverBackend() and the real dispatcher are never hard-coded
// inside the handler logic. The thin TanStack routes in
// src/routes/api/workflows/ wire the real ones.
//
// Contract (the Studio UI agent consumes exactly this):
// - POST /api/workflows { name, trigger, conditions, actions, projectId? }
//   → 201 { workflow } (webhook workflows also carry webhookToken +
//   webhookUrl, once, at creation — never in lists).
// - GET /api/workflows → { workflows }
// - GET /api/workflows/:id/runs → { runs }
// - POST /api/workflows/:id/run { payload? } → { run }
// - PATCH /api/workflows/:id { enabled } → { workflow }
// - POST /api/workflows/cron (x-cron-secret) → { checked, ran, skipped }
// - POST /api/workflows/trigger/:id (x-workflow-token) → { run }
//
// Every workflow object carries `runnable` + `runnableReason`
// (runner.ts triggerRunnability): a trigger kind with no working
// cloud path is reported unrunnable, never presented as live.
//
// Missing tables (migration pending): reads answer 503
// "Workflows are unavailable — the migration has not been applied
// yet.", and no run executes at all — create, list, run, trigger and
// cron all answer 503, because no workflow row can load without the
// table. (A run whose record insert fails is still returned to its
// caller once the tables exist; that best-effort path cannot occur
// while the migration is missing.)
import { cleanRunnableWorkflow, runWorkflow, triggerRunnability } from "./runner";
import type { DispatchConnectorAction } from "./runner";
import {
  getWorkflow,
  insertRun,
  insertWorkflow,
  latestRun,
  listEnabledWorkflowsForTrigger,
  listRuns,
  listWorkflows,
  projectOwner,
  toRunnableWorkflow,
  updateWorkflowEnabled,
  workflowWebhookToken,
  type StoredWorkflow,
} from "./store.server";
import type { SubmissionsDb } from "../site-submissions.server";
import type { RunRecord, RunnableWorkflow, TriggerKind, WorkflowResponse } from "./types";

export interface WorkflowHandlerDeps {
  db: SubmissionsDb;
  /** The signed-in user's id for a bearer token, or null. Only the
   *  owner routes need it. */
  authenticate?: (token: string) => Promise<string | null>;
  /** The connector dispatcher (fake in tests; getDispatcher() in the
   *  real routes). Required for any route that executes a run. */
  dispatch: DispatchConnectorAction;
  now?: () => Date;
  /** True when CRON_SECRET is set in the server environment. The
   *  cron route itself compares the secret; this only feeds the
   *  schedule `runnable` flag in workflow responses. */
  cronConfigured?: boolean;
  /** The CRON_SECRET value itself, for the cron route. Unset → the
   *  cron endpoint refuses everything with 503. */
  cronSecret?: string;
}

const json = (status: number, body: Record<string, unknown>) =>
  Response.json(body, { status });

function bearerToken(request: Request): string | null {
  return /^Bearer (.+)$/.exec(request.headers.get("authorization") ?? "")?.[1] ?? null;
}

async function readJson(request: Request): Promise<unknown | null> {
  try {
    return await request.json();
  } catch {
    return null;
  }
}

/** The :id of a workflow URL, following the checkout.$sessionId
 *  route's convention (read from the request URL, no TanStack params
 *  plumbing). For /api/workflows/:id/run and /:id/runs the id is the
 *  segment before the trailing action word. */
export function pathId(request: Request): string {
  const parts = new URL(request.url).pathname.split("/").filter(Boolean);
  const last = parts[parts.length - 1] ?? "";
  if (last === "run" || last === "runs") return parts[parts.length - 2] ?? "";
  return last;
}

/** Constant-time-ish token comparison (no timing oracle on a short
 *  secret; length is checked first so compare stays bounded). */
function tokensEqual(a: string, b: string): boolean {
  if (a.length !== b.length || a.length === 0) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

function toResponse(
  stored: StoredWorkflow,
  cronConfigured: boolean,
  extra?: { webhookToken?: string; webhookUrl?: string },
): WorkflowResponse {
  const { runnable, reason } = triggerRunnability(stored.trigger.kind, { cronConfigured });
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
    runnable,
    runnableReason: reason,
    createdAt: stored.createdAt,
    updatedAt: stored.updatedAt,
    ...(extra?.webhookToken ? { webhookToken: extra.webhookToken } : {}),
    ...(extra?.webhookUrl ? { webhookUrl: extra.webhookUrl } : {}),
  };
}

/** The webhook URL for one workflow, from the request that created
 *  it (same origin as the app). */
function webhookUrl(request: Request, workflowId: string): string {
  return `${new URL(request.url).origin}/api/workflows/trigger/${workflowId}`;
}

function migrationPending(): Response {
  return json(503, {
    error: "Workflows are unavailable — the migration has not been applied yet.",
  });
}

async function authenticateOwner(
  deps: WorkflowHandlerDeps,
  request: Request,
): Promise<{ userId: string } | Response> {
  const token = bearerToken(request);
  if (!token || !deps.authenticate) {
    return json(401, { error: "Please sign in to manage workflows." });
  }
  let userId: string | null;
  try {
    userId = await deps.authenticate(token);
  } catch {
    return json(503, { error: "Sign-in could not be checked right now. Try again shortly." });
  }
  if (!userId) return json(401, { error: "Please sign in to manage workflows." });
  return { userId };
}

/** Execute one workflow and persist its run record best-effort.
 *  The record is returned either way; a missing runs table never
 *  fails the run. */
async function executeAndRecord(
  deps: WorkflowHandlerDeps,
  workflow: RunnableWorkflow,
  payload: Record<string, unknown>,
  sessionToken?: string,
): Promise<RunRecord> {
  const run = await runWorkflow(workflow, payload, {
    dispatch: deps.dispatch,
    ...(deps.now ? { now: deps.now } : {}),
  }, sessionToken ? { sessionToken } : {});
  await insertRun(deps.db, run, workflow.ownerUserId);
  return run;
}

export function createWorkflowHandlers(deps: WorkflowHandlerDeps) {
  const cronConfigured = deps.cronConfigured ?? false;

  /** POST /api/workflows — owner only. */
  async function handleCreate(request: Request): Promise<Response> {
    if (request.method !== "POST") return json(405, { error: "Use POST." });
    const auth = await authenticateOwner(deps, request);
    if (auth instanceof Response) return auth;
    const userId = auth.userId;
    const input = await readJson(request);
    if (input === null || typeof input !== "object" || Array.isArray(input)) {
      return json(400, { error: "That request could not be read." });
    }
    const { workflow, errors } = cleanRunnableWorkflow(input);
    if (!workflow) return json(400, { error: errors.join(" "), errors });
    const webhookToken =
      workflow.trigger.kind === "webhook" ? crypto.randomUUID() + crypto.randomUUID() : null;
    const inserted = await insertWorkflow(deps.db, {
      ownerUserId: userId,
      workflow,
      webhookToken,
    });
    if (!inserted.ok) {
      return inserted.missingTable
        ? migrationPending()
        : json(503, { error: "Workflows are unavailable right now. Try again shortly." });
    }
    const response = toResponse(inserted.value, cronConfigured);
    if (webhookToken) {
      return json(201, {
        workflow: response,
        webhookToken,
        webhookUrl: webhookUrl(request, inserted.value.id),
      });
    }
    return json(201, { workflow: response });
  }

  /** GET /api/workflows — owner only. */
  async function handleList(request: Request): Promise<Response> {
    if (request.method !== "GET") return json(405, { error: "Use GET." });
    const auth = await authenticateOwner(deps, request);
    if (auth instanceof Response) return auth;
    const listed = await listWorkflows(deps.db, auth.userId);
    if (!listed.ok) {
      return listed.missingTable
        ? migrationPending()
        : json(503, { error: "Workflows are unavailable right now. Try again shortly." });
    }
    return json(200, { workflows: listed.value.map((w) => toResponse(w, cronConfigured)) });
  }

  /** GET /api/workflows/:id/runs — owner only. */
  async function handleListRuns(request: Request): Promise<Response> {
    if (request.method !== "GET") return json(405, { error: "Use GET." });
    const auth = await authenticateOwner(deps, request);
    if (auth instanceof Response) return auth;
    const runs = await listRuns(deps.db, auth.userId, pathId(request));
    if (!runs.ok) {
      return runs.missingTable
        ? migrationPending()
        : json(503, { error: "Workflows are unavailable right now. Try again shortly." });
    }
    if (runs.value === null) {
      return json(404, { error: "That workflow could not be found." });
    }
    return json(200, { runs: runs.value });
  }

  /** POST /api/workflows/:id/run { payload? } — owner only, manual
   *  trigger. A disabled workflow answers 409 and does not run. */
  async function handleRun(request: Request): Promise<Response> {
    if (request.method !== "POST") return json(405, { error: "Use POST." });
    const auth = await authenticateOwner(deps, request);
    if (auth instanceof Response) return auth;
    const found = await getWorkflow(deps.db, auth.userId, pathId(request));
    if (!found.ok) {
      return found.missingTable
        ? migrationPending()
        : json(503, { error: "Workflows are unavailable right now. Try again shortly." });
    }
    if (!found.value) return json(404, { error: "That workflow could not be found." });
    if (!found.value.enabled) {
      return json(409, { error: "That workflow is turned off. Turn it on to run it." });
    }
    const input = await readJson(request);
    const payload =
      input && typeof input === "object" && !Array.isArray(input) &&
      (input as Record<string, unknown>).payload &&
      typeof (input as Record<string, unknown>).payload === "object"
        ? ((input as Record<string, unknown>).payload as Record<string, unknown>)
        : {};
    const run = await executeAndRecord(
      deps,
      toRunnableWorkflow(found.value),
      payload,
      bearerToken(request) ?? undefined,
    );
    return json(200, { run });
  }

  /** PATCH /api/workflows/:id { enabled } — owner only. */
  async function handlePatch(request: Request): Promise<Response> {
    if (request.method !== "PATCH") return json(405, { error: "Use PATCH." });
    const auth = await authenticateOwner(deps, request);
    if (auth instanceof Response) return auth;
    const input = await readJson(request);
    if (input === null || typeof input !== "object" || Array.isArray(input)) {
      return json(400, { error: "That request could not be read." });
    }
    const enabled = (input as Record<string, unknown>).enabled;
    if (enabled !== true && enabled !== false) {
      return json(400, { error: "Choose enabled true or false.", field: "enabled" });
    }
    const updated = await updateWorkflowEnabled(deps.db, auth.userId, pathId(request), enabled);
    if (!updated.ok) {
      return updated.missingTable
        ? migrationPending()
        : json(503, { error: "Workflows are unavailable right now. Try again shortly." });
    }
    if (!updated.value) return json(404, { error: "That workflow could not be found." });
    return json(200, { workflow: toResponse(updated.value, cronConfigured) });
  }

  /** POST /api/workflows/cron — guarded by the CRON_SECRET env var
   *  (header x-cron-secret). No Bearer auth: the caller is an
   *  external cron service, not a person. See CRON.md.
   *
   *  A schedule workflow is due when it has never run, or its last
   *  run finished more than trigger.config.intervalMinutes ago.
   *  intervalMinutes is the schedule: there is no cron-expression
   *  evaluator in this repo, and the external caller decides how
   *  often to knock. Workflows without an intervalMinutes are listed
   *  in `skipped` with the reason, never run. */
  async function handleCron(request: Request): Promise<Response> {
    if (request.method !== "POST") return json(405, { error: "Use POST." });
    if (!deps.cronSecret) {
      return json(503, { error: "Scheduled workflows are not configured — CRON_SECRET is not set." });
    }
    const presented = request.headers.get("x-cron-secret") ?? "";
    if (!tokensEqual(presented, deps.cronSecret)) {
      return json(401, { error: "That cron secret is not right." });
    }
    const now = deps.now?.() ?? new Date();
    const ran: Array<{ workflowId: string; run: RunRecord }> = [];
    const skipped: Array<{ workflowId: string; reason: string }> = [];
    // Cron runs are owner-scoped per workflow, so the owner list
    // comes from the workflows themselves: list every enabled
    // schedule workflow across owners via a service-role scan. The
    // store has no cross-owner list, so this scans the table through
    // the same db slice with no owner filter.
    let rows: Record<string, unknown>[];
    try {
      const { data, error } = await deps.db
        .from("forge_workflows")
        .select("id, owner_id, project_id, name, enabled, definition, created_at, updated_at")
        .eq("enabled", true)
        .order("created_at", { ascending: false })
        .limit(100);
      if (error) {
        return json(503, { error: "Scheduled workflows could not be listed right now." });
      }
      rows = (data ?? []) as Record<string, unknown>[];
    } catch {
      return json(503, { error: "Scheduled workflows could not be listed right now." });
    }
    // Map rows directly through the same shape the store returns
    // (kept in sync with store.server's rowToWorkflow).
    for (const row of rows) {
      const def = (row.definition ?? {}) as Record<string, unknown>;
      const trigger = (def.trigger ?? {}) as Record<string, unknown>;
      if (trigger.kind !== "schedule") continue;
      const id = String(row.id);
      const interval = Number((trigger.config as Record<string, unknown> | undefined)?.intervalMinutes);
      if (!Number.isFinite(interval) || interval <= 0) {
        skipped.push({ workflowId: id, reason: "No intervalMinutes in the schedule trigger." });
        continue;
      }
      const last = await latestRun(deps.db, id);
      if (last) {
        const lastMs = Date.parse(last.finishedAt);
        if (Number.isFinite(lastMs) && now.getTime() - lastMs < interval * 60 * 1000) {
          skipped.push({ workflowId: id, reason: "Not due yet." });
          continue;
        }
      }
      const workflow: RunnableWorkflow = {
        id,
        ownerUserId: String(row.owner_id),
        ...(typeof row.project_id === "string" && row.project_id ? { projectId: row.project_id } : {}),
        name: String(def.name ?? row.name ?? ""),
        enabled: true,
        trigger: {
          kind: "schedule",
          config:
            trigger.config && typeof trigger.config === "object"
              ? (trigger.config as Record<string, unknown>)
              : {},
        },
        conditions: Array.isArray(def.conditions) ? (def.conditions as RunnableWorkflow["conditions"]) : [],
        actions: Array.isArray(def.actions) ? (def.actions as RunnableWorkflow["actions"]) : [],
        timeoutMinutes: typeof def.timeoutMinutes === "number" ? def.timeoutMinutes : 15,
      };
      const run = await executeAndRecord(deps, workflow, {
        triggeredAt: now.toISOString(),
        kind: "schedule",
      });
      ran.push({ workflowId: id, run });
    }
    return json(200, { checked: rows.length, ran, skipped });
  }

  /** POST /api/workflows/trigger/:id — signed webhook trigger.
   *  Header x-workflow-token must equal the workflow's stored secret.
   *  The request JSON body IS the payload. Unknown id, wrong token,
   *  non-webhook kind and disabled all answer 404/409 without saying
   *  which (a wrong token must not confirm the workflow exists). */
  async function handleWebhookTrigger(request: Request): Promise<Response> {
    if (request.method !== "POST") return json(405, { error: "Use POST." });
    const workflowId = pathId(request);
    const token = request.headers.get("x-workflow-token") ?? "";
    const storedToken = await workflowWebhookToken(deps.db, workflowId);
    if (!storedToken || !tokensEqual(token, storedToken)) {
      return json(404, { error: "That workflow could not be found." });
    }
    const found = await getWorkflowByIdAnyOwner(deps.db, workflowId);
    if (!found.ok) {
      return found.missingTable
        ? migrationPending()
        : json(503, { error: "Workflows are unavailable right now. Try again shortly." });
    }
    if (!found.value) return json(404, { error: "That workflow could not be found." });
    if (found.value.trigger.kind !== "webhook" || !found.value.enabled) {
      return json(404, { error: "That workflow could not be found." });
    }
    const input = await readJson(request);
    const payload =
      input && typeof input === "object" && !Array.isArray(input)
        ? (input as Record<string, unknown>)
        : {};
    const run = await executeAndRecord(deps, toRunnableWorkflow(found.value), payload);
    return json(200, { run });
  }

  return { handleCreate, handleList, handleListRuns, handleRun, handlePatch, handleCron, handleWebhookTrigger };
}

/** One workflow by id without an owner check (webhook/cron paths
 *  authenticate by secret, not by session). Kept local to this file:
 *  owner routes must keep using getWorkflow above. */
async function getWorkflowByIdAnyOwner(db: SubmissionsDb, workflowId: string) {
  try {
    const { data, error } = await db
      .from("forge_workflows")
      .select("id, owner_id, project_id, name, enabled, definition, created_at, updated_at")
      .eq("id", workflowId)
      .maybeSingle();
    if (error) {
      return {
        ok: false as const,
        unavailable: true as const,
        missingTable: /does not exist/i.test(error.message) || /42P01/.test(error.message),
      };
    }
    if (!data) return { ok: true as const, value: null as StoredWorkflow | null };
    const row = data as Record<string, unknown>;
    const def = (row.definition ?? {}) as Record<string, unknown>;
    const trigger = (def.trigger ?? {}) as Record<string, unknown>;
    return {
      ok: true as const,
      value: {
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
      } as StoredWorkflow,
    };
  } catch {
    return { ok: false as const, unavailable: true as const, missingTable: false };
  }
}

/**
 * Form-submission trigger: the callback the site submit handler
 * calls (best-effort, after the submission row is stored). It finds
 * the project owner, loads that owner's enabled workflows with
 * trigger kind "form" scoped to this project, and runs each with a
 * payload built from the submission. A missing workflows table, a
 * dispatcher failure, or any throw is swallowed: the visitor's
 * submission must never fail because a workflow did.
 */
export function createFormSubmissionTrigger(deps: WorkflowHandlerDeps) {
  return async function onFormSubmission(args: {
    projectId: string;
    submissionId: string;
    type: string;
    name: string;
    email: string | null;
    phone: string | null;
    message: string;
    bookingDate: string | null;
    bookingTime: string | null;
  }): Promise<void> {
    try {
      const ownerUserId = await projectOwner(deps.db, args.projectId);
      if (!ownerUserId) return;
      const listed = await listEnabledWorkflowsForTrigger(deps.db, ownerUserId, "form", args.projectId);
      if (!listed.ok || listed.value.length === 0) return;
      const payload: Record<string, unknown> = {
        submission: {
          id: args.submissionId,
          type: args.type,
          name: args.name,
          email: args.email,
          phone: args.phone,
          message: args.message,
          bookingDate: args.bookingDate,
          bookingTime: args.bookingTime,
        },
        projectId: args.projectId,
      };
      for (const stored of listed.value) {
        try {
          await executeAndRecord(deps, toRunnableWorkflow(stored), payload);
        } catch {
          // One workflow failing never blocks the next.
        }
      }
    } catch {
      // Never fail the submission for a workflow problem.
    }
  };
}

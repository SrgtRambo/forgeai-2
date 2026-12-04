// Tests for the workflow API handlers, the cron + webhook trigger
// endpoints, and the form-submission trigger — with a fake Supabase
// client and a fake dispatcher. No database, no network, no connectors.
import { describe, expect, it } from "vitest";
import {
  createFormSubmissionTrigger,
  createWorkflowHandlers,
  type WorkflowHandlerDeps,
} from "../lib/workflow-runner/handlers.server";
import type { DispatchConnectorAction } from "../lib/workflow-runner/runner";
import type {
  DbResult,
  SubmissionQueryBuilder,
  SubmissionsDb,
  SubmissionTable,
} from "../lib/site-submissions.server";
import { createSubmitHandler } from "../lib/site-submissions.server";

// ── Fake Supabase client ────────────────────────────────────────────────
// In-memory tables; from().select/insert/update() with eq/order/limit,
// ending in maybeSingle()/single() or a bare await. Tables listed in
// `missing` answer "relation does not exist" on every terminal call,
// like a database where the migration has not been applied.

type Row = Record<string, unknown>;

class FakeQuery implements SubmissionQueryBuilder {
  private filters: Array<{ col: string; value: unknown }> = [];
  private orderBy: { col: string; ascending: boolean } | null = null;
  private limitN: number | null = null;

  constructor(
    private db: FakeDb,
    private table: string,
    private kind: "select" | "insert" | "update",
    private values: Row | Row[] | null = null,
  ) {}

  select(): SubmissionQueryBuilder {
    return this;
  }
  insert(values: Row | Row[]): SubmissionQueryBuilder {
    this.kind = "insert";
    this.values = values;
    return this;
  }
  update(values: Row): SubmissionQueryBuilder {
    this.kind = "update";
    this.values = values;
    return this;
  }
  upsert(values: Row | Row[], options?: { onConflict?: string }): SubmissionQueryBuilder {
    this.kind = "insert";
    this.values = values;
    void options;
    return this;
  }
  eq(column: string, value: unknown): SubmissionQueryBuilder {
    this.filters.push({ col: column, value });
    return this;
  }
  gte(column: string, value: unknown): SubmissionQueryBuilder {
    this.filters.push({ col: column, value: `gte:${String(value)}` });
    return this;
  }
  order(column: string, options?: { ascending?: boolean }): SubmissionQueryBuilder {
    this.orderBy = { col: column, ascending: options?.ascending ?? true };
    return this;
  }
  limit(n: number): SubmissionQueryBuilder {
    this.limitN = n;
    return this;
  }

  private rows(): Row[] {
    return this.db.tables[this.table] ?? (this.db.tables[this.table] = []);
  }
  private filtered(): Row[] {
    return this.rows().filter((r) =>
      this.filters.every((f) => {
        if (typeof f.value === "string" && f.value.startsWith("gte:")) {
          return String(r[f.col] ?? "") >= f.value.slice(4);
        }
        return r[f.col] === f.value;
      }),
    );
  }
  private sorted(rows: Row[]): Row[] {
    if (!this.orderBy) return rows;
    const { col, ascending } = this.orderBy;
    return [...rows].sort((a, b) => {
      const cmp = String(a[col] ?? "") < String(b[col] ?? "") ? -1 : 1;
      return ascending ? cmp : -cmp;
    });
  }

  private execute(): DbResult {
    if (this.db.missing.has(this.table)) {
      return { data: null, error: { message: `relation "public.${this.table}" does not exist` } };
    }
    if (this.kind === "insert") {
      const vals = Array.isArray(this.values) ? this.values : [this.values as Row];
      const now = new Date().toISOString();
      const inserted = vals.map((v, i) => ({
        id: (v.id as string) ?? `${this.table}-row-${this.rows().length + i + 1}`,
        ...v,
        created_at: (v.created_at as string) ?? now,
        updated_at: now,
      }));
      this.rows().push(...inserted);
      return { data: inserted, error: null };
    }
    if (this.kind === "update") {
      const targets = this.filtered();
      for (const row of targets) Object.assign(row, this.values);
      return { data: targets, error: null };
    }
    let out = this.sorted(this.filtered());
    if (this.limitN !== null) out = out.slice(0, this.limitN);
    return { data: out, error: null };
  }

  async maybeSingle(): Promise<DbResult> {
    const r = this.execute();
    if (r.error) return r;
    const rows = r.data as Row[];
    return { data: rows[0] ?? null, error: null };
  }
  async single(): Promise<DbResult> {
    const r = this.execute();
    if (r.error) return r;
    const rows = r.data as Row[];
    if (rows.length === 0) return { data: null, error: { message: "no rows" } };
    return { data: rows[0], error: null };
  }
  then<TResult1 = DbResult, TResult2 = never>(
    onfulfilled?: ((value: DbResult) => TResult1 | PromiseLike<TResult1>) | null,
    onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null,
  ): PromiseLike<TResult1 | TResult2> {
    return Promise.resolve(this.execute()).then(onfulfilled, onrejected);
  }
}

class FakeDb implements SubmissionsDb {
  tables: Record<string, Row[]> = {};
  missing = new Set<string>();
  from(table: string): SubmissionTable {
    const db = this;
    return {
      select: () => new FakeQuery(db, table, "select"),
      insert: (values: Row | Row[]) => new FakeQuery(db, table, "insert", values),
      update: (values: Row) => new FakeQuery(db, table, "update", values),
      upsert: (values: Row | Row[], options?: { onConflict?: string }) => {
        const q = new FakeQuery(db, table, "insert", values);
        return q.upsert(values, options);
      },
    } as unknown as SubmissionTable;
  }
}

const OWNER = "owner-1";
const OTHER = "owner-2";

function dispatchOk(calls: Array<{ action: unknown; ctx: unknown }>): DispatchConnectorAction {
  return async (action, ctx) => {
    calls.push({ action, ctx });
    return { ok: true, providerId: "prov-1" };
  };
}

function deps(over: Partial<WorkflowHandlerDeps> = {}): { deps: WorkflowHandlerDeps; db: FakeDb; calls: Array<{ action: unknown; ctx: unknown }> } {
  const db = new FakeDb();
  const calls: Array<{ action: unknown; ctx: unknown }> = [];
  const d: WorkflowHandlerDeps = {
    db,
    authenticate: async (token) => (token === "token-owner" ? OWNER : token === "token-other" ? OTHER : null),
    dispatch: dispatchOk(calls),
    cronConfigured: false,
    ...over,
  };
  return { deps: d, db, calls };
}

const req = (url: string, method = "GET", token?: string, body?: unknown, headers?: Record<string, string>) =>
  new Request(url, {
    method,
    headers: {
      "content-type": "application/json",
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...headers,
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });

const validBody = {
  name: "Notify on form",
  trigger: { kind: "form", config: {} },
  projectId: "proj-1",
  conditions: [],
  actions: [{ id: "a1", type: "send_email", config: { to: "me@example.com", subject: "Hi {{payload.submission.name}}", text: "You have a new message." }, dependsOn: [], onFailure: "retry", retries: 1 }],
};

async function seedWorkflow(d: WorkflowHandlerDeps, body: unknown = validBody, token = "token-owner") {
  const h = createWorkflowHandlers(d);
  const res = await h.handleCreate(req("http://x/api/workflows", "POST", token, body));
  return { res, body: (await res.json()) as { workflow: { id: string; runnable: boolean; runnableReason: string } } };
}

describe("dispatcher seam", () => {
  it("resolves getDispatcher() to the connectors agent's live shim", async () => {
    const { getDispatcher } = await import("../lib/workflow-runner/dispatch.server");
    const { dispatchConnectorAction } = await import("../lib/connectors/dispatch.server");
    await expect(getDispatcher()).resolves.toBe(dispatchConnectorAction);
  });
});

describe("POST /api/workflows + GET /api/workflows", () => {
  it("creates (201) and lists workflows with runnable flags; rejects bad bodies", async () => {
    const { deps: d } = deps();
    const h = createWorkflowHandlers(d);
    expect(await h.handleCreate(req("http://x/api/workflows", "POST", undefined, validBody)).then((r) => r.status)).toBe(401);

    const { res, body } = await seedWorkflow(d);
    expect(res.status).toBe(201);
    expect(body.workflow.runnable).toBe(true);
    expect(body.workflow.runnableReason).toMatch(/form/);

    const list = await h.handleList(req("http://x/api/workflows", "GET", "token-owner"));
    expect(list.status).toBe(200);
    const listed = (await list.json()) as { workflows: Array<{ id: string; name: string }> };
    expect(listed.workflows).toHaveLength(1);
    expect(listed.workflows[0]!.name).toBe("Notify on form");

    // Another owner sees none of them.
    const otherList = await h.handleList(req("http://x/api/workflows", "GET", "token-other"));
    expect(((await otherList.json()) as { workflows: unknown[] }).workflows).toHaveLength(0);

    const bad = await h.handleCreate(
      req("http://x/api/workflows", "POST", "token-owner", { ...validBody, actions: [{ id: "a1", type: "send_sms", config: {}, dependsOn: [], onFailure: "retry", retries: 0 }] }),
    );
    expect(bad.status).toBe(400);
    expect(((await bad.json()) as { error: string }).error).toMatch(/unknown type/);
  });

  it("returns the webhook token + URL once at creation, never in lists", async () => {
    const { deps: d } = deps();
    const { res, body } = await seedWorkflow(d, {
      name: "Incoming hook",
      trigger: { kind: "webhook", config: {} },
      actions: [{ id: "a1", type: "post_slack", config: { channel: "#x", text: "ping" }, dependsOn: [], onFailure: "stop", retries: 0 }],
    });
    expect(res.status).toBe(201);
    const created = body as unknown as { webhookToken: string; webhookUrl: string; workflow: { id: string } };
    expect(created.webhookToken).toBeTruthy();
    expect(created.webhookUrl).toContain(`/api/workflows/trigger/${created.workflow.id}`);
    const h = createWorkflowHandlers(d);
    const list = (await (await h.handleList(req("http://x/api/workflows", "GET", "token-owner"))).json()) as {
      workflows: Array<Record<string, unknown>>;
    };
    expect(list.workflows[0]!.webhookToken).toBeUndefined();
    expect(list.workflows[0]!.webhookUrl).toBeUndefined();
  });

  it("marks email/record workflows unrunnable in the API record", async () => {
    const { deps: d } = deps();
    const h = createWorkflowHandlers(d);
    for (const kind of ["email", "record"]) {
      const res = await h.handleCreate(
        req("http://x/api/workflows", "POST", "token-owner", {
          name: `${kind} flow`,
          trigger: { kind, config: {} },
          actions: [{ id: "a1", type: "send_email", config: {}, dependsOn: [], onFailure: "stop", retries: 0 }],
        }),
      );
      expect(res.status).toBe(201);
      const created = (await res.json()) as { workflow: { runnable: boolean; runnableReason: string } };
      expect(created.workflow.runnable).toBe(false);
      expect(created.workflow.runnableReason).toMatch(/Not live yet/);
    }
  });

  it("answers 503 'migration pending' when the tables do not exist", async () => {
    const { deps: d, db } = deps();
    db.missing.add("forge_workflows");
    const h = createWorkflowHandlers(d);
    const list = await h.handleList(req("http://x/api/workflows", "GET", "token-owner"));
    expect(list.status).toBe(503);
    expect(((await list.json()) as { error: string }).error).toMatch(/migration has not been applied/);
    const created = await h.handleCreate(req("http://x/api/workflows", "POST", "token-owner", validBody));
    expect(created.status).toBe(503);
  });
});

describe("POST /api/workflows/:id/run + GET runs + PATCH", () => {
  it("runs manually, records the run, and lists it; a disabled workflow cannot run", async () => {
    const { deps: d, calls } = deps();
    const h = createWorkflowHandlers(d);
    const { body } = await seedWorkflow(d);
    const id = body.workflow.id;

    const runRes = await h.handleRun(
      req(`http://x/api/workflows/${id}/run`, "POST", "token-owner", { payload: { submission: { name: "Ana" } } }),
    );
    expect(runRes.status).toBe(200);
    const run = ((await runRes.json()) as { run: { status: string; steps: Array<{ status: string }> } }).run;
    expect(run.status).toBe("succeeded");
    expect(run.steps[0]!.status).toBe("succeeded");
    expect(calls).toHaveLength(1);

    const runsRes = await h.handleListRuns(req(`http://x/api/workflows/${id}/runs`, "GET", "token-owner"));
    expect(runsRes.status).toBe(200);
    const runs = ((await runsRes.json()) as { runs: Array<{ status: string }> }).runs;
    expect(runs).toHaveLength(1);
    expect(runs[0]!.status).toBe("succeeded");

    // Not the owner: 404, and no run recorded for them.
    const other = await h.handleRun(req(`http://x/api/workflows/${id}/run`, "POST", "token-other", {}));
    expect(other.status).toBe(404);

    const patched = await h.handlePatch(req(`http://x/api/workflows/${id}`, "PATCH", "token-owner", { enabled: false }));
    expect(patched.status).toBe(200);
    expect(((await patched.json()) as { workflow: { enabled: boolean } }).workflow.enabled).toBe(false);
    const disabled = await h.handleRun(req(`http://x/api/workflows/${id}/run`, "POST", "token-owner", {}));
    expect(disabled.status).toBe(409);
  });

  it("still returns the run when the runs table is missing — never faked as recorded", async () => {
    const { deps: d, db } = deps();
    const h = createWorkflowHandlers(d);
    const { body } = await seedWorkflow(d);
    const id = body.workflow.id;
    db.missing.add("forge_workflow_runs");
    const runRes = await h.handleRun(req(`http://x/api/workflows/${id}/run`, "POST", "token-owner", {}));
    expect(runRes.status).toBe(200);
    expect(((await runRes.json()) as { run: { status: string } }).run.status).toBe("succeeded");
    // The runs list is unavailable, not an empty fake list.
    const runsRes = await h.handleListRuns(req(`http://x/api/workflows/${id}/runs`, "GET", "token-owner"));
    expect(runsRes.status).toBe(503);
  });
});

describe("POST /api/workflows/trigger/:id (webhook)", () => {
  it("runs with the right token, 404s on a wrong one, and uses the body as payload", async () => {
    const { deps: d, calls } = deps();
    const h = createWorkflowHandlers(d);
    const { body } = await seedWorkflow(d, {
      name: "Hook",
      trigger: { kind: "webhook", config: {} },
      actions: [{ id: "a1", type: "post_slack", config: { text: "hi {{payload.who}}" }, dependsOn: [], onFailure: "stop", retries: 0 }],
    });
    const created = body as unknown as { workflow: { id: string }; webhookToken: string };
    const id = created.workflow.id;
    const url = `http://x/api/workflows/trigger/${id}`;

    const wrong = await h.handleWebhookTrigger(req(url, "POST", undefined, { who: "Ana" }, { "x-workflow-token": "nope" }));
    expect(wrong.status).toBe(404);
    expect(calls).toHaveLength(0);

    const okRes = await h.handleWebhookTrigger(req(url, "POST", undefined, { who: "Ana" }, { "x-workflow-token": created.webhookToken }));
    expect(okRes.status).toBe(200);
    expect(((await okRes.json()) as { run: { status: string } }).run.status).toBe("succeeded");
    const input = (calls[0]!.action as { input: Record<string, unknown> }).input;
    expect(input.text).toBe("hi Ana");
  });
});

describe("POST /api/workflows/cron", () => {
  it("refuses without CRON_SECRET, with a wrong secret, and runs due schedule workflows", async () => {
    const { deps: d, db } = deps({ cronSecret: "s3cret", cronConfigured: true });
    const h = createWorkflowHandlers(d);
    const { body } = await seedWorkflow(d, {
      name: "Every hour",
      trigger: { kind: "schedule", config: { intervalMinutes: 60 } },
      actions: [{ id: "a1", type: "send_email", config: { to: "me@example.com", subject: "Hourly digest", text: "Here it is." }, dependsOn: [], onFailure: "stop", retries: 0 }],
    });
    const id = (body as unknown as { workflow: { id: string } }).workflow.id;
    const url = "http://x/api/workflows/cron";

    expect((await h.handleCron(req(url, "POST", undefined, {}, { "x-cron-secret": "wrong" }))).status).toBe(401);

    const first = await h.handleCron(req(url, "POST", undefined, {}, { "x-cron-secret": "s3cret" }));
    expect(first.status).toBe(200);
    const firstBody = (await first.json()) as { ran: Array<{ workflowId: string }>; skipped: unknown[] };
    expect(firstBody.ran.map((r) => r.workflowId)).toEqual([id]);

    // Second call immediately: not due yet.
    const second = await h.handleCron(req(url, "POST", undefined, {}, { "x-cron-secret": "s3cret" }));
    const secondBody = (await second.json()) as { ran: unknown[]; skipped: Array<{ reason: string }> };
    expect(secondBody.ran).toHaveLength(0);
    expect(secondBody.skipped[0]!.reason).toBe("Not due yet.");
    void db;
  });

  it("answers 503 when CRON_SECRET is not set at all", async () => {
    const { deps: d } = deps();
    const h = createWorkflowHandlers(d);
    expect((await h.handleCron(req("http://x/api/workflows/cron", "POST", undefined, {}, { "x-cron-secret": "x" }))).status).toBe(503);
  });
});

describe("form-submission trigger", () => {
  it("runs enabled form workflows for the project and interpolates the submission", async () => {
    const { deps: d, db, calls } = deps();
    db.tables.forge_projects = [{ id: "proj-1", user_id: OWNER }];
    const h = createWorkflowHandlers(d);
    await seedWorkflow(d);
    // A disabled workflow and one for another project must not run.
    await seedWorkflow(d, { ...validBody, name: "Off", trigger: { kind: "form", config: {} } });
    const offId = (db.tables.forge_workflows as Row[]).at(-1)!.id as string;
    await d.db.from("forge_workflows").update({ enabled: false }).eq("id", offId).select("id").single();
    await seedWorkflow(d, { ...validBody, name: "Other project", projectId: "proj-2" });

    const trigger = createFormSubmissionTrigger(d);
    await trigger({
      projectId: "proj-1",
      submissionId: "sub-9",
      type: "contact",
      name: "Ana Ruiz",
      email: "ana@example.com",
      phone: null,
      message: "Hello!",
      bookingDate: null,
      bookingTime: null,
    });
    expect(calls).toHaveLength(1);
    const input = (calls[0]!.action as { input: Record<string, unknown> }).input;
    expect(input.subject).toBe("Hi Ana Ruiz");
    const runs = db.tables.forge_workflow_runs as Row[];
    expect(runs).toHaveLength(1);
    expect(runs[0]!.status).toBe("succeeded");
  });

  it("never fails the visitor's submission when the workflow hook throws", async () => {
    const { deps: d, db } = deps();
    db.tables.forge_projects = [{ id: "proj-1", name: "Site", notify_email: null }];
    const handler = createSubmitHandler({
      db,
      onSubmission: async () => {
        throw new Error("workflow exploded");
      },
    });
    const res = await handler(
      new Request("http://x/api/site/submit", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          siteKey: "proj-1",
          type: "contact",
          name: "Ana Ruiz",
          email: "ana@example.com",
          message: "Do you have Saturday slots?",
        }),
      }),
    );
    expect(res.status).toBe(201);
  });

  it("does nothing when the workflows table is missing", async () => {
    const { deps: d, db, calls } = deps();
    db.tables.forge_projects = [{ id: "proj-1", user_id: OWNER }];
    db.missing.add("forge_workflows");
    const trigger = createFormSubmissionTrigger(d);
    await trigger({
      projectId: "proj-1",
      submissionId: "sub-1",
      type: "contact",
      name: "Ana",
      email: null,
      phone: null,
      message: "hi",
      bookingDate: null,
      bookingTime: null,
    });
    expect(calls).toHaveLength(0);
  });
});

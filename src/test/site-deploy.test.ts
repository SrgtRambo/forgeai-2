// Tests for POST /api/site/deploy (Approve & deploy to Vercel): the
// handler with an injected fake Supabase client and a stubbed Vercel API
// (fetch injection). No live database, no network to api.vercel.com — the
// stub throws on any URL outside https://api.vercel.com/.
import { describe, expect, it } from "vitest";
import { fakeTestKey } from "./fake-stripe-key";
import {
  APPROVED_STAGE,
  createDeployHandler,
  MISSING_TOKEN_MESSAGE,
  NOT_APPROVED_MESSAGE,
  vercelProjectName,
  vercelProjectUrl,
} from "../lib/site-deploy.server";
import type {
  DbResult,
  SubmissionQueryBuilder,
  SubmissionsDb,
  SubmissionTable,
} from "../lib/site-submissions.server";
import { northsidePlan } from "./northside-plan-fixture";

type Row = Record<string, unknown>;
const FAKE_JPEG = new Uint8Array([
  // A minimal valid JPEG (SOI + APP0 + DQT + SOF0, 600x480) — not
  // arbitrary bytes: buildSite probes dimensions from the buffer and
  // stamps width+height onto every <img>, so the fixture must carry
  // bytes the probe can read, exactly as a real downloaded photo does.
  0xff, 0xd8,
  0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00,
  0xff, 0xdb, 0x00, 0x06, 0x01, 0x01, 0x01, 0x01,
  0xff, 0xc0, 0x00, 0x10, 0x08, 0x01, 0xe0, 0x02, 0x58, 0x01, 0x11, 0x00, 0x02, 0x11, 0x01, 0x03, 0x11, 0x01,
]);

// ── Fake Supabase client ──────────────────────────────────────────────
// Only the chains the deploy handler uses: from().select().eq().maybeSingle()
// for the load, and from().update().eq().select().single() for recording
// the live URL. It records every update so tests can verify what was
// written back to forge_projects.
interface FakeDbOptions {
  /** The deploy columns do not exist yet (migration not applied): the full
   *  select and the record update both fail, as PostgREST would report. */
  missingDeployColumns?: boolean;
  /** The record update fails for another reason. */
  updateFails?: boolean;
}

class FakeQuery implements SubmissionQueryBuilder {
  private filters: Array<{ col: string; value: unknown }> = [];
  private columns = "";
  private pendingUpdate: Record<string, unknown> | null = null;
  private kind: "select" | "insert" | "update" | "upsert" = "select";
  private values: Record<string, unknown> | Record<string, unknown>[] | null = null;
  private onConflict: string | null = null;

  constructor(
    private table: string,
    private db: FakeDb,
  ) {}

  select(columns?: string): SubmissionQueryBuilder {
    if (typeof columns === "string") this.columns = columns;
    return this;
  }
  insert(values?: Record<string, unknown> | Record<string, unknown>[]): SubmissionQueryBuilder {
    this.kind = "insert";
    this.values = values ?? null;
    return this;
  }
  update(values: Record<string, unknown>): SubmissionQueryBuilder {
    this.kind = "update";
    this.values = values;
    this.pendingUpdate = values;
    return this;
  }
  upsert(
    values: Record<string, unknown> | Record<string, unknown>[],
    options?: { onConflict?: string },
  ): SubmissionQueryBuilder {
    this.kind = "upsert";
    this.values = values;
    this.onConflict = options?.onConflict ?? null;
    return this;
  }
  eq(column: string, value: unknown): SubmissionQueryBuilder {
    this.filters.push({ col: column, value });
    return this;
  }
  gte(): SubmissionQueryBuilder {
    return this;
  }
  order(): SubmissionQueryBuilder {
    return this;
  }
  limit(): SubmissionQueryBuilder {
    return this;
  }
  private filtered(): Row[] {
    return this.db.rows(this.table).filter((r) =>
      this.filters.every((f) => r[f.col] === f.value),
    );
  }
  /** Runs a pending upsert against the table's rows, if this query is one. */
  private execUpsert(): DbResult | null {
    if (this.kind !== "upsert") return null;
    const target = this.db.rows(this.table);
    const out = (Array.isArray(this.values) ? this.values : [this.values as Row]).map((v) => {
      const existing = this.onConflict
        ? target.find((r) => r[this.onConflict as string] === v[this.onConflict as string])
        : undefined;
      if (existing) {
        Object.assign(existing, v);
        return existing;
      }
      const row: Row = { ...v, id: `${this.table}-row-${target.length + 1}` };
      target.push(row);
      return row;
    });
    return { data: out, error: null };
  }
  async maybeSingle(): Promise<DbResult> {
    const upserted = this.execUpsert();
    if (upserted) {
      return { data: (upserted.data as Row[] | null)?.[0] ?? null, error: null };
    }
    if (
      this.table === "forge_projects" &&
      this.db.options.missingDeployColumns &&
      this.columns.includes("vercel_project_id")
    ) {
      return { data: null, error: { message: 'column "vercel_project_id" does not exist' } };
    }
    return { data: this.filtered()[0] ?? null, error: null };
  }
  async single(): Promise<DbResult> {
    const upserted = this.execUpsert();
    if (upserted) {
      const first = (upserted.data as Row[] | null)?.[0] ?? null;
      return first ? { data: first, error: null } : { data: null, error: { message: "No rows found" } };
    }
    if (this.pendingUpdate) {
      if (this.db.options.updateFails || this.db.options.missingDeployColumns) {
        return { data: null, error: { message: 'column "live_url" does not exist' } };
      }
      const targets = this.filtered();
      for (const row of targets) Object.assign(row, this.pendingUpdate);
      this.db.updates.push({
        table: this.table,
        values: this.pendingUpdate,
        filters: [...this.filters],
      });
      return { data: targets[0] ?? null, error: null };
    }
    return { data: this.filtered()[0] ?? null, error: null };
  }
  then<TResult1 = DbResult, TResult2 = never>(
    onfulfilled?: ((value: DbResult) => TResult1 | PromiseLike<TResult1>) | null,
    onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null,
  ): PromiseLike<TResult1 | TResult2> {
    const upserted = this.execUpsert();
    const data = upserted ? ((upserted.data as Row[] | null) ?? []) : this.filtered();
    return Promise.resolve({ data, error: null, count: data.length }).then(
      onfulfilled,
      onrejected,
    );
  }
}

class FakeDb implements SubmissionsDb {
  updates: Array<{
    table: string;
    values: Record<string, unknown>;
    filters: Array<{ col: string; value: unknown }>;
  }> = [];
  paymentKeys: Row[] = [];

  constructor(
    private projects: Row[],
    public options: FakeDbOptions = {},
  ) {}

  rows(table: string): Row[] {
    if (table === "forge_site_payment_keys") return this.paymentKeys;
    if (table !== "forge_projects") throw new Error(`unexpected table ${table}`);
    return this.projects;
  }

  from(table: string): SubmissionTable {
    return {
      select: (columns?: string) => {
        const q = new FakeQuery(table, this);
        return q.select(columns);
      },
      insert: (values: Record<string, unknown> | Record<string, unknown>[]) =>
        new FakeQuery(table, this).insert(values),
      update: (values: Record<string, unknown>) => new FakeQuery(table, this).update(values),
      upsert: (
        values: Record<string, unknown> | Record<string, unknown>[],
        options?: { onConflict?: string },
      ) => new FakeQuery(table, this).upsert(values, options),
    };
  }
}

// ── Stubbed Vercel API ────────────────────────────────────────────────
// Records every call; answers project create + deployment create + polls
// from canned data. Throws on any non-Vercel URL, so a test that let the
// handler reach the real API would fail loudly instead of deploying.
interface VercelCall {
  url: string;
  method: string;
  body: unknown;
}

interface StubVercelOptions {
  pollStates?: string[];
  failProjectCreate?: boolean;
}

function createStubVercel(options: StubVercelOptions = {}) {
  const calls: VercelCall[] = [];
  const pollStates = options.pollStates ?? ["BUILDING", "READY"];
  let polls = 0;
  const fetchFn = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const url = String(input);
    if (!url.startsWith("https://api.vercel.com/")) {
      throw new Error(`unexpected URL (not api.vercel.com): ${url}`);
    }
    const method = init?.method ?? "GET";
    let body: unknown;
    try {
      body = init?.body ? JSON.parse(String(init.body)) : undefined;
    } catch {
      body = undefined;
    }
    calls.push({ url, method, body });
    if (method === "POST" && url === "https://api.vercel.com/v10/projects") {
      if (options.failProjectCreate) {
        return Response.json(
          { error: { code: "invalid_project_name", message: "Project name already taken" } },
          { status: 400 },
        );
      }
      const b = body as { name: string };
      return Response.json({ id: "prj_123", name: b.name }, { status: 200 });
    }
    if (method === "POST" && url.startsWith("https://api.vercel.com/v13/deployments?")) {
      return Response.json(
        {
          id: "dpl_1",
          url: "forge-northside-bike-works-proj-1-abc123.vercel.app",
          name: "forge-northside-bike-works-proj-1",
          readyState: "QUEUED",
        },
        { status: 200 },
      );
    }
    if (method === "GET" && url.startsWith("https://api.vercel.com/v13/deployments/")) {
      const state = pollStates[Math.min(polls, pollStates.length - 1)];
      polls++;
      return Response.json(
        {
          id: "dpl_1",
          url: "forge-northside-bike-works-proj-1-abc123.vercel.app",
          readyState: state,
        },
        { status: 200 },
      );
    }
    throw new Error(`unexpected Vercel call ${method} ${url}`);
  };
  return { fetchFn: fetchFn as typeof fetch, calls, get polls() { return polls; } };
}

const projectRow = (overrides: Partial<Row> = {}): Row => ({
  id: "proj-1",
  user_id: "user-1",
  name: "Northside Bike Works",
  plan: northsidePlan(),
  stage: APPROVED_STAGE,
  vercel_project_id: null,
  live_url: null,
  ...overrides,
});

const authenticate = async (token: string): Promise<string | null> =>
  token === "token-1" ? "user-1" : token === "token-2" ? "user-2" : null;

interface HandlerSetup {
  projects: Row[];
  token?: string | null;
  vercel?: StubVercelOptions;
  dbOptions?: FakeDbOptions;
  maxPolls?: number;
  /** Photo bytes for a URL, or null when the photo cannot be fetched. */
  fetchPhoto?: (url: string) => Promise<Uint8Array | null>;
}

function handlerWith(setup: HandlerSetup) {
  const vercel = createStubVercel(setup.vercel);
  const db = new FakeDb(setup.projects, setup.dbOptions);
  const handler = createDeployHandler({
    db,
    authenticate,
    fetchPhoto: setup.fetchPhoto ?? (async () => FAKE_JPEG),
    vercelToken: setup.token === undefined ? "vercel-token" : setup.token ?? undefined,
    vercelFetch: vercel.fetchFn,
    maxPolls: setup.maxPolls ?? 5,
    pollDelayMs: 0,
  });
  return { handler, vercel, db };
}

const post = (
  handler: (r: Request) => Promise<Response>,
  body: unknown,
  token?: string,
) =>
  handler(
    new Request("http://localhost/api/site/deploy", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        ...(token ? { authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify(body),
    }),
  );

const decodeFile = (data: string) =>
  new TextDecoder().decode(
    Uint8Array.from(Buffer.from(data, "base64")),
  );

describe("vercelProjectName / vercelProjectUrl", () => {
  it("derives a stable, URL-safe project name from the project", () => {
    expect(vercelProjectName("Northside Bike Works", "proj-1")).toBe(
      "forge-northside-bike-works-proj-1",
    );
    expect(vercelProjectName("Northside Bike Works", "proj-1")).toBe(
      vercelProjectName("Northside Bike Works", "proj-1"),
    );
    expect(vercelProjectName("Café & Bakery!", "abcdef12-3456")).toBe(
      "forge-caf-bakery-abcdef12",
    );
  });

  it("builds the stable production URL from the project name", () => {
    expect(vercelProjectUrl("forge-northside-bike-works-proj-1")).toBe(
      "https://forge-northside-bike-works-proj-1.vercel.app",
    );
  });
});

describe("POST /api/site/deploy", () => {
  it("returns 401 without a bearer token", async () => {
    const { handler } = handlerWith({ projects: [projectRow()] });
    const res = await post(handler, { projectId: "proj-1" });
    expect(res.status).toBe(401);
  });

  it("returns 404 for an unknown project id", async () => {
    const { handler } = handlerWith({ projects: [projectRow()] });
    const res = await post(handler, { projectId: "missing" }, "token-1");
    expect(res.status).toBe(404);
  });

  it("returns 404 when the caller does not own the project", async () => {
    const { handler } = handlerWith({ projects: [projectRow()] });
    const res = await post(handler, { projectId: "proj-1" }, "token-2");
    expect(res.status).toBe(404);
  });

  it("returns 405 for a non-POST method", async () => {
    const { handler } = handlerWith({ projects: [projectRow()] });
    const res = await handler(new Request("http://localhost/api/site/deploy"));
    expect(res.status).toBe(405);
  });

  it("refuses an unapproved draft with 403 and never calls Vercel", async () => {
    const { handler, vercel } = handlerWith({
      projects: [projectRow({ stage: "draft" })],
    });
    const res = await post(handler, { projectId: "proj-1" }, "token-1");
    expect(res.status).toBe(403);
    const body = (await res.json()) as { error: string };
    expect(body.error).toBe(NOT_APPROVED_MESSAGE);
    expect(vercel.calls).toEqual([]);
  });

  it("returns 400 when the approved project has no website draft", async () => {
    const { handler } = handlerWith({
      projects: [projectRow({ plan: { businessName: "No pages here" } })],
    });
    const res = await post(handler, { projectId: "proj-1" }, "token-1");
    expect(res.status).toBe(400);
  });

  it("returns an honest 503 when no Vercel token is configured", async () => {
    const { handler, vercel } = handlerWith({ projects: [projectRow()], token: null });
    const res = await post(handler, { projectId: "proj-1" }, "token-1");
    expect(res.status).toBe(503);
    const body = (await res.json()) as { error: string };
    expect(body.error).toBe(MISSING_TOKEN_MESSAGE);
    expect(body.error).toContain("VERCEL_TOKEN");
    expect(body.error).toContain("Account Settings");
    expect(vercel.calls).toEqual([]);
  });

  it("creates the project, deploys, polls to READY and records the live URL", async () => {
    const { handler, vercel, db } = handlerWith({ projects: [projectRow()] });
    const res = await post(handler, { projectId: "proj-1" }, "token-1");
    expect(res.status).toBe(200);
    const body = (await res.json()) as { url: string; projectName: string; builtQuality?: { score: number; checks: Array<{ id: string; passed: boolean }> } };
    expect(body.url).toBe("https://forge-northside-bike-works-proj-1.vercel.app");
    expect(body.projectName).toBe("forge-northside-bike-works-proj-1");
    // R4: the built half of the gate ran on this real build and the
    // combined score rides in the response. The fixture is a hand-written
    // plan with a known-bad "certified mechanic" claim checkPlan would
    // have cut at generation time, so the draft half scores 93, not 100
    // — the assertion that matters here is the built half: every built
    // check passes, so nothing blocks the deploy.
    expect(typeof body.builtQuality?.score).toBe("number");
    expect(body.builtQuality!.score).toBeGreaterThanOrEqual(90);
    expect(body.builtQuality!.checks.filter((c) => c.id.startsWith("built-")).every((c) => c.passed)).toBe(true);

    // Project create: static, no framework.
    const create = vercel.calls.find((c) => c.url === "https://api.vercel.com/v10/projects");
    expect(create?.method).toBe("POST");
    expect(create?.body).toEqual({ name: "forge-northside-bike-works-proj-1", framework: null });

    // Deployment create: into the new project, production, static.
    const deploy = vercel.calls.find((c) =>
      c.url.startsWith("https://api.vercel.com/v13/deployments?"),
    );
    expect(deploy?.method).toBe("POST");
    const deployBody = deploy?.body as {
      name: string;
      project: string;
      files: Array<{ file: string; data: string; encoding: string }>;
      target: string;
      projectSettings: { framework: string | null };
    };
    expect(deployBody.project).toBe("prj_123");
    expect(deployBody.target).toBe("production");
    expect(deployBody.projectSettings).toEqual({ framework: null });
    const byName = new Map(deployBody.files.map((f) => [f.file, f]));
    expect([...byName.keys()]).toContain("index.html");
    expect([...byName.keys()]).toContain("contact.html");
    expect(byName.get("index.html")?.encoding).toBe("base64");
    expect(decodeFile(byName.get("index.html")!.data)).toContain('"siteKey":"proj-1"');
    // vercel.json with cleanUrls in the deployed file set.
    expect(decodeFile(byName.get("vercel.json")!.data)).toBe(
      JSON.stringify({ cleanUrls: true }),
    );

    // Polled BUILDING once, then READY.
    expect(vercel.polls).toBe(2);

    // The live URL + Vercel project id were recorded on the project.
    expect(db.updates).toHaveLength(1);
    const recorded = db.updates[0]!;
    expect(recorded.table).toBe("forge_projects");
    expect(recorded.values.live_url).toBe(
      "https://forge-northside-bike-works-proj-1.vercel.app",
    );
    expect(recorded.values.vercel_project_id).toBe("prj_123");
    expect(recorded.filters).toContainEqual({ col: "id", value: "proj-1" });
  });

  it("refuses the deploy when the built site fails a hard-fail gate check, and never calls Vercel (R4)", async () => {
    // Every photo fails to download, so the built home page has no
    // <img> even though the plan carries a hero photo: built-shows-photos
    // fails, and the broken site must not go live.
    const { handler, vercel, db } = handlerWith({
      projects: [projectRow()],
      fetchPhoto: async () => null,
    });
    const res = await post(handler, { projectId: "proj-1" }, "token-1");
    expect(res.status).toBe(422);
    const body = (await res.json()) as { error: string; builtQuality?: { score: number; checks: Array<{ id: string; passed: boolean }> } };
    expect(body.error).toMatch(/built-shows-photos|hero photo/);
    expect(body.builtQuality).toBeDefined();
    expect(body.builtQuality!.checks.find((c) => c.id === "built-shows-photos")!.passed).toBe(false);
    expect(vercel.calls).toEqual([]);
    expect(db.updates).toEqual([]);
  });

  it("redeploys into the recorded Vercel project without creating another", async () => {
    const { handler, vercel, db } = handlerWith({
      projects: [projectRow({ vercel_project_id: "prj_existing", live_url: "https://forge-northside-bike-works-proj-1.vercel.app" })],
    });
    const res = await post(handler, { projectId: "proj-1" }, "token-1");
    expect(res.status).toBe(200);
    expect(vercel.calls.some((c) => c.url === "https://api.vercel.com/v10/projects")).toBe(false);
    const deploy = vercel.calls.find((c) =>
      c.url.startsWith("https://api.vercel.com/v13/deployments?"),
    );
    expect((deploy?.body as { project: string }).project).toBe("prj_existing");
    expect(db.updates[0]!.values.vercel_project_id).toBe("prj_existing");
  });

  it("deploys the site with payments configured when the key lives in forge_site_payment_keys", async () => {
    const { handler, vercel, db } = handlerWith({ projects: [projectRow()] });
    db.paymentKeys.push({ project_id: "proj-1", stripe_secret_key: fakeTestKey() });
    const res = await post(handler, { projectId: "proj-1" }, "token-1");
    expect(res.status).toBe(200);
    const deploy = vercel.calls.find((c) =>
      c.url.startsWith("https://api.vercel.com/v13/deployments?"),
    );
    const deployBody = deploy?.body as {
      files: Array<{ file: string; data: string; encoding: string }>;
    };
    const byName = new Map(deployBody.files.map((f) => [f.file, f]));
    const index = decodeFile(byName.get("index.html")!.data);
    expect(index).toContain('"paymentsConfigured":true');
    expect(index).not.toContain("sk_test_");
  });

  it("deploys with payments not configured when the keys table is empty — the missing-table fallback", async () => {
    const { handler, vercel } = handlerWith({ projects: [projectRow()] });
    const res = await post(handler, { projectId: "proj-1" }, "token-1");
    expect(res.status).toBe(200);
    const deploy = vercel.calls.find((c) =>
      c.url.startsWith("https://api.vercel.com/v13/deployments?"),
    );
    const deployBody = deploy?.body as {
      files: Array<{ file: string; data: string; encoding: string }>;
    };
    const byName = new Map(deployBody.files.map((f) => [f.file, f]));
    expect(decodeFile(byName.get("index.html")!.data)).toContain('"paymentsConfigured":false');
  });

  it("deploys the site with the GA tag + verification meta when analytics are set on the project", async () => {
    const { handler, vercel } = handlerWith({
      projects: [projectRow({ ga4_measurement_id: "G-ABCDEF1234", google_site_verification: "ver-token-123" })],
    });
    const res = await post(handler, { projectId: "proj-1" }, "token-1");
    expect(res.status).toBe(200);
    const deploy = vercel.calls.find((c) =>
      c.url.startsWith("https://api.vercel.com/v13/deployments?"),
    );
    const deployBody = deploy?.body as {
      files: Array<{ file: string; data: string; encoding: string }>;
    };
    const byName = new Map(deployBody.files.map((f) => [f.file, f]));
    const index = decodeFile(byName.get("index.html")!.data);
    expect(index).toContain("gtag('config', 'G-ABCDEF1234')");
    expect(index).toContain('<meta name="google-site-verification" content="ver-token-123">');
  });

  it("deploys with no GA code when analytics are unset", async () => {
    const { handler, vercel } = handlerWith({ projects: [projectRow()] });
    const res = await post(handler, { projectId: "proj-1" }, "token-1");
    expect(res.status).toBe(200);
    const deploy = vercel.calls.find((c) =>
      c.url.startsWith("https://api.vercel.com/v13/deployments?"),
    );
    const deployBody = deploy?.body as {
      files: Array<{ file: string; data: string; encoding: string }>;
    };
    const byName = new Map(deployBody.files.map((f) => [f.file, f]));
    const index = decodeFile(byName.get("index.html")!.data);
    expect(index).not.toContain("gtag");
    expect(index).not.toContain("google-site-verification");
  });

  it("bounds polling: a deployment that never becomes READY answers 502, it does not hang", async () => {
    const { handler, vercel } = handlerWith({
      projects: [projectRow()],
      vercel: { pollStates: ["BUILDING"] },
      maxPolls: 3,
    });
    const res = await post(handler, { projectId: "proj-1" }, "token-1");
    expect(res.status).toBe(502);
    const body = (await res.json()) as { error: string; deploymentId: string; url: string };
    expect(body.error).toContain("still building");
    expect(body.deploymentId).toBe("dpl_1");
    expect(body.url).toContain("vercel.app");
    expect(vercel.polls).toBe(3);
  });

  it("answers 502 with the deployment id when Vercel reports the deployment failed", async () => {
    const { handler } = handlerWith({
      projects: [projectRow()],
      vercel: { pollStates: ["ERROR"] },
    });
    const res = await post(handler, { projectId: "proj-1" }, "token-1");
    expect(res.status).toBe(502);
    const body = (await res.json()) as { error: string; deploymentId: string };
    expect(body.error).toContain("deployment failed");
    expect(body.deploymentId).toBe("dpl_1");
  });

  it("answers 502 with the live URL when recording it on the project fails", async () => {
    const { handler } = handlerWith({
      projects: [projectRow()],
      dbOptions: { updateFails: true },
    });
    const res = await post(handler, { projectId: "proj-1" }, "token-1");
    expect(res.status).toBe(502);
    const body = (await res.json()) as { error: string; url: string; projectName: string };
    expect(body.url).toBe("https://forge-northside-bike-works-proj-1.vercel.app");
    expect(body.error).toContain(body.url);
    expect(body.error).toContain("20261128_forge_site_deploy.sql");
  });

  it("still deploys when the deploy columns do not exist yet, and says the URL could not be recorded", async () => {
    const { handler, vercel } = handlerWith({
      projects: [projectRow()],
      dbOptions: { missingDeployColumns: true },
    });
    const res = await post(handler, { projectId: "proj-1" }, "token-1");
    expect(res.status).toBe(502);
    const body = (await res.json()) as { error: string; url: string };
    expect(body.url).toBe("https://forge-northside-bike-works-proj-1.vercel.app");
    expect(body.error).toContain("could not record");
    // The deploy itself happened (project created, deployment created).
    expect(vercel.calls.some((c) => c.url === "https://api.vercel.com/v10/projects")).toBe(true);
  });

  it("answers 502 when Vercel cannot create the project", async () => {
    const { handler } = handlerWith({
      projects: [projectRow()],
      vercel: { failProjectCreate: true },
    });
    const res = await post(handler, { projectId: "proj-1" }, "token-1");
    expect(res.status).toBe(502);
    const body = (await res.json()) as { error: string };
    expect(body.error).toContain("could not create the project");
    expect(body.error).toContain("already taken");
  });
});

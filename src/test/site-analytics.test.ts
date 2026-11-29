// Tests for GET / POST /api/site/analytics (connectors plan §4.1):
// the handler with an injected fake Supabase client — auth, ownership,
// GA4 id validation, save round-trip, and the pre-migration read
// fallback. No live database, no network. Also covers planToSpec
// carrying analytics on spec.meta.
import { describe, expect, it } from "vitest";
import {
  validateAnalyticsInput,
  validateGa4MeasurementId,
  validateGoogleSiteVerification,
} from "../lib/site-analytics";
import {
  createAnalyticsHandler,
  readProjectAnalytics,
} from "../lib/site-analytics.server";
import type {
  DbResult,
  SubmissionQueryBuilder,
  SubmissionsDb,
  SubmissionTable,
} from "../lib/site-submissions.server";
import { planToSpec } from "../lib/plan-to-spec";
import { northsidePlan } from "./northside-plan-fixture";

type Row = Record<string, unknown>;

// ── Fake Supabase client ──────────────────────────────────────────────
// Only the chains the analytics handler uses: from().select().eq()
// .maybeSingle() for the ownership check + tolerant read, and
// from().update().eq().select().single() for the save. It records every
// update so tests can verify what was written back to forge_projects.
interface FakeDbOptions {
  /** The analytics columns do not exist yet (migration not applied):
   *  any select naming them fails, as PostgREST would report. */
  missingAnalyticsColumns?: boolean;
  /** The save update fails for another reason. */
  updateFails?: boolean;
}

class FakeQuery implements SubmissionQueryBuilder {
  private filters: Array<{ col: string; value: unknown }> = [];
  private columns = "";
  private pendingUpdate: Record<string, unknown> | null = null;

  constructor(
    private table: string,
    private db: FakeDb,
  ) {}

  select(columns?: string): SubmissionQueryBuilder {
    if (typeof columns === "string") this.columns = columns;
    return this;
  }
  insert(): SubmissionQueryBuilder {
    return this;
  }
  update(values: Record<string, unknown>): SubmissionQueryBuilder {
    this.pendingUpdate = values;
    return this;
  }
  upsert(): SubmissionQueryBuilder {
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
  async maybeSingle(): Promise<DbResult> {
    if (
      this.table === "forge_projects" &&
      this.db.options.missingAnalyticsColumns &&
      this.columns.includes("ga4_measurement_id")
    ) {
      return { data: null, error: { message: 'column "ga4_measurement_id" does not exist' } };
    }
    return { data: this.filtered()[0] ?? null, error: null };
  }
  async single(): Promise<DbResult> {
    if (this.pendingUpdate) {
      if (this.db.options.updateFails) {
        return { data: null, error: { message: "update failed" } };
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
    return Promise.resolve({ data: this.filtered(), error: null, count: this.filtered().length }).then(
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

  constructor(
    private projects: Row[],
    public options: FakeDbOptions = {},
  ) {}

  rows(table: string): Row[] {
    if (table !== "forge_projects") throw new Error(`unexpected table ${table}`);
    return this.projects;
  }

  from(table: string): SubmissionTable {
    return {
      select: (columns?: string) => {
        const q = new FakeQuery(table, this);
        return q.select(columns);
      },
      insert: () => new FakeQuery(table, this),
      update: (values: Record<string, unknown>) => new FakeQuery(table, this).update(values),
      upsert: () => new FakeQuery(table, this),
    };
  }
}

const projectRow = (overrides: Partial<Row> = {}): Row => ({
  id: "proj-1",
  user_id: "user-1",
  name: "Northside Bike Works",
  ga4_measurement_id: null,
  google_site_verification: null,
  ...overrides,
});

const authenticate = async (token: string): Promise<string | null> =>
  token === "token-1" ? "user-1" : token === "token-2" ? "user-2" : null;

function handlerWith(projects: Row[], options: FakeDbOptions = {}) {
  const db = new FakeDb(projects, options);
  return { handler: createAnalyticsHandler({ db, authenticate }), db };
}

const get = (handler: (r: Request) => Promise<Response>, projectId: string, token?: string) =>
  handler(
    new Request(`http://localhost/api/site/analytics?projectId=${encodeURIComponent(projectId)}`, {
      headers: token ? { authorization: `Bearer ${token}` } : {},
    }),
  );

const post = (handler: (r: Request) => Promise<Response>, body: unknown, token?: string) =>
  handler(
    new Request("http://localhost/api/site/analytics", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        ...(token ? { authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify(body),
    }),
  );

describe("validateGa4MeasurementId", () => {
  it("accepts a well-formed id", () => {
    expect(validateGa4MeasurementId("G-ABCDEF1234")).toEqual({ ok: true, value: "G-ABCDEF1234" });
    expect(validateGa4MeasurementId("  G-a1b2c3d4e5  ")).toEqual({ ok: true, value: "G-a1b2c3d4e5" });
  });
  it("blank means no tracking", () => {
    expect(validateGa4MeasurementId("")).toEqual({ ok: true, value: null });
    expect(validateGa4MeasurementId("   ")).toEqual({ ok: true, value: null });
  });
  it("rejects the wrong shape", () => {
    for (const bad of ["UA-12345678-1", "G-ABC", "G-ABCDEF12345", "G-ABCDEF123!", "abcdef1234", "G_ABCDEF1234"]) {
      const out = validateGa4MeasurementId(bad);
      expect(out.ok).toBe(false);
    }
  });
});

describe("validateGoogleSiteVerification", () => {
  it("accepts a pasted string and trims it", () => {
    expect(validateGoogleSiteVerification("  abc123  ")).toEqual({ ok: true, value: "abc123" });
  });
  it("blank is allowed", () => {
    expect(validateGoogleSiteVerification("")).toEqual({ ok: true, value: null });
  });
  it("rejects a string over 200 chars", () => {
    expect(validateGoogleSiteVerification("x".repeat(201)).ok).toBe(false);
    expect(validateGoogleSiteVerification("x".repeat(200)).ok).toBe(true);
  });
});

describe("validateAnalyticsInput", () => {
  it("normalises a full body", () => {
    expect(
      validateAnalyticsInput({ ga4MeasurementId: "G-ABCDEF1234", googleSiteVerification: "ver-token" }),
    ).toEqual({
      ok: true,
      value: { ga4MeasurementId: "G-ABCDEF1234", googleSiteVerification: "ver-token" },
    });
  });
  it("blank fields become null", () => {
    expect(validateAnalyticsInput({})).toEqual({
      ok: true,
      value: { ga4MeasurementId: null, googleSiteVerification: null },
    });
  });
  it("names the bad field", () => {
    const out = validateAnalyticsInput({ ga4MeasurementId: "nope" });
    expect(out.ok).toBe(false);
    if (!out.ok) expect(out.field).toBe("ga4MeasurementId");
  });
});

describe("readProjectAnalytics — tolerant reader", () => {
  it("returns the stored values", async () => {
    const db = new FakeDb([
      projectRow({ ga4_measurement_id: "G-ABCDEF1234", google_site_verification: "ver-token" }),
    ]);
    await expect(readProjectAnalytics(db, "proj-1")).resolves.toEqual({
      ga4MeasurementId: "G-ABCDEF1234",
      googleSiteVerification: "ver-token",
    });
  });
  it("returns both null for an unknown project", async () => {
    const db = new FakeDb([projectRow()]);
    await expect(readProjectAnalytics(db, "missing")).resolves.toEqual({
      ga4MeasurementId: null,
      googleSiteVerification: null,
    });
  });
  it("returns both null — never throws — when the migration is not applied yet", async () => {
    const db = new FakeDb([projectRow()], { missingAnalyticsColumns: true });
    await expect(readProjectAnalytics(db, "proj-1")).resolves.toEqual({
      ga4MeasurementId: null,
      googleSiteVerification: null,
    });
  });
});

describe("GET /api/site/analytics", () => {
  it("returns 401 without a bearer token", async () => {
    const { handler } = handlerWith([projectRow()]);
    expect((await get(handler, "proj-1")).status).toBe(401);
  });

  it("returns 503 when the auth check throws", async () => {
    const db = new FakeDb([projectRow()]);
    const throwing = createAnalyticsHandler({
      db,
      authenticate: async () => {
        throw new Error("auth down");
      },
    });
    expect((await get(throwing, "proj-1", "token-1")).status).toBe(503);
  });

  it("returns 404 for an unknown project id", async () => {
    const { handler } = handlerWith([projectRow()]);
    expect((await get(handler, "missing", "token-1")).status).toBe(404);
  });

  it("returns 404 when the caller does not own the project", async () => {
    const { handler } = handlerWith([projectRow()]);
    expect((await get(handler, "proj-1", "token-2")).status).toBe(404);
  });

  it("returns the saved state in the shape the api.ts helpers expect", async () => {
    const { handler } = handlerWith([
      projectRow({ ga4_measurement_id: "G-ABCDEF1234", google_site_verification: "ver-token" }),
    ]);
    const res = await get(handler, "proj-1", "token-1");
    expect(res.status).toBe(200);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body).toEqual({ ga4MeasurementId: "G-ABCDEF1234", googleSiteVerification: "ver-token" });
  });

  it("returns both null when nothing is set", async () => {
    const { handler } = handlerWith([projectRow()]);
    const res = await get(handler, "proj-1", "token-1");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ga4MeasurementId: null, googleSiteVerification: null });
  });

  it("still answers 200 with both null when the migration is not applied yet", async () => {
    const { handler } = handlerWith([projectRow()], { missingAnalyticsColumns: true });
    const res = await get(handler, "proj-1", "token-1");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ga4MeasurementId: null, googleSiteVerification: null });
  });
});

describe("POST /api/site/analytics", () => {
  it("returns 401 without a bearer token", async () => {
    const { handler } = handlerWith([projectRow()]);
    expect((await post(handler, { projectId: "proj-1" })).status).toBe(401);
  });

  it("returns 404 for an unknown project and for a project the caller does not own", async () => {
    const { handler } = handlerWith([projectRow()]);
    expect((await post(handler, { projectId: "missing" }, "token-1")).status).toBe(404);
    expect(
      (await post(handler, { projectId: "proj-1", ga4MeasurementId: "G-ABCDEF1234" }, "token-2")).status,
    ).toBe(404);
  });

  it("returns 400 naming the field for a bad GA4 id and saves nothing", async () => {
    const { handler, db } = handlerWith([projectRow()]);
    const res = await post(handler, { projectId: "proj-1", ga4MeasurementId: "UA-123-1" }, "token-1");
    expect(res.status).toBe(400);
    const body = (await res.json()) as { error: string; field: string };
    expect(body.field).toBe("ga4MeasurementId");
    expect(body.error).toContain("G-");
    expect(db.updates).toHaveLength(0);
  });

  it("returns 400 naming the field for an over-long verification string", async () => {
    const { handler } = handlerWith([projectRow()]);
    const res = await post(
      handler,
      { projectId: "proj-1", googleSiteVerification: "x".repeat(201) },
      "token-1",
    );
    expect(res.status).toBe(400);
    expect(((await res.json()) as { field: string }).field).toBe("googleSiteVerification");
  });

  it("saves the values and returns the saved state (round-trip)", async () => {
    const { handler, db } = handlerWith([projectRow()]);
    const res = await post(
      handler,
      { projectId: "proj-1", ga4MeasurementId: " G-ABCDEF1234 ", googleSiteVerification: "ver-token" },
      "token-1",
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      ga4MeasurementId: "G-ABCDEF1234",
      googleSiteVerification: "ver-token",
    });
    expect(db.updates).toHaveLength(1);
    expect(db.updates[0]!.values.ga4_measurement_id).toBe("G-ABCDEF1234");
    expect(db.updates[0]!.values.google_site_verification).toBe("ver-token");
    expect(db.updates[0]!.filters).toContainEqual({ col: "id", value: "proj-1" });
    // The row itself now reads back the saved values.
    await expect(readProjectAnalytics(db, "proj-1")).resolves.toEqual({
      ga4MeasurementId: "G-ABCDEF1234",
      googleSiteVerification: "ver-token",
    });
  });

  it("blank values clear the settings", async () => {
    const { handler, db } = handlerWith([
      projectRow({ ga4_measurement_id: "G-ABCDEF1234", google_site_verification: "ver-token" }),
    ]);
    const res = await post(handler, { projectId: "proj-1", ga4MeasurementId: "", googleSiteVerification: "" }, "token-1");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ga4MeasurementId: null, googleSiteVerification: null });
    expect(db.updates[0]!.values.ga4_measurement_id).toBeNull();
  });

  it("answers 503 when the save fails", async () => {
    const { handler } = handlerWith([projectRow()], { updateFails: true });
    const res = await post(handler, { projectId: "proj-1", ga4MeasurementId: "G-ABCDEF1234" }, "token-1");
    expect(res.status).toBe(503);
  });
});

describe("planToSpec — analytics on spec.meta", () => {
  it("carries analytics when set", () => {
    const { spec } = planToSpec(northsidePlan(), "proj-1", {
      analytics: { ga4MeasurementId: "G-ABCDEF1234", googleSiteVerification: "ver-token" },
    });
    expect((spec.meta as Record<string, unknown>).analytics).toEqual({
      ga4MeasurementId: "G-ABCDEF1234",
      googleSiteVerification: "ver-token",
    });
  });

  it("carries nothing on spec.meta when analytics are blank", () => {
    const { spec } = planToSpec(northsidePlan(), "proj-1", {
      analytics: { ga4MeasurementId: null, googleSiteVerification: null },
    });
    expect((spec.meta as Record<string, unknown>).analytics).toBeUndefined();
    const { spec: plain } = planToSpec(northsidePlan(), "proj-1");
    expect((plain.meta as Record<string, unknown>).analytics).toBeUndefined();
  });
});

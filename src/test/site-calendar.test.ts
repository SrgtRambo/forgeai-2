// Tests for the Google Calendar bookings connector (connectors plan
// §4.2): pure availability helpers, the submit clash check, the
// public availability route, the watched-event cache refresh, and
// the inbox "add to calendar" route. Never a real Google call —
// myConnectionFetch is stubbed everywhere.
import { describe, expect, it, vi } from "vitest";
import { busyForDate, isSlotBusy, nextFreeSlots } from "../lib/site-availability";
import { createAddToCalendarHandler, createAvailabilityHandler } from "../lib/site-availability.server";
import { createConnectionEventHandler, extractPrimaryBusy, GOOGLE_CALENDAR_FREEBUSY_URL } from "../lib/site-connection-events.server";
import { createSubmitHandler, type DbResult, type SubmissionQueryBuilder, type SubmissionsDb, type SubmissionTable } from "../lib/site-submissions.server";
import type { ConnectionAnswer, ConnectionEvent } from "../lib/connections.server";

// ── Fake Supabase client ────────────────────────────────────────────────
// Generic table map: from().select/insert/update/upsert() with
// eq/gte/order/limit, ending in maybeSingle()/single() or a bare await
// (the count and list queries). Rows live in memory.

type Row = Record<string, unknown>;

class FakeQuery implements SubmissionQueryBuilder {
  private filters: Array<{ col: string; op: "eq" | "gte"; value: unknown }> = [];
  private orderBy: { col: string; ascending: boolean } | null = null;
  private limitN: number | null = null;
  private countExact = false;
  private onConflict: string | null = null;

  constructor(
    private db: FakeDb,
    private table: string,
    private kind: "select" | "insert" | "update" | "upsert",
    private values: Row | Row[] | null = null,
    onConflict: string | null = null,
  ) {
    this.onConflict = onConflict;
  }

  select(_columns?: string, options?: { count?: string; head?: boolean }): SubmissionQueryBuilder {
    if (options?.count === "exact" && options?.head) this.countExact = true;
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
    this.kind = "upsert";
    this.values = values;
    this.onConflict = options?.onConflict ?? null;
    return this;
  }
  eq(column: string, value: unknown): SubmissionQueryBuilder {
    this.filters.push({ col: column, op: "eq", value });
    return this;
  }
  gte(column: string, value: unknown): SubmissionQueryBuilder {
    this.filters.push({ col: column, op: "gte", value });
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
    let out = this.rows().filter((r) =>
      this.filters.every((f) =>
        f.op === "eq" ? r[f.col] === f.value : String(r[f.col] ?? "") >= String(f.value),
      ),
    );
    if (this.orderBy) {
      const { col, ascending } = this.orderBy;
      out = [...out].sort((a, b) => {
        const cmp = String(a[col] ?? "").localeCompare(String(b[col] ?? ""));
        return ascending ? cmp : -cmp;
      });
    }
    if (this.limitN !== null) out = out.slice(0, this.limitN);
    return out;
  }

  private exec(): DbResult {
    if (this.db.failTable === this.table) throw new Error(`boom: ${this.table}`);
    if (this.kind === "insert") {
      const rows = (Array.isArray(this.values) ? this.values : [this.values as Row]).map((v) => {
        const row: Row = { ...v, id: `sub-${++this.db.seq}`, created_at: this.db.nextCreatedAt() };
        this.rows().push(row);
        return row;
      });
      return { data: rows, error: null };
    }
    if (this.kind === "update") {
      const matched = this.filtered();
      for (const r of matched) Object.assign(r, this.values);
      return { data: matched, error: null };
    }
    if (this.kind === "upsert") {
      const target = this.rows();
      const out = (Array.isArray(this.values) ? this.values : [this.values as Row]).map((v) => {
        const existing = this.onConflict
          ? target.find((r) => r[this.onConflict as string] === v[this.onConflict as string])
          : undefined;
        if (existing) {
          Object.assign(existing, v);
          return existing;
        }
        const row: Row = { ...v, id: `sub-${++this.db.seq}`, created_at: this.db.nextCreatedAt() };
        target.push(row);
        return row;
      });
      return { data: out, error: null };
    }
    const found = this.filtered();
    if (this.countExact) return { data: null, error: null, count: found.length };
    return { data: found, error: null };
  }

  async maybeSingle(): Promise<DbResult> {
    const r = this.exec();
    return { data: (r.data as Row[] | null)?.[0] ?? null, error: null };
  }
  async single(): Promise<DbResult> {
    const r = this.exec();
    const first = (r.data as Row[] | null)?.[0] ?? null;
    return first ? { data: first, error: null } : { data: null, error: { message: "No rows found" } };
  }
  then<TResult1 = DbResult, TResult2 = never>(
    onfulfilled?: ((value: DbResult) => TResult1 | PromiseLike<TResult1>) | null,
    onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null,
  ): PromiseLike<TResult1 | TResult2> {
    return Promise.resolve(this.exec()).then(onfulfilled, onrejected);
  }
}

class FakeTable implements SubmissionTable {
  constructor(private db: FakeDb, private table: string) {}
  select(columns?: string, options?: { count?: "exact" | "planned" | "estimated"; head?: boolean }): SubmissionQueryBuilder {
    const q = new FakeQuery(this.db, this.table, "select");
    return q.select(columns, options);
  }
  insert(values: Row | Row[]): SubmissionQueryBuilder {
    return new FakeQuery(this.db, this.table, "insert", values);
  }
  update(values: Row): SubmissionQueryBuilder {
    return new FakeQuery(this.db, this.table, "update", values);
  }
  upsert(values: Row | Row[], options?: { onConflict?: string }): SubmissionQueryBuilder {
    return new FakeQuery(this.db, this.table, "upsert", values, options?.onConflict ?? null);
  }
}

class FakeDb implements SubmissionsDb {
  tables: Record<string, Row[]> = {};
  seq = 0;
  /** When set, every query on that table throws (simulates a missing table / db error). */
  failTable: string | null = null;
  from(table: string): SubmissionTable {
    return new FakeTable(this, table);
  }
  nextCreatedAt(): string {
    return new Date(Date.UTC(2026, 10, 28, 12, 0, this.seq)).toISOString();
  }
}

const NOW = new Date("2026-11-28T12:00:00Z");
const OWNER = "owner-1";
const PROJECT = "proj-1";
const OTHER_PROJECT = "proj-2";

function seedProject(db: FakeDb, id = PROJECT, userId = OWNER) {
  (db.tables.forge_projects ??= []).push({ id, user_id: userId, name: "Northside Bike Works" });
}
function seedCache(db: FakeDb, projectId = PROJECT, busy: unknown[]) {
  (db.tables.forge_site_calendar_cache ??= []).push({
    project_id: projectId, busy, updated_at: "2026-11-28T11:00:00.000Z",
  });
}
function seedSubmission(db: FakeDb, over: Partial<Row> = {}): Row {
  const row: Row = {
    id: `seed-${++db.seq}`, project_id: PROJECT, type: "booking", name: "Ben Cole",
    email: "ben@example.com", phone: null, message: "Saturday tune-up, please.",
    booking_date: "2099-06-15", booking_time: "14:30", status: "new",
    created_at: "2026-11-28T11:00:00.000Z", ...over,
  };
  (db.tables.forge_site_submissions ??= []).push(row);
  return row;
}
const authenticate = async (token: string) =>
  token === "token-owner" ? OWNER : token === "token-other" ? "other-1" : null;

const postReq = (url: string, token?: string, body?: unknown) =>
  new Request(url, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });

const bookingBody = {
  siteKey: PROJECT, type: "booking", name: "Ben Cole",
  email: "ben@example.com", message: "Saturday tune-up, please.",
  bookingDate: "2099-06-15", bookingTime: "14:30",
};

const BUSY_14_TO_15 = [{ start: "2099-06-15T14:00:00.000Z", end: "2099-06-15T15:00:00.000Z" }];

// ── Pure availability helpers ───────────────────────────────────────────

describe("isSlotBusy", () => {
  it("is free with no busy intervals", () => {
    expect(isSlotBusy([], "2099-06-15", "14:30")).toBe(false);
  });

  it("is busy when the 60-minute slot overlaps a busy interval", () => {
    expect(isSlotBusy(BUSY_14_TO_15, "2099-06-15", "14:30")).toBe(true);
    expect(isSlotBusy(BUSY_14_TO_15, "2099-06-15", "14:00")).toBe(true);
    expect(isSlotBusy(BUSY_14_TO_15, "2099-06-15", "13:45")).toBe(true);
  });

  it("is free when the slot only touches a busy interval at the edge", () => {
    // 15:00–16:00 starts exactly when the busy interval ends.
    expect(isSlotBusy(BUSY_14_TO_15, "2099-06-15", "15:00")).toBe(false);
    // 13:00–14:00 ends exactly when the busy interval starts.
    expect(isSlotBusy(BUSY_14_TO_15, "2099-06-15", "13:00")).toBe(false);
  });

  it("is free on another day", () => {
    expect(isSlotBusy(BUSY_14_TO_15, "2099-06-16", "14:30")).toBe(false);
  });

  it("never reports busy for a malformed date or time", () => {
    expect(isSlotBusy(BUSY_14_TO_15, "not-a-date", "14:30")).toBe(false);
    expect(isSlotBusy(BUSY_14_TO_15, "2099-06-15", "25:00")).toBe(false);
  });

  it("ignores unparseable busy intervals", () => {
    expect(isSlotBusy([{ start: "junk", end: "junk" }], "2099-06-15", "14:30")).toBe(false);
  });
});

describe("nextFreeSlots", () => {
  it("returns the next three 30-minute starts when nothing is busy", () => {
    expect(nextFreeSlots([], "2099-06-15", "14:30")).toEqual(["14:30", "15:00", "15:30"]);
  });

  it("skips busy starts and lands on the first free one after a clash", () => {
    expect(nextFreeSlots(BUSY_14_TO_15, "2099-06-15", "14:30")).toEqual(["15:00", "15:30", "16:00"]);
  });

  it("rounds an off-grid time up to the next :00/:30 boundary", () => {
    expect(nextFreeSlots([], "2099-06-15", "14:35")).toEqual(["15:00", "15:30", "16:00"]);
  });

  it("stops at the end of the day: 23:00 is the last 60-minute start", () => {
    expect(nextFreeSlots([], "2099-06-15", "22:30")).toEqual(["22:30", "23:00"]);
    expect(nextFreeSlots([], "2099-06-15", "23:00")).toEqual(["23:00"]);
    expect(nextFreeSlots([], "2099-06-15", "23:30")).toEqual([]);
  });

  it("honours the count argument", () => {
    expect(nextFreeSlots([], "2099-06-15", "09:00", 1)).toEqual(["09:00"]);
  });
});

describe("busyForDate", () => {
  it("keeps intervals overlapping the day, including one spanning midnight", () => {
    const busy = [
      { start: "2099-06-14T23:00:00.000Z", end: "2099-06-15T01:00:00.000Z" },
      { start: "2099-06-15T10:00:00.000Z", end: "2099-06-15T11:00:00.000Z" },
      { start: "2099-06-16T10:00:00.000Z", end: "2099-06-16T11:00:00.000Z" },
    ];
    expect(busyForDate(busy, "2099-06-15")).toEqual([busy[0], busy[1]]);
  });
});

// ── Submit clash check ──────────────────────────────────────────────────

describe("submit handler calendar clash", () => {
  it("answers 409 with the next free slots on a clash, and inserts nothing", async () => {
    const db = new FakeDb();
    seedProject(db);
    seedCache(db, PROJECT, BUSY_14_TO_15);
    const handle = createSubmitHandler({ db, now: () => NOW });
    const res = await handle(postReq("http://x/api/site/submit", undefined, bookingBody));
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({
      error: "That time is taken.",
      nextFreeSlots: ["15:00", "15:30", "16:00"],
    });
    expect(db.tables.forge_site_submissions ?? []).toHaveLength(0);
  });

  it("accepts a free slot when a cache row exists", async () => {
    const db = new FakeDb();
    seedProject(db);
    seedCache(db, PROJECT, BUSY_14_TO_15);
    const handle = createSubmitHandler({ db, now: () => NOW });
    const res = await handle(postReq("http://x/api/site/submit", undefined, { ...bookingBody, bookingTime: "15:00" }));
    expect(res.status).toBe(201);
    expect(db.tables.forge_site_submissions ?? []).toHaveLength(1);
  });

  it("accepts a booking when there is no cache row (today's behaviour)", async () => {
    const db = new FakeDb();
    seedProject(db);
    const handle = createSubmitHandler({ db, now: () => NOW });
    const res = await handle(postReq("http://x/api/site/submit", undefined, bookingBody));
    expect(res.status).toBe(201);
  });

  it("accepts a booking when the cache read fails (never blocks on a cache error)", async () => {
    const db = new FakeDb();
    seedProject(db);
    seedCache(db, PROJECT, BUSY_14_TO_15);
    db.failTable = "forge_site_calendar_cache";
    const handle = createSubmitHandler({ db, now: () => NOW });
    const res = await handle(postReq("http://x/api/site/submit", undefined, bookingBody));
    expect(res.status).toBe(201);
    expect(db.tables.forge_site_submissions ?? []).toHaveLength(1);
  });

  it("does not check the cache for contact submissions", async () => {
    const db = new FakeDb();
    seedProject(db);
    seedCache(db, PROJECT, BUSY_14_TO_15);
    db.failTable = "forge_site_calendar_cache";
    const handle = createSubmitHandler({ db, now: () => NOW });
    const res = await handle(postReq("http://x/api/site/submit", undefined, {
      siteKey: PROJECT, type: "contact", name: "Ana Ruiz",
      email: "ana@example.com", message: "Hello",
    }));
    expect(res.status).toBe(201);
  });
});

// ── Public availability route ───────────────────────────────────────────

describe("availability handler", () => {
  it("answers 404 with the generic body for an unknown site key", async () => {
    const db = new FakeDb();
    seedProject(db);
    const handle = createAvailabilityHandler({ db, now: () => NOW });
    const res = await handle(new Request("http://x/api/site/availability?siteKey=no-such-project"));
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: "That submission could not be accepted." });
  });

  it("answers not-checked with an empty busy list when there is no cache row", async () => {
    const db = new FakeDb();
    seedProject(db);
    const handle = createAvailabilityHandler({ db, now: () => NOW });
    const res = await handle(new Request(`http://x/api/site/availability?siteKey=${PROJECT}&date=2099-06-15`));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ availabilityChecked: false, busy: [] });
  });

  it("answers not-checked, never an error, when the cache read fails", async () => {
    const db = new FakeDb();
    seedProject(db);
    seedCache(db, PROJECT, BUSY_14_TO_15);
    db.failTable = "forge_site_calendar_cache";
    const handle = createAvailabilityHandler({ db, now: () => NOW });
    const res = await handle(new Request(`http://x/api/site/availability?siteKey=${PROJECT}`));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ availabilityChecked: false, busy: [] });
  });

  it("returns only the requested date's busy intervals when ?date is given", async () => {
    const db = new FakeDb();
    seedProject(db);
    seedCache(db, PROJECT, [
      ...BUSY_14_TO_15,
      { start: "2099-06-16T10:00:00.000Z", end: "2099-06-16T11:00:00.000Z" },
    ]);
    const handle = createAvailabilityHandler({ db, now: () => NOW });
    const res = await handle(new Request(`http://x/api/site/availability?siteKey=${PROJECT}&date=2099-06-15`));
    expect(await res.json()).toEqual({ availabilityChecked: true, busy: BUSY_14_TO_15 });
  });

  it("returns the next 7 days' busy intervals without ?date", async () => {
    const db = new FakeDb();
    seedProject(db);
    seedCache(db, PROJECT, [
      { start: "2026-11-30T10:00:00.000Z", end: "2026-11-30T11:00:00.000Z" },
      { start: "2026-12-10T10:00:00.000Z", end: "2026-12-10T11:00:00.000Z" },
    ]);
    const handle = createAvailabilityHandler({ db, now: () => NOW });
    const res = await handle(new Request(`http://x/api/site/availability?siteKey=${PROJECT}`));
    expect(await res.json()).toEqual({
      availabilityChecked: true,
      busy: [{ start: "2026-11-30T10:00:00.000Z", end: "2026-11-30T11:00:00.000Z" }],
    });
  });

  it("answers 400 without a siteKey and 405 for a non-GET method", async () => {
    const db = new FakeDb();
    const handle = createAvailabilityHandler({ db, now: () => NOW });
    expect((await handle(new Request("http://x/api/site/availability"))).status).toBe(400);
    expect((await handle(new Request(`http://x/api/site/availability?siteKey=${PROJECT}`, { method: "POST" }))).status).toBe(405);
  });
});

// ── Watched-event cache refresh ─────────────────────────────────────────

describe("connection event handler", () => {
  const event: ConnectionEvent = {
    id: "evt-1", app: "google_calendar", event: "calendar_event",
    user: OWNER, receivedAt: "2026-11-28T12:00:00.000Z", delivery: "del-1",
  };
  const freeBusyBody = {
    calendars: { primary: { busy: [{ start: "2026-12-01T10:00:00.000Z", end: "2026-12-01T11:00:00.000Z" }] } },
  };
  const okAnswer = (body: unknown): ConnectionAnswer => ({
    ok: true, status: 200, headers: {},
    json: async () => body, text: async () => JSON.stringify(body),
  });

  it("re-reads freeBusy for the ping-only event and upserts the owner's cache (other owners untouched)", async () => {
    const db = new FakeDb();
    seedProject(db, PROJECT, OWNER);
    seedProject(db, OTHER_PROJECT, "other-1");
    const calls: unknown[] = [];
    const myConnectionFetch = vi.fn(async (...args: unknown[]) => {
      calls.push(args);
      return okAnswer(freeBusyBody);
    });
    const handle = createConnectionEventHandler({ db, myConnectionFetch: myConnectionFetch as never, now: () => NOW });
    await handle(event);
    expect(calls).toHaveLength(1);
    const [person, app, url, init] = calls[0] as [unknown, string, string, Record<string, unknown>];
    expect(person).toBe(event);
    expect(app).toBe("google_calendar");
    expect(url).toBe(GOOGLE_CALENDAR_FREEBUSY_URL);
    expect(init).toEqual({
      method: "POST",
      body: {
        timeMin: "2026-11-28T12:00:00.000Z",
        timeMax: "2026-12-28T12:00:00.000Z",
        items: [{ id: "primary" }],
      },
    });
    const cache = db.tables.forge_site_calendar_cache ?? [];
    expect(cache).toHaveLength(1);
    expect(cache[0]).toMatchObject({
      project_id: PROJECT,
      busy: [{ start: "2026-12-01T10:00:00.000Z", end: "2026-12-01T11:00:00.000Z" }],
    });
  });

  it("returns quietly when the fetch answers null (no connection / no longer theirs)", async () => {
    const db = new FakeDb();
    seedProject(db);
    const myConnectionFetch = vi.fn(async () => null);
    const handle = createConnectionEventHandler({ db, myConnectionFetch: myConnectionFetch as never, now: () => NOW });
    await expect(handle(event)).resolves.toBeUndefined();
    expect(myConnectionFetch).toHaveBeenCalledTimes(1);
    expect(db.tables.forge_site_calendar_cache ?? []).toHaveLength(0);
  });

  it("ignores events for other apps and other event kinds", async () => {
    const db = new FakeDb();
    seedProject(db);
    const myConnectionFetch = vi.fn(async () => okAnswer(freeBusyBody));
    const handle = createConnectionEventHandler({ db, myConnectionFetch: myConnectionFetch as never, now: () => NOW });
    await handle({ ...event, app: "gmail", event: "email" });
    await handle({ ...event, event: "something_else" });
    expect(myConnectionFetch).not.toHaveBeenCalled();
  });

  it("throws when the fetch itself errors, so Foundable reposts the event", async () => {
    const db = new FakeDb();
    seedProject(db);
    const myConnectionFetch = vi.fn(async () => {
      throw new Error("Foundable could not make this call now");
    });
    const handle = createConnectionEventHandler({ db, myConnectionFetch: myConnectionFetch as never, now: () => NOW });
    await expect(handle(event)).rejects.toThrow("Foundable could not make this call now");
  });

  it("does not throw on a non-2xx Google answer, and writes no cache row", async () => {
    const db = new FakeDb();
    seedProject(db);
    const myConnectionFetch = vi.fn(async () => ({ ...okAnswer({}), ok: false, status: 403 }));
    const handle = createConnectionEventHandler({ db, myConnectionFetch: myConnectionFetch as never, now: () => NOW });
    await expect(handle(event)).resolves.toBeUndefined();
    expect(db.tables.forge_site_calendar_cache ?? []).toHaveLength(0);
  });

  it("does nothing when the owner has no projects", async () => {
    const db = new FakeDb();
    const myConnectionFetch = vi.fn(async () => okAnswer(freeBusyBody));
    const handle = createConnectionEventHandler({ db, myConnectionFetch: myConnectionFetch as never, now: () => NOW });
    await handle(event);
    expect(myConnectionFetch).not.toHaveBeenCalled();
  });
});

describe("extractPrimaryBusy", () => {
  it("reads calendars.primary.busy and tolerates a missing shape", () => {
    expect(extractPrimaryBusy({ calendars: { primary: { busy: BUSY_14_TO_15 } } })).toEqual(BUSY_14_TO_15);
    expect(extractPrimaryBusy({})).toEqual([]);
    expect(extractPrimaryBusy(null)).toEqual([]);
    expect(extractPrimaryBusy({ calendars: { primary: { busy: "nope" } } })).toEqual([]);
  });
});

// ── Inbox "add to calendar" ────────────────────────────────────────────

describe("add-to-calendar handler", () => {
  const url = "http://x/api/site/inbox/add-to-calendar";
  const okAnswer = (body: unknown): ConnectionAnswer => ({
    ok: true, status: 200, headers: {},
    json: async () => body, text: async () => JSON.stringify(body),
  });

  function freshDb() {
    const db = new FakeDb();
    seedProject(db);
    return db;
  }

  it("answers 401 with no token, and 404 for a submission that is not the caller's", async () => {
    const db = freshDb();
    const row = seedSubmission(db);
    const handle = createAddToCalendarHandler({
      db, authenticate, myConnectionFetch: async () => okAnswer({}),
    });
    expect((await handle(postReq(url, undefined, { submissionId: row.id })))).toHaveProperty("status", 401);
    const other = await handle(postReq(url, "token-other", { submissionId: row.id }));
    expect(other.status).toBe(404);
    const unknown = await handle(postReq(url, "token-owner", { submissionId: "no-such-submission" }));
    expect(unknown.status).toBe(404);
  });

  it("answers 400 for a non-booking submission and for a booking with no date", async () => {
    const db = freshDb();
    const contact = seedSubmission(db, { type: "contact", booking_date: null, booking_time: null });
    const dateless = seedSubmission(db, { booking_date: null, booking_time: null });
    const handle = createAddToCalendarHandler({
      db, authenticate, myConnectionFetch: async () => okAnswer({}),
    });
    expect((await handle(postReq(url, "token-owner", { submissionId: contact.id })))).toHaveProperty("status", 400);
    expect((await handle(postReq(url, "token-owner", { submissionId: dateless.id })))).toHaveProperty("status", 400);
  });

  it("answers 409 when not connected, and leaves the submission untouched", async () => {
    const db = freshDb();
    const row = seedSubmission(db);
    const handle = createAddToCalendarHandler({
      db, authenticate, myConnectionFetch: async () => null,
    });
    const res = await handle(postReq(url, "token-owner", { submissionId: row.id }));
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: "Connect Google Calendar in Studio first." });
    expect(row.status).toBe("new");
  });

  it("answers 502 on a Google failure, and leaves the submission untouched", async () => {
    const db = freshDb();
    const row = seedSubmission(db);
    const handle = createAddToCalendarHandler({
      db, authenticate, myConnectionFetch: async () => ({ ...okAnswer({}), ok: false, status: 500 }),
    });
    const res = await handle(postReq(url, "token-owner", { submissionId: row.id }));
    expect(res.status).toBe(502);
    expect(row.status).toBe("new");
  });

  it("creates the event once with the right actionKey, then marks the submission read", async () => {
    const db = freshDb();
    const row = seedSubmission(db);
    const calls: unknown[] = [];
    const myConnectionFetch = vi.fn(async (...args: unknown[]) => {
      calls.push(args);
      return okAnswer({ id: "google-event-1" });
    });
    const handle = createAddToCalendarHandler({
      db, authenticate, myConnectionFetch: myConnectionFetch as never,
    });
    const res = await handle(postReq(url, "token-owner", { submissionId: row.id }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ added: true });
    expect(calls).toHaveLength(1);
    const [person, app, address, init] = calls[0] as [unknown, string, string, Record<string, unknown>];
    expect(person).toBe("token-owner");
    expect(app).toBe("google_calendar");
    expect(address).toBe("https://www.googleapis.com/calendar/v3/calendars/primary/events");
    expect(init).toMatchObject({
      method: "POST",
      actionKey: `booking-event:${row.id}`,
    });
    const body = init.body as Record<string, unknown>;
    expect(body.summary).toBe("Booking: Ben Cole");
    expect(body.start).toEqual({ dateTime: "2099-06-15T14:30:00.000Z", timeZone: "UTC" });
    // 60-minute slot: the booking form carries no duration.
    expect(body.end).toEqual({ dateTime: "2099-06-15T15:30:00.000Z", timeZone: "UTC" });
    expect(body.description as string).toContain("Saturday tune-up, please.");
    expect(row.status).toBe("read");
  });

  it("answers 502 when the calendar call itself throws", async () => {
    const db = freshDb();
    const row = seedSubmission(db);
    const handle = createAddToCalendarHandler({
      db,
      authenticate,
      myConnectionFetch: async () => {
        throw new Error("refused");
      },
    });
    const res = await handle(postReq(url, "token-owner", { submissionId: row.id }));
    expect(res.status).toBe(502);
    expect(row.status).toBe("new");
  });
});

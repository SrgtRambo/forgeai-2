// Tests for the Forge AI site-submissions API (design doc §API):
// pure validation, the submit handler with an injected fake Supabase client,
// and the inbox handler's ownership checks. No live database, no network.
import { describe, expect, it } from "vitest";
import { validateSubmission } from "../lib/site-submissions";
import {
  buildOwnerNotificationEmail, createInboxHandler, createSubmitHandler, verifyTurnstileToken,
  type DbResult, type SubmissionQueryBuilder, type SubmissionsDb, type SubmissionTable,
} from "../lib/site-submissions.server";
import type { Email, SentEmail } from "../lib/email.server";

// ── Fake Supabase client ────────────────────────────────────────────────
// Implements only the chain the handlers use: from().select/insert/update()
// with eq/gte/order/limit, ending in maybeSingle()/single() or a bare await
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
    if (this.table === "forge_projects") return this.db.projects;
    if (this.table === "forge_site_payment_keys") return this.db.paymentKeys;
    if (this.table === "forge_site_calendar_cache") return this.db.calendarCache;
    return this.db.submissions;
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
    if (this.kind === "insert") {
      const rows = (Array.isArray(this.values) ? this.values : [this.values as Row]).map((v) => {
        const row: Row = { ...v, id: `sub-${++this.db.seq}`, created_at: this.db.nextCreatedAt() };
        this.db.submissions.push(row);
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
  projects: Row[] = [];
  submissions: Row[] = [];
  paymentKeys: Row[] = [];
  calendarCache: Row[] = [];
  seq = 0;
  from(table: string): SubmissionTable {
    return new FakeTable(this, table);
  }
  /** Monotonic created_at for inserted rows, so ordering is deterministic. */
  nextCreatedAt(): string {
    return new Date(Date.UTC(2026, 10, 28, 12, 0, this.seq)).toISOString();
  }
}

const NOW = new Date("2026-11-28T12:00:00Z");
const OWNER = "owner-1";
const PROJECT = "proj-1";

function seedProject(db: FakeDb, id = PROJECT, userId = OWNER, over: Partial<Row> = {}) {
  db.projects.push({ id, user_id: userId, name: "Northside Bike Works", ...over });
}
function seedSubmission(db: FakeDb, over: Partial<Row> = {}): Row {
  const row: Row = {
    id: `seed-${++db.seq}`, project_id: PROJECT, type: "contact", name: "Ana Ruiz",
    email: "ana@example.com", phone: null, message: "Hello", booking_date: null,
    booking_time: null, status: "new", created_at: "2026-11-28T11:00:00.000Z", ...over,
  };
  db.submissions.push(row);
  return row;
}
const authenticate = async (token: string) =>
  token === "token-owner" ? OWNER : token === "token-other" ? "other-1" : null;

const submitReq = (body: unknown, method = "POST") =>
  new Request("http://x/api/site/submit", {
    method,
    headers: { "content-type": "application/json" },
    body: method === "POST" ? JSON.stringify(body) : undefined,
  });
const inboxReq = (url: string, method = "GET", token?: string, body?: unknown) =>
  new Request(url, {
    method,
    headers: {
      "content-type": "application/json",
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });

const goodContact = {
  siteKey: PROJECT, type: "contact", name: "Ana Ruiz",
  email: "ana@example.com", phone: "555-123-4567", message: "Do you have Saturday slots?",
};
const goodBooking = {
  ...goodContact, type: "booking", bookingDate: "2099-06-15", bookingTime: "14:30",
};

// ── Pure validation ─────────────────────────────────────────────────────

describe("validateSubmission", () => {
  it("accepts a good contact submission", () => {
    const r = validateSubmission(goodContact, NOW);
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.value).toMatchObject({
        siteKey: PROJECT, type: "contact", name: "Ana Ruiz",
        email: "ana@example.com", phone: "555-123-4567", bookingDate: null, bookingTime: null,
      });
    }
  });

  it("accepts a good booking with a future date and HH:MM time", () => {
    const r = validateSubmission(goodBooking, NOW);
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.value).toMatchObject({ bookingDate: "2099-06-15", bookingTime: "14:30" });
  });

  it("strips HTML tags from strings", () => {
    const r = validateSubmission(
      { ...goodContact, name: "<b>Ana</b> Ruiz", message: "<script>alert(1)</script>Hi" }, NOW,
    );
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.value.name).toBe("Ana Ruiz");
      expect(r.value.message).toBe("alert(1)Hi");
    }
  });

  it("rejects a bad email, a long name, a long message, and a long phone", () => {
    for (const [over, field] of [
      [{ email: "not-an-email" }, "email"],
      [{ email: `${"a".repeat(250)}@example.com` }, "email"],
      [{ name: "A".repeat(101) }, "name"],
      [{ message: "x".repeat(2001) }, "message"],
      [{ phone: "1".repeat(31) }, "phone"],
    ] as const) {
      const r = validateSubmission({ ...goodContact, ...over }, NOW);
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.field).toBe(field);
    }
  });

  it("rejects an unknown type and a missing site key", () => {
    expect(validateSubmission({ ...goodContact, type: "support" }, NOW)).toMatchObject({ ok: false, field: "type" });
    const { siteKey: _siteKey, ...noKey } = goodContact;
    expect(validateSubmission(noKey, NOW)).toMatchObject({ ok: false, field: "siteKey" });
  });

  it("rejects a filled honeypot", () => {
    const r = validateSubmission({ ...goodContact, website: "http://spam.example" }, NOW);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.field).toBe("website");
  });

  it("rejects a booking in the past, without a time, and with a bad time", () => {
    expect(validateSubmission({ ...goodBooking, bookingDate: "2000-01-01" }, NOW))
      .toMatchObject({ ok: false, field: "bookingDate" });
    expect(validateSubmission({ ...goodBooking, bookingDate: "not-a-date" }, NOW))
      .toMatchObject({ ok: false, field: "bookingDate" });
    const { bookingTime: _t, ...noTime } = goodBooking;
    expect(validateSubmission(noTime, NOW)).toMatchObject({ ok: false, field: "bookingTime" });
    expect(validateSubmission({ ...goodBooking, bookingTime: "25:00" }, NOW))
      .toMatchObject({ ok: false, field: "bookingTime" });
  });

  it("allows a booking for today", () => {
    const r = validateSubmission({ ...goodBooking, bookingDate: "2026-11-28" }, NOW);
    expect(r.ok).toBe(true);
  });

  it("accepts a phone-only booking and rejects a booking with no contact channel", () => {
    const { email: _email, ...phoneOnly } = goodBooking;
    const r = validateSubmission(phoneOnly, NOW);
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.value.email).toBe(null);
      expect(r.value.phone).toBe("555-123-4567");
    }
    const { email: _e2, phone: _phone, ...noContact } = goodBooking;
    expect(validateSubmission(noContact, NOW)).toMatchObject({ ok: false, field: "email" });
  });

  it("rejects a contact submission without an email", () => {
    const { email: _email, ...noEmail } = goodContact;
    expect(validateSubmission(noEmail, NOW)).toMatchObject({ ok: false, field: "email" });
  });
});

// ── Submit handler (fake client) ────────────────────────────────────────

describe("submit handler", () => {
  it("round-trips a good submission: 201 with id and status new", async () => {
    const db = new FakeDb();
    seedProject(db);
    const handle = createSubmitHandler({ db, now: () => NOW });
    const res = await handle(submitReq(goodContact));
    expect(res.status).toBe(201);
    const body = await res.json();
    expect(body.status).toBe("new");
    expect(typeof body.id).toBe("string");
    expect(db.submissions).toHaveLength(1);
    expect(db.submissions[0]).toMatchObject({
      project_id: PROJECT, type: "contact", name: "Ana Ruiz",
      email: "ana@example.com", message: "Do you have Saturday slots?",
    });
  });

  it("stores a booking's date and time", async () => {
    const db = new FakeDb();
    seedProject(db);
    const handle = createSubmitHandler({ db, now: () => NOW });
    expect((await handle(submitReq(goodBooking))).status).toBe(201);
    expect(db.submissions[0]).toMatchObject({ booking_date: "2099-06-15", booking_time: "14:30" });
  });

  it("answers 404 for an unknown site key and stores nothing", async () => {
    const db = new FakeDb();
    seedProject(db);
    const handle = createSubmitHandler({ db, now: () => NOW });
    const res = await handle(submitReq({ ...goodContact, siteKey: "no-such-project" }));
    expect(res.status).toBe(404);
    expect((await res.json()).error).toBe("That submission could not be accepted.");
    expect(db.submissions).toHaveLength(0);
  });

  it("answers 400 with the field for bad input", async () => {
    const db = new FakeDb();
    seedProject(db);
    const handle = createSubmitHandler({ db, now: () => NOW });
    const res = await handle(submitReq({ ...goodContact, email: "bad" }));
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ field: "email" });
    expect(db.submissions).toHaveLength(0);
  });

  it("answers 429 once the hourly cap is reached, and allows the 50th", async () => {
    const db = new FakeDb();
    seedProject(db);
    for (let i = 0; i < 50; i++) seedSubmission(db, { created_at: "2026-11-28T11:30:00.000Z" });
    const handle = createSubmitHandler({ db, now: () => NOW });
    const over = await handle(submitReq(goodContact));
    expect(over.status).toBe(429);
    expect(db.submissions).toHaveLength(50);

    const db2 = new FakeDb();
    seedProject(db2);
    for (let i = 0; i < 49; i++) seedSubmission(db2, { created_at: "2026-11-28T11:30:00.000Z" });
    const handle2 = createSubmitHandler({ db: db2, now: () => NOW });
    expect((await handle2(submitReq(goodContact))).status).toBe(201);
  });

  it("does not count submissions from over an hour ago toward the cap", async () => {
    const db = new FakeDb();
    seedProject(db);
    for (let i = 0; i < 60; i++) seedSubmission(db, { created_at: "2026-11-28T10:00:00.000Z" });
    const handle = createSubmitHandler({ db, now: () => NOW });
    expect((await handle(submitReq(goodContact))).status).toBe(201);
  });

  it("answers 405 for a non-POST method", async () => {
    const db = new FakeDb();
    const handle = createSubmitHandler({ db, now: () => NOW });
    expect((await handle(submitReq(null, "GET"))).status).toBe(405);
  });
});

// ── Owner notification email (design doc §2B) ──────────────────────────

describe("owner notification email", () => {
  const sent: Email[] = [];
  const queuedMailer = async (email: Email): Promise<SentEmail> => {
    sent.push(email);
    return { status: "queued" };
  };
  const fresh = () => {
    sent.length = 0;
    const db = new FakeDb();
    seedProject(db, PROJECT, OWNER, { notify_email: "owner@example.com" });
    return db;
  };

  it("emails the owner on submission: right to, subject, reply-to, body, idempotency key", async () => {
    const db = fresh();
    const handle = createSubmitHandler({ db, now: () => NOW, sendEmail: queuedMailer });
    const res = await handle(submitReq(goodContact));
    expect(res.status).toBe(201);
    expect(sent).toHaveLength(1);
    const email = sent[0]!;
    expect(email.to).toBe("owner@example.com");
    expect(email.subject).toBe("New contact message on Northside Bike Works");
    expect(email.replyTo).toBe("ana@example.com");
    expect(email.text).toContain("Ana Ruiz");
    expect(email.text).toContain("ana@example.com");
    expect(email.text).toContain("555-123-4567");
    expect(email.text).toContain("Do you have Saturday slots?");
    expect(email.text).toContain(`/inbox/${PROJECT}`);
    expect(email.idempotencyKey).toBe(`submission-${db.submissions[0]!.id}`);
  });

  it("names a booking and its date and time in the email", async () => {
    const db = fresh();
    const handle = createSubmitHandler({ db, now: () => NOW, sendEmail: queuedMailer });
    expect((await handle(submitReq(goodBooking))).status).toBe(201);
    expect(sent).toHaveLength(1);
    expect(sent[0]!.subject).toBe("New booking request on Northside Bike Works");
    expect(sent[0]!.text).toContain("2099-06-15");
    expect(sent[0]!.text).toContain("14:30");
  });

  it("sends no email when notify_email is unset, and still returns 201", async () => {
    sent.length = 0;
    const db = new FakeDb();
    seedProject(db);
    const handle = createSubmitHandler({ db, now: () => NOW, sendEmail: queuedMailer });
    const res = await handle(submitReq(goodContact));
    expect(res.status).toBe(201);
    expect(sent).toHaveLength(0);
  });

  it("still returns 201 when the mailer reports not_available", async () => {
    const db = fresh();
    const unavailable = async (email: Email): Promise<SentEmail> => {
      sent.push(email);
      return { status: "not_available", message: "No email where this runs." };
    };
    const handle = createSubmitHandler({ db, now: () => NOW, sendEmail: unavailable });
    const res = await handle(submitReq(goodContact));
    expect(res.status).toBe(201);
    expect(sent).toHaveLength(1);
    expect(db.submissions).toHaveLength(1);
  });

  it("still returns 201 when the mailer throws", async () => {
    const db = fresh();
    const throwing = async (): Promise<SentEmail> => {
      throw new Error("mailer exploded");
    };
    const handle = createSubmitHandler({ db, now: () => NOW, sendEmail: throwing });
    const res = await handle(submitReq(goodContact));
    expect(res.status).toBe(201);
    expect(db.submissions).toHaveLength(1);
  });

  it("builds the notification email with a per-submission idempotency key", () => {
    const email = buildOwnerNotificationEmail({
      projectId: PROJECT, projectName: "Northside Bike Works", submissionId: "sub-9",
      type: "contact", name: "Ana Ruiz", email: "ana@example.com", phone: null,
      message: "Hello", bookingDate: null, bookingTime: null,
      notifyEmail: "owner@example.com",
      inboxUrl: (id) => `https://forgeai.foundable.app/inbox/${id}`,
    });
    expect(email.idempotencyKey).toBe("submission-sub-9");
    expect(email.replyTo).toBe("ana@example.com");
    expect(email.text).toContain("https://forgeai.foundable.app/inbox/proj-1");
  });
});

// ── Turnstile spam protection (design doc §2B) ─────────────────────────

describe("turnstile verification", () => {
  const withSecret = (db: FakeDb, verify: (token: string) => Promise<boolean>) =>
    createSubmitHandler({ db, now: () => NOW, turnstileSecret: "secret-1", verifyTurnstile: verify });

  it("answers 400 when the secret is set and the token is missing", async () => {
    const db = new FakeDb();
    seedProject(db);
    const handle = withSecret(db, async () => true);
    const res = await handle(submitReq(goodContact));
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ field: "turnstileToken" });
    expect(db.submissions).toHaveLength(0);
  });

  it("answers 400 when verification fails, and stores nothing", async () => {
    const db = new FakeDb();
    seedProject(db);
    const seen: string[] = [];
    const handle = withSecret(db, async (t) => {
      seen.push(t);
      return false;
    });
    const res = await handle(submitReq({ ...goodContact, turnstileToken: "bad-token" }));
    expect(res.status).toBe(400);
    expect(seen).toEqual(["bad-token"]);
    expect(db.submissions).toHaveLength(0);
  });

  it("accepts a verified token and passes it to the verifier", async () => {
    const db = new FakeDb();
    seedProject(db);
    const seen: string[] = [];
    const handle = withSecret(db, async (t) => {
      seen.push(t);
      return true;
    });
    const res = await handle(submitReq({ ...goodContact, turnstileToken: "good-token" }));
    expect(res.status).toBe(201);
    expect(seen).toEqual(["good-token"]);
  });

  it("skips verification entirely when the secret is unset — even with a token present", async () => {
    const db = new FakeDb();
    seedProject(db);
    let calls = 0;
    const handle = createSubmitHandler({
      db, now: () => NOW,
      verifyTurnstile: async () => {
        calls++;
        return false;
      },
    });
    const res = await handle(submitReq({ ...goodContact, turnstileToken: "whatever" }));
    expect(res.status).toBe(201);
    expect(calls).toBe(0);
  });

  it("still enforces the honeypot with Turnstile configured and a valid token", async () => {
    const db = new FakeDb();
    seedProject(db);
    const handle = withSecret(db, async () => true);
    const res = await handle(
      submitReq({ ...goodContact, website: "http://spam.example", turnstileToken: "good-token" }),
    );
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ field: "website" });
    expect(db.submissions).toHaveLength(0);
  });
});

describe("verifyTurnstileToken", () => {
  const fetchStub = (ok: boolean) =>
    (async () =>
      Response.json({ success: ok })) as unknown as typeof fetch;

  it("returns true only when Cloudflare answers success", async () => {
    expect(await verifyTurnstileToken("tok", "sec", fetchStub(true))).toBe(true);
    expect(await verifyTurnstileToken("tok", "sec", fetchStub(false))).toBe(false);
  });

  it("returns false when the verify call throws", async () => {
    const throwing = (async () => {
      throw new Error("offline");
    }) as unknown as typeof fetch;
    expect(await verifyTurnstileToken("tok", "sec", throwing)).toBe(false);
  });

  it("posts the secret and token to the siteverify endpoint", async () => {
    let seenUrl = "";
    let seenBody = "";
    const spy = (async (url: string, init: RequestInit) => {
      seenUrl = url;
      seenBody = String(init.body);
      return Response.json({ success: true });
    }) as unknown as typeof fetch;
    expect(await verifyTurnstileToken("tok-1", "sec-1", spy)).toBe(true);
    expect(seenUrl).toBe("https://challenges.cloudflare.com/turnstile/v0/siteverify");
    expect(seenBody).toContain("secret=sec-1");
    expect(seenBody).toContain("response=tok-1");
  });
});

// ── Inbox handler (fake client) ─────────────────────────────────────────

describe("inbox handler", () => {
  it("owner sees rows newest-first with camelCase fields", async () => {
    const db = new FakeDb();
    seedProject(db);
    seedSubmission(db, { id: "old", name: "Old", created_at: "2026-11-28T10:00:00.000Z" });
    seedSubmission(db, {
      id: "new", name: "New", type: "booking", booking_date: "2099-06-15",
      booking_time: "14:30", created_at: "2026-11-28T11:00:00.000Z",
    });
    const handle = createInboxHandler({ db, authenticate });
    const res = await handle(inboxReq(`http://x/api/site/inbox?projectId=${PROJECT}`, "GET", "token-owner"));
    expect(res.status).toBe(200);
    const { submissions } = await res.json();
    expect(submissions.map((s: { id: string }) => s.id)).toEqual(["new", "old"]);
    expect(submissions[0]).toMatchObject({
      type: "booking", name: "New", bookingDate: "2099-06-15", bookingTime: "14:30", status: "new",
    });
  });

  it("non-owner and unknown project both get 404", async () => {
    const db = new FakeDb();
    seedProject(db);
    seedSubmission(db);
    const handle = createInboxHandler({ db, authenticate });
    const other = await handle(inboxReq(`http://x/api/site/inbox?projectId=${PROJECT}`, "GET", "token-other"));
    expect(other.status).toBe(404);
    const unknown = await handle(inboxReq("http://x/api/site/inbox?projectId=nope", "GET", "token-owner"));
    expect(unknown.status).toBe(404);
  });

  it("answers 401 without a token", async () => {
    const db = new FakeDb();
    seedProject(db);
    const handle = createInboxHandler({ db, authenticate });
    const res = await handle(inboxReq(`http://x/api/site/inbox?projectId=${PROJECT}`, "GET"));
    expect(res.status).toBe(401);
  });

  it("mark-read works for the owner and shows up on the next list", async () => {
    const db = new FakeDb();
    seedProject(db);
    const row = seedSubmission(db);
    const handle = createInboxHandler({ db, authenticate });
    const res = await handle(
      inboxReq("http://x/api/site/inbox", "PATCH", "token-owner", { id: row.id, status: "read" }),
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ id: row.id, status: "read" });
    expect(row.status).toBe("read");
    const listed = await handle(inboxReq(`http://x/api/site/inbox?projectId=${PROJECT}`, "GET", "token-owner"));
    expect((await listed.json()).submissions[0].status).toBe("read");
  });

  it("mark-read is refused for a non-owner and for a bad status", async () => {
    const db = new FakeDb();
    seedProject(db);
    const row = seedSubmission(db);
    const handle = createInboxHandler({ db, authenticate });
    const other = await handle(
      inboxReq("http://x/api/site/inbox", "PATCH", "token-other", { id: row.id, status: "read" }),
    );
    expect(other.status).toBe(404);
    expect(row.status).toBe("new");
    const bad = await handle(
      inboxReq("http://x/api/site/inbox", "PATCH", "token-owner", { id: row.id, status: "deleted" }),
    );
    expect(bad.status).toBe(400);
    const missing = await handle(
      inboxReq("http://x/api/site/inbox", "PATCH", "token-owner", { id: "nope", status: "read" }),
    );
    expect(missing.status).toBe(404);
  });
});

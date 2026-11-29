// Tests for the Gmail reply connector (connectors plan §4.3): the
// inbox reply route with a stubbed myConnectionFetch, and the inbox
// GET `replied` flag. Never a real Google call — myConnectionFetch is
// stubbed everywhere.
import { describe, expect, it, vi } from "vitest";
import { buildReplyRaw, createInboxReplyHandler, GMAIL_SEND_URL } from "../lib/site-inbox-reply.server";
import { createInboxHandler, type DbResult, type SubmissionQueryBuilder, type SubmissionsDb, type SubmissionTable } from "../lib/site-submissions.server";
import type { ConnectionAnswer } from "../lib/connections.server";

// ── Fake Supabase client ────────────────────────────────────────────────
// Generic table map: from().select/insert/update/upsert() with
// eq/gte/order/limit, ending in maybeSingle()/single() or a bare await
// (the list queries). Rows live in memory. Same shape as the calendar
// tests' fake; failUpdate simulates a row update failing after the
// mail was already sent.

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
    if (this.kind === "update" && this.db.failUpdate) throw new Error(`boom: ${this.table}`);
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
  /** When set, every update query throws (the row update after send fails). */
  failUpdate = false;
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

function seedProject(db: FakeDb, id = PROJECT, userId = OWNER, name = "Northside Bike Works") {
  (db.tables.forge_projects ??= []).push({ id, user_id: userId, name });
}
function seedSubmission(db: FakeDb, over: Partial<Row> = {}): Row {
  const row: Row = {
    id: `seed-${++db.seq}`, project_id: PROJECT, type: "contact", name: "Ana Ruiz",
    email: "ana@example.com", phone: null, message: "Do you repair e-bikes?",
    booking_date: null, booking_time: null, status: "new", payload: {},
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

const decodeRaw = (raw: string) => Buffer.from(raw, "base64url").toString("utf-8");

const okAnswer = (body: unknown): ConnectionAnswer => ({
  ok: true, status: 200, headers: {},
  json: async () => body, text: async () => JSON.stringify(body),
});

// ── The raw RFC 822 message ─────────────────────────────────────────────

describe("buildReplyRaw", () => {
  it("decodes to the right To, Subject and plain-text body", () => {
    const raw = buildReplyRaw({
      to: "ana@example.com",
      businessName: "Northside Bike Works",
      text: "Yes — we repair e-bikes.\nBring it by any time.",
    });
    const decoded = decodeRaw(raw);
    expect(decoded).toContain("To: ana@example.com");
    expect(decoded).toContain("Subject: Re: Your message to Northside Bike Works");
    expect(decoded).toContain("Content-Type: text/plain");
    expect(decoded).toContain("Yes — we repair e-bikes.\nBring it by any time.");
    // Base64url: no + / or = padding.
    expect(raw).not.toMatch(/[+/=]/);
  });
});

// ── Reply route ─────────────────────────────────────────────────────────

describe("inbox reply handler", () => {
  const url = "http://x/api/site/inbox/reply";

  function freshDb() {
    const db = new FakeDb();
    seedProject(db);
    return db;
  }

  it("answers 401 with no token, and 503 when the auth check throws", async () => {
    const db = freshDb();
    const row = seedSubmission(db);
    const handle = createInboxReplyHandler({
      db, authenticate, myConnectionFetch: async () => okAnswer({ id: "gmail-1" }), now: () => NOW,
    });
    expect((await handle(postReq(url, undefined, { submissionId: row.id, text: "Hi" })))).toHaveProperty("status", 401);
    const throwing = createInboxReplyHandler({
      db,
      authenticate: async () => {
        throw new Error("auth down");
      },
      myConnectionFetch: async () => okAnswer({ id: "gmail-1" }),
      now: () => NOW,
    });
    const res = await throwing(postReq(url, "token-owner", { submissionId: row.id, text: "Hi" }));
    expect(res.status).toBe(503);
  });

  it("answers 404 for an unknown submission and for a submission that is not the caller's", async () => {
    const db = freshDb();
    const row = seedSubmission(db);
    const handle = createInboxReplyHandler({
      db, authenticate, myConnectionFetch: async () => okAnswer({ id: "gmail-1" }), now: () => NOW,
    });
    expect((await handle(postReq(url, "token-owner", { submissionId: "no-such-submission", text: "Hi" })))).toHaveProperty("status", 404);
    expect((await handle(postReq(url, "token-other", { submissionId: row.id, text: "Hi" })))).toHaveProperty("status", 404);
  });

  it("answers 400 with the text field for missing, blank and oversize replies", async () => {
    const db = freshDb();
    const row = seedSubmission(db);
    const handle = createInboxReplyHandler({
      db, authenticate, myConnectionFetch: async () => okAnswer({ id: "gmail-1" }), now: () => NOW,
    });
    const missing = await handle(postReq(url, "token-owner", { submissionId: row.id }));
    expect(missing.status).toBe(400);
    expect(await missing.json()).toEqual({ error: "Add a reply.", field: "text" });
    const blank = await handle(postReq(url, "token-owner", { submissionId: row.id, text: "   " }));
    expect(blank.status).toBe(400);
    expect(await blank.json()).toEqual({ error: "Add a reply.", field: "text" });
    const oversize = await handle(postReq(url, "token-owner", { submissionId: row.id, text: "x".repeat(2001) }));
    expect(oversize.status).toBe(400);
    expect(await oversize.json()).toEqual({ error: "Keep your reply to 2000 characters or fewer.", field: "text" });
    // Exactly 2000 characters is accepted.
    const exact = await handle(postReq(url, "token-owner", { submissionId: row.id, text: "x".repeat(2000) }));
    expect(exact.status).toBe(200);
  });

  it("answers 400 with the submissionId field when it is missing", async () => {
    const db = freshDb();
    seedSubmission(db);
    const handle = createInboxReplyHandler({
      db, authenticate, myConnectionFetch: async () => okAnswer({ id: "gmail-1" }), now: () => NOW,
    });
    const res = await handle(postReq(url, "token-owner", { text: "Hi" }));
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "Add the message to reply to.", field: "submissionId" });
  });

  it("strips HTML tags from the reply before sending", async () => {
    const db = freshDb();
    const row = seedSubmission(db);
    const calls: unknown[] = [];
    const myConnectionFetch = vi.fn(async (...args: unknown[]) => {
      calls.push(args);
      return okAnswer({ id: "gmail-1" });
    });
    const handle = createInboxReplyHandler({
      db, authenticate, myConnectionFetch: myConnectionFetch as never, now: () => NOW,
    });
    const res = await handle(postReq(url, "token-owner", { submissionId: row.id, text: "<b>Hi</b> <script>alert(1)</script>there" }));
    expect(res.status).toBe(200);
    const init = (calls[0] as unknown[])[3] as { body: { raw: string } };
    const decoded = decodeRaw(init.body.raw);
    expect(decoded).not.toContain("<b>");
    expect(decoded).not.toContain("<script>");
    expect(decoded).toContain("Hi alert(1)there");
  });

  it("answers 400 when the submission has no email address to reply to", async () => {
    const db = freshDb();
    const row = seedSubmission(db, { email: null, phone: "555-0100" });
    const myConnectionFetch = vi.fn(async () => okAnswer({ id: "gmail-1" }));
    const handle = createInboxReplyHandler({
      db, authenticate, myConnectionFetch: myConnectionFetch as never, now: () => NOW,
    });
    const res = await handle(postReq(url, "token-owner", { submissionId: row.id, text: "Hi" }));
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "That submission has no email address to reply to." });
    expect(myConnectionFetch).not.toHaveBeenCalled();
  });

  it("answers 409 when Gmail is not connected, and leaves the submission untouched", async () => {
    const db = freshDb();
    const row = seedSubmission(db, { payload: { source: "web" } });
    const handle = createInboxReplyHandler({
      db, authenticate, myConnectionFetch: async () => null, now: () => NOW,
    });
    const res = await handle(postReq(url, "token-owner", { submissionId: row.id, text: "Hi" }));
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: "Connect Gmail in Studio first." });
    expect(row.status).toBe("new");
    expect(row.payload).toEqual({ source: "web" });
  });

  it("answers 502 on a Gmail failure, and leaves the submission untouched", async () => {
    const db = freshDb();
    const row = seedSubmission(db);
    const handle = createInboxReplyHandler({
      db, authenticate, myConnectionFetch: async () => ({ ...okAnswer({}), ok: false, status: 500 }), now: () => NOW,
    });
    const res = await handle(postReq(url, "token-owner", { submissionId: row.id, text: "Hi" }));
    expect(res.status).toBe(502);
    expect(row.status).toBe("new");
    expect(row.payload).toEqual({});
  });

  it("answers 502 when the Gmail call itself throws", async () => {
    const db = freshDb();
    const row = seedSubmission(db);
    const handle = createInboxReplyHandler({
      db,
      authenticate,
      myConnectionFetch: async () => {
        throw new Error("refused");
      },
      now: () => NOW,
    });
    const res = await handle(postReq(url, "token-owner", { submissionId: row.id, text: "Hi" }));
    expect(res.status).toBe(502);
    expect(row.status).toBe("new");
  });

  it("sends once with the right actionKey, then marks the submission read and stores the message id in payload", async () => {
    const db = freshDb();
    const row = seedSubmission(db, { payload: { source: "web", utm: "footer" } });
    const calls: unknown[] = [];
    const myConnectionFetch = vi.fn(async (...args: unknown[]) => {
      calls.push(args);
      return okAnswer({ id: "gmail-msg-1" });
    });
    const handle = createInboxReplyHandler({
      db, authenticate, myConnectionFetch: myConnectionFetch as never, now: () => NOW,
    });
    const res = await handle(postReq(url, "token-owner", { submissionId: row.id, text: "Yes — bring it by." }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ replied: true, messageId: "gmail-msg-1" });
    expect(calls).toHaveLength(1);
    const [person, app, address, init] = calls[0] as [unknown, string, string, Record<string, unknown>];
    expect(person).toBe("token-owner");
    expect(app).toBe("gmail");
    expect(address).toBe(GMAIL_SEND_URL);
    expect(init).toMatchObject({ method: "POST", actionKey: `reply:${row.id}` });
    const decoded = decodeRaw((init.body as { raw: string }).raw);
    expect(decoded).toContain("To: ana@example.com");
    expect(decoded).toContain("Subject: Re: Your message to Northside Bike Works");
    expect(decoded).toContain("Yes — bring it by.");
    expect(row.status).toBe("read");
    // Existing payload keys survive the merge.
    expect(row.payload).toEqual({
      source: "web",
      utm: "footer",
      reply: { gmailMessageId: "gmail-msg-1", repliedAt: "2026-11-28T12:00:00.000Z" },
    });
  });

  it("treats a repeated done answer as success without a second send, keeping the id the first call stored", async () => {
    const db = freshDb();
    const row = seedSubmission(db, {
      payload: { reply: { gmailMessageId: "gmail-msg-1", repliedAt: "2026-11-28T11:00:00.000Z" } },
      status: "read",
    });
    const repeatedDone: ConnectionAnswer = {
      ok: true, status: 200, headers: {}, repeated: "done",
      json: async () => null, text: async () => "",
    };
    const myConnectionFetch = vi.fn(async () => repeatedDone);
    const handle = createInboxReplyHandler({
      db, authenticate, myConnectionFetch: myConnectionFetch as never, now: () => NOW,
    });
    // The retry: one call to myConnectionFetch, which answers that the
    // first call already sent it — the handler sends nothing itself.
    const res = await handle(postReq(url, "token-owner", { submissionId: row.id, text: "Yes — bring it by." }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ replied: true, messageId: null });
    expect(myConnectionFetch).toHaveBeenCalledTimes(1);
    expect(row.status).toBe("read");
    expect((row.payload as { reply: { gmailMessageId: string } }).reply.gmailMessageId).toBe("gmail-msg-1");
  });

  it("answers 502 when the row update fails after the mail was sent — and the retry is safe", async () => {
    const db = freshDb();
    const row = seedSubmission(db);
    const myConnectionFetch = vi.fn(async () => okAnswer({ id: "gmail-msg-1" }));
    const handle = createInboxReplyHandler({
      db, authenticate, myConnectionFetch: myConnectionFetch as never, now: () => NOW,
    });
    db.failUpdate = true;
    const res = await handle(postReq(url, "token-owner", { submissionId: row.id, text: "Hi" }));
    expect(res.status).toBe(502);
    expect(await res.json()).toEqual({
      error: "The reply was sent, but the inbox could not record it. Try again — the reply will not be sent twice.",
    });
    // The mail went out (one Gmail call) but the row was not marked.
    expect(myConnectionFetch).toHaveBeenCalledTimes(1);
    expect(row.status).toBe("new");
    // The retry: the update works now, and the actionKey means Gmail
    // answers repeated-done instead of sending again.
    db.failUpdate = false;
    const repeatedDone: ConnectionAnswer = {
      ok: true, status: 200, headers: {}, repeated: "done",
      json: async () => null, text: async () => "",
    };
    myConnectionFetch.mockResolvedValueOnce(repeatedDone);
    const retry = await handle(postReq(url, "token-owner", { submissionId: row.id, text: "Hi" }));
    expect(retry.status).toBe(200);
    expect(await retry.json()).toEqual({ replied: true, messageId: null });
    expect(row.status).toBe("read");
  });
});

// ── Inbox GET `replied` flag ────────────────────────────────────────────

describe("inbox GET replied flag", () => {
  const getReq = (url: string, token?: string) =>
    new Request(url, {
      method: "GET",
      headers: token ? { authorization: `Bearer ${token}` } : {},
    });

  it("returns replied true only when payload carries a Gmail message id", async () => {
    const db = new FakeDb();
    seedProject(db);
    seedSubmission(db, {
      id: "with-reply", name: "Replied",
      payload: { reply: { gmailMessageId: "gmail-msg-1", repliedAt: "2026-11-28T11:00:00.000Z" } },
      created_at: "2026-11-28T11:00:00.000Z",
    });
    seedSubmission(db, {
      id: "without-reply", name: "Not replied", payload: { source: "web" },
      created_at: "2026-11-28T10:00:00.000Z",
    });
    seedSubmission(db, {
      id: "no-payload", name: "No payload", payload: null,
      created_at: "2026-11-28T09:00:00.000Z",
    });
    const handle = createInboxHandler({ db, authenticate });
    const res = await handle(getReq(`http://x/api/site/inbox?projectId=${PROJECT}`, "token-owner"));
    expect(res.status).toBe(200);
    const { submissions } = await res.json();
    expect(submissions.map((s: { id: string; replied: boolean }) => [s.id, s.replied])).toEqual([
      ["with-reply", true],
      ["without-reply", false],
      ["no-payload", false],
    ]);
  });
});

// Tests for the app-action seam (docs/APP_ACTION_CONTRACT.md): the
// POST /api/apps/actions handler with a fake dispatcher and a fake
// database, the real dispatchConnectorAction with a stubbed
// myConnectionFetch, and the APP_ACTIONS registry. Never a real
// provider call.
import { describe, expect, it, vi } from "vitest";
import {
  adaptDispatchResult,
  APP_ACTIONS,
  buildAppEmailRaw,
  createAppActionsHandler,
  dispatchConnectorAction,
  getAppAction,
  NotConnectedError,
  ProviderError,
  RateLimitedError,
  toConnectorAction,
  type AppActionsDb,
  type AppActionQueryBuilder,
  type AppActionTable,
  type DispatchAnswer,
} from "../lib/connectors/app-actions";

// ── Fake database (same shape as the inbox tests' fake, cut down to
// what this handler uses: select + eq + maybeSingle, upsert, delete) ──

type Row = Record<string, unknown>;

class FakeQuery implements AppActionQueryBuilder {
  private filters: Array<{ col: string; value: unknown }> = [];
  private onConflict: string | null = null;

  constructor(
    private db: FakeDb,
    private table: string,
    private kind: "select" | "insert" | "update" | "upsert" | "delete",
    private values: Row | Row[] | null = null,
    onConflict: string | null = null,
  ) {
    this.onConflict = onConflict;
  }

  eq(column: string, value: unknown): AppActionQueryBuilder {
    this.filters.push({ col: column, value });
    return this;
  }
  select(): AppActionQueryBuilder {
    return this;
  }
  private rows(): Row[] {
    return this.db.tables[this.table] ?? (this.db.tables[this.table] = []);
  }
  private filtered(): Row[] {
    return this.rows().filter((r) => this.filters.every((f) => r[f.col] === f.value));
  }
  private exec(): { data: unknown; error: { message: string } | null } {
    if (this.kind === "insert") {
      const rows = (Array.isArray(this.values) ? this.values : [this.values as Row]).map((v) => {
        const row: Row = { ...v };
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
      const keys = this.onConflict ? this.onConflict.split(",").map((k) => k.trim()) : [];
      const out = (Array.isArray(this.values) ? this.values : [this.values as Row]).map((v) => {
        const existing = keys.length
          ? target.find((r) => keys.every((k) => r[k] === v[k]))
          : undefined;
        if (existing) {
          Object.assign(existing, v);
          return existing;
        }
        const row: Row = { ...v };
        target.push(row);
        return row;
      });
      return { data: out, error: null };
    }
    if (this.kind === "delete") {
      const matched = this.filtered();
      this.db.tables[this.table] = this.rows().filter((r) => !matched.includes(r));
      return { data: matched, error: null };
    }
    return { data: this.filtered(), error: null };
  }
  async maybeSingle(): Promise<{ data: unknown; error: { message: string } | null }> {
    const r = this.exec();
    return { data: (r.data as Row[] | null)?.[0] ?? null, error: null };
  }
  async single(): Promise<{ data: unknown; error: { message: string } | null }> {
    const r = this.exec();
    const first = (r.data as Row[] | null)?.[0] ?? null;
    return first ? { data: first, error: null } : { data: null, error: { message: "No rows found" } };
  }
  then<TResult1 = { data: unknown; error: { message: string } | null }, TResult2 = never>(
    onfulfilled?: ((value: { data: unknown; error: { message: string } | null }) => TResult1 | PromiseLike<TResult1>) | null,
    onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null,
  ): PromiseLike<TResult1 | TResult2> {
    return Promise.resolve(this.exec()).then(onfulfilled, onrejected);
  }
}

class FakeTable implements AppActionTable {
  constructor(private db: FakeDb, private table: string) {}
  select(): AppActionQueryBuilder {
    return new FakeQuery(this.db, this.table, "select");
  }
  upsert(values: Row | Row[], options?: { onConflict?: string }): AppActionQueryBuilder {
    return new FakeQuery(this.db, this.table, "upsert", values, options?.onConflict ?? null);
  }
  delete(): AppActionQueryBuilder {
    return new FakeQuery(this.db, this.table, "delete");
  }
}

class FakeDb implements AppActionsDb {
  tables: Record<string, Row[]> = {};
  from(table: string): AppActionTable {
    return new FakeTable(this, table);
  }
}

const OWNER = "owner-1";
const PROJECT = "proj-1";
const authenticate = async (token: string) =>
  token === "token-owner" ? OWNER : token === "token-other" ? "other-1" : null;

function seedProject(db: FakeDb, id = PROJECT, userId = OWNER) {
  (db.tables.forge_projects ??= []).push({ id, user_id: userId });
}

const postReq = (url: string, token?: string, body?: unknown) =>
  new Request(url, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });

const okAnswer = (body: unknown): DispatchAnswer => ({
  ok: true, status: 200,
  json: async () => body, text: async () => JSON.stringify(body),
});

const emailInput = { to: "ana@example.com", subject: "Confirmed", text: "See you Thursday." };
const calendarInput = { summary: "Visit", start: "2026-12-10T14:00:00.000Z", end: "2026-12-10T15:00:00.000Z" };

// ── Registry ────────────────────────────────────────────────────────────

describe("APP_ACTIONS registry", () => {
  it("offers exactly the three actions a connector can really perform", () => {
    expect(APP_ACTIONS.map((a) => a.id)).toEqual(["send-email", "book-visit", "post-slack"]);
    expect(APP_ACTIONS.map((a) => a.needs)).toEqual(["gmail", "google_calendar", "slack"]);
    for (const action of APP_ACTIONS) {
      expect(action.label.length).toBeGreaterThan(0);
      expect(action.fields.length).toBeGreaterThan(0);
      expect(action.fields.filter((f) => f.required).length).toBeGreaterThan(0);
    }
  });

  it("looks an action up by id and returns null for anything else", () => {
    expect(getAppAction("send-email")?.needs).toBe("gmail");
    expect(getAppAction("book-visit")?.needs).toBe("google_calendar");
    expect(getAppAction("post-slack")?.needs).toBe("slack");
    expect(getAppAction("delete-everything")).toBeNull();
    expect(getAppAction("")).toBeNull();
  });
});

describe("buildAppEmailRaw", () => {
  it("decodes to the right To, Subject and plain-text body", () => {
    const raw = buildAppEmailRaw({ to: "ana@example.com", subject: "Confirmed", text: "See you Thursday." });
    const decoded = Buffer.from(raw, "base64url").toString("utf-8");
    expect(decoded).toContain("To: ana@example.com");
    expect(decoded).toContain("Subject: Confirmed");
    expect(decoded).toContain("Content-Type: text/plain");
    expect(decoded).toContain("See you Thursday.");
    expect(raw).not.toMatch(/[+/=]/);
  });
});

// ── Adapter to the canonical dispatcher ─────────────────────────────
// The route translates this seam's vocabulary to the connectors
// layer's dispatcher (dispatch.ts): create_calendar_event →
// create_event, post_slack → post_message, start/end → startIso/
// endIso, and its { ok } result back to delivered / 409 / 502.

describe("canonical dispatcher adapter", () => {
  it("maps send-email straight across", () => {
    expect(
      toConnectorAction({ connector: "gmail", action: "send_email", input: emailInput }),
    ).toEqual({ connector: "gmail", action: "send_email", input: emailInput });
  });

  it("maps book-visit to create_event with startIso/endIso", () => {
    expect(
      toConnectorAction({ connector: "google_calendar", action: "create_calendar_event", input: calendarInput }),
    ).toEqual({
      connector: "google_calendar",
      action: "create_event",
      input: { summary: "Visit", startIso: "2026-12-10T14:00:00.000Z", endIso: "2026-12-10T15:00:00.000Z" },
    });
  });

  it("maps post-slack to post_message, keeping the channel", () => {
    expect(
      toConnectorAction({ connector: "slack", action: "post_slack", input: { text: "Hi", channel: "#general" } }),
    ).toEqual({ connector: "slack", action: "post_message", input: { text: "Hi", channel: "#general" } });
  });

  it("turns an ok result into delivered, with a null provider id when the dispatcher gives none", () => {
    expect(adaptDispatchResult({ ok: true, providerId: "gmail-1" }, "gmail")).toEqual({
      delivered: true,
      providerId: "gmail-1",
    });
    expect(adaptDispatchResult({ ok: true }, "slack")).toEqual({ delivered: true, providerId: null });
  });

  it("turns a not-connected result into the plain connect-first error", () => {
    expect(() => adaptDispatchResult({ ok: false, error: "Connect Gmail in Studio first.", notConnected: true }, "gmail")).toThrow(
      "Connect Gmail in Studio first.",
    );
    try {
      adaptDispatchResult({ ok: false, error: "Connect Slack in Studio first.", notConnected: true }, "slack");
      expect.unreachable();
    } catch (error) {
      expect(error).toBeInstanceOf(NotConnectedError);
    }
  });

  it("turns any other failure into a provider error carrying the dispatcher's message", () => {
    expect(() =>
      adaptDispatchResult({ ok: false, error: "Gmail could not send that email right now. Try again shortly." }, "gmail"),
    ).toThrow("Gmail could not send that email right now. Try again shortly.");
    try {
      adaptDispatchResult({ ok: false, error: "boom" }, "gmail");
      expect.unreachable();
    } catch (error) {
      expect(error).toBeInstanceOf(ProviderError);
    }
  });

  it("turns a rate-limited result into RateLimitedError, never a provider error (R42)", () => {
    try {
      adaptDispatchResult({ ok: false, error: "Too many sends — the connector rate limit was reached.", rateLimited: true }, "gmail");
      expect.unreachable();
    } catch (error) {
      expect(error).toBeInstanceOf(RateLimitedError);
      expect(error).not.toBeInstanceOf(ProviderError);
    }
  });
});

// ── Handler: auth + ownership + validation ──────────────────────────────

describe("app-actions handler", () => {
  const url = "http://x/api/apps/actions";

  function handle(
    db = new FakeDb(),
    dispatch: (call: import("../lib/connectors/app-actions").ConnectorActionCall, ctx: import("../lib/connectors/app-actions").DispatchContext) => Promise<{ delivered: true; providerId: string | null }> = async () => ({ delivered: true as const, providerId: "prov-1" }),
  ) {
    seedProject(db);
    return createAppActionsHandler({
      db,
      authenticate,
      dispatch,
    });
  }

  it("answers 401 with no token or an unknown token, and 503 when auth throws", async () => {
    const h = handle();
    expect((await h(postReq(url, undefined, { projectId: PROJECT, action: "send-email", input: emailInput })))).toHaveProperty("status", 401);
    expect((await h(postReq(url, "token-nobody", { projectId: PROJECT, action: "send-email", input: emailInput })))).toHaveProperty("status", 401);
    const throwing = createAppActionsHandler({
      db: new FakeDb(),
      authenticate: async () => {
        throw new Error("auth down");
      },
      dispatch: async () => ({ delivered: true as const, providerId: null }),
    });
    expect((await throwing(postReq(url, "token-owner", { projectId: PROJECT, action: "send-email", input: emailInput })))).toHaveProperty("status", 503);
  });

  it("answers 404 for an unknown project and for a project that is not the caller's", async () => {
    const h = handle();
    expect((await h(postReq(url, "token-owner", { projectId: "no-such", action: "send-email", input: emailInput })))).toHaveProperty("status", 404);
    expect((await h(postReq(url, "token-other", { projectId: PROJECT, action: "send-email", input: emailInput })))).toHaveProperty("status", 404);
  });

  it("answers 400 for a missing projectId, an unknown action, and invalid input", async () => {
    const h = handle();
    const noProject = await h(postReq(url, "token-owner", { action: "send-email", input: emailInput }));
    expect(noProject.status).toBe(400);
    expect(await noProject.json()).toEqual({ error: "Add the project to act for.", field: "projectId" });
    const badAction = await h(postReq(url, "token-owner", { projectId: PROJECT, action: "delete-everything", input: {} }));
    expect(badAction.status).toBe(400);
    expect(await badAction.json()).toEqual({ error: "That action is not one a connector can perform.", field: "action" });
    const badEmail = await h(postReq(url, "token-owner", { projectId: PROJECT, action: "send-email", input: { ...emailInput, to: "not-an-email" } }));
    expect(badEmail.status).toBe(400);
    expect(await badEmail.json()).toEqual({ error: "Add a valid email address to send to.", field: "to" });
    const badTimes = await h(postReq(url, "token-owner", { projectId: PROJECT, action: "book-visit", input: { ...calendarInput, end: "2026-12-10T13:00:00.000Z" } }));
    expect(badTimes.status).toBe(400);
    expect(await badTimes.json()).toEqual({ error: "The end time must be after the start time.", field: "end" });
    const emptySlack = await h(postReq(url, "token-owner", { projectId: PROJECT, action: "post-slack", input: { text: "   " } }));
    expect(emptySlack.status).toBe(400);
    expect(await emptySlack.json()).toEqual({ error: "Add a message.", field: "text" });
  });

  it("strips HTML from the email text before dispatching", async () => {
    const dispatch = vi.fn(async () => ({ delivered: true as const, providerId: "gmail-1" }));
    const h = handle(new FakeDb(), dispatch);
    const res = await h(postReq(url, "token-owner", {
      projectId: PROJECT, action: "send-email",
      input: { ...emailInput, text: "<b>Hi</b> <script>alert(1)</script>there" },
    }));
    expect(res.status).toBe(200);
    const input = (dispatch.mock.calls[0] as unknown[])[0] as { input: Record<string, unknown> };
    expect(input.input.text).toBe("Hi alert(1)there");
  });

  it("answers 200 with the provider id, and passes a stable idempotency key for identical retries", async () => {
    const dispatch = vi.fn(async () => ({ delivered: true as const, providerId: "gmail-1" }));
    const h = handle(new FakeDb(), dispatch);
    const body = { projectId: PROJECT, action: "send-email", input: emailInput };
    const first = await h(postReq(url, "token-owner", body));
    expect(first.status).toBe(200);
    expect(await first.json()).toEqual({ delivered: true, providerId: "gmail-1" });
    const second = await h(postReq(url, "token-owner", body));
    expect(second.status).toBe(200);
    expect(dispatch).toHaveBeenCalledTimes(2);
    const [call1, ctx1] = dispatch.mock.calls[0] as unknown as [{ connector: string; action: string; input: unknown }, { ownerUserId: string; sessionToken: string; idempotencyKey: string }];
    const [, ctx2] = dispatch.mock.calls[1] as unknown as [unknown, { idempotencyKey: string }];
    expect(call1).toEqual({ connector: "gmail", action: "send_email", input: emailInput });
    expect(ctx1.ownerUserId).toBe(OWNER);
    expect(ctx1.sessionToken).toBe("token-owner");
    expect(ctx1.idempotencyKey).toBe(ctx2.idempotencyKey);
    expect(ctx1.idempotencyKey).toMatch(/^app-action:proj-1:send-email:/);
  });

  it("honours a caller-supplied idempotency key", async () => {
    const dispatch = vi.fn(async () => ({ delivered: true as const, providerId: null }));
    const h = handle(new FakeDb(), dispatch);
    const res = await h(postReq(url, "token-owner", {
      projectId: PROJECT, action: "post-slack", input: { text: "Hello" }, idempotencyKey: "caller-key-1",
    }));
    expect(res.status).toBe(200);
    const [, ctx] = dispatch.mock.calls[0] as unknown as [unknown, { idempotencyKey: string }];
    expect(ctx.idempotencyKey).toBe("caller-key-1");
  });

  it("answers 409 with the plain connect-first message when the dispatcher says not connected", async () => {
    const dispatch = vi.fn(async () => {
      throw new NotConnectedError("gmail");
    });
    const h = handle(new FakeDb(), dispatch);
    const res = await h(postReq(url, "token-owner", { projectId: PROJECT, action: "send-email", input: emailInput }));
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: "Connect Gmail in Studio first." });
  });

  it("answers 502 when the dispatcher reports a provider failure, or throws unexpectedly", async () => {
    const failing = vi.fn(async () => {
      throw new ProviderError("Gmail could not send that email right now. Try again shortly.");
    });
    const h = handle(new FakeDb(), failing);
    const res = await h(postReq(url, "token-owner", { projectId: PROJECT, action: "send-email", input: emailInput }));
    expect(res.status).toBe(502);
    expect(await res.json()).toEqual({ error: "Gmail could not send that email right now. Try again shortly." });
    const throwing = vi.fn(async () => {
      throw new Error("boom");
    });
    const h2 = handle(new FakeDb(), throwing);
    const res2 = await h2(postReq(url, "token-owner", { projectId: PROJECT, action: "send-email", input: emailInput }));
    expect(res2.status).toBe(502);
  });
});

// ── Real dispatcher with a stubbed myConnectionFetch ────────────────────

describe("dispatchConnectorAction", () => {
  const ctx = { ownerUserId: OWNER, sessionToken: "token-owner", idempotencyKey: "key-1" };

  it("sends email through Gmail and returns the provider id", async () => {
    const calls: unknown[] = [];
    const fetchFn = vi.fn(async (...args: unknown[]) => {
      calls.push(args);
      return okAnswer({ id: "gmail-1" });
    });
    const result = await dispatchConnectorAction(
      { connector: "gmail", action: "send_email", input: emailInput },
      ctx,
      { myConnectionFetch: fetchFn as never },
    );
    expect(result).toEqual({ delivered: true, providerId: "gmail-1" });
    const [person, app, address, init] = calls[0] as [unknown, string, string, Record<string, unknown>];
    expect(person).toBe("token-owner");
    expect(app).toBe("gmail");
    expect(address).toBe("https://gmail.googleapis.com/gmail/v1/users/me/messages/send");
    expect(init).toMatchObject({ method: "POST", actionKey: "key-1" });
    const decoded = Buffer.from((init.body as { raw: string }).raw, "base64url").toString("utf-8");
    expect(decoded).toContain("To: ana@example.com");
    expect(decoded).toContain("Subject: Confirmed");
  });

  it("throws NotConnectedError when Gmail is not connected, ProviderError on a Gmail failure", async () => {
    await expect(
      dispatchConnectorAction({ connector: "gmail", action: "send_email", input: emailInput }, ctx, {
        myConnectionFetch: async () => null,
      }),
    ).rejects.toBeInstanceOf(NotConnectedError);
    await expect(
      dispatchConnectorAction({ connector: "gmail", action: "send_email", input: emailInput }, ctx, {
        myConnectionFetch: async () => ({ ...okAnswer({}), ok: false, status: 500 }),
      }),
    ).rejects.toBeInstanceOf(ProviderError);
  });

  it("treats a repeated-done Gmail answer as delivered with no provider id", async () => {
    const repeatedDone: DispatchAnswer = {
      ok: true, status: 200, repeated: "done",
      json: async () => null, text: async () => "",
    };
    const result = await dispatchConnectorAction(
      { connector: "gmail", action: "send_email", input: emailInput },
      ctx,
      { myConnectionFetch: async () => repeatedDone },
    );
    expect(result).toEqual({ delivered: true, providerId: null });
  });

  it("books a visit through Google Calendar and returns the event id", async () => {
    const calls: unknown[] = [];
    const fetchFn = vi.fn(async (...args: unknown[]) => {
      calls.push(args);
      return okAnswer({ id: "event-1" });
    });
    const result = await dispatchConnectorAction(
      { connector: "google_calendar", action: "create_calendar_event", input: calendarInput },
      ctx,
      { myConnectionFetch: fetchFn as never },
    );
    expect(result).toEqual({ delivered: true, providerId: "event-1" });
    const [, app, address, init] = calls[0] as [unknown, string, string, Record<string, unknown>];
    expect(app).toBe("google_calendar");
    expect(address).toBe("https://www.googleapis.com/calendar/v3/calendars/primary/events");
    expect((init.body as { summary: string }).summary).toBe("Visit");
  });

  it("throws NotConnectedError when Calendar is not connected", async () => {
    await expect(
      dispatchConnectorAction(
        { connector: "google_calendar", action: "create_calendar_event", input: calendarInput },
        ctx,
        { myConnectionFetch: async () => null },
      ),
    ).rejects.toMatchObject({ name: "NotConnectedError", message: "Connect Google Calendar in Studio first." });
  });

  it("posts to Slack through the saved webhook, never without one", async () => {
    const posts: Array<{ url: string; body: Record<string, unknown> }> = [];
    const postJson = async (url: string, body: Record<string, unknown>) => {
      posts.push({ url, body });
      return { ok: true, status: 200 };
    };
    const result = await dispatchConnectorAction(
      { connector: "slack", action: "post_slack", input: { text: "Hello team" } },
      ctx,
      { loadSlackWebhook: async () => "https://hooks.slack.com/services/T/1/abc", postJson },
    );
    expect(result).toEqual({ delivered: true, providerId: null });
    expect(posts).toEqual([{ url: "https://hooks.slack.com/services/T/1/abc", body: { text: "Hello team" } }]);

    await expect(
      dispatchConnectorAction(
        { connector: "slack", action: "post_slack", input: { text: "Hello team" } },
        ctx,
        { loadSlackWebhook: async () => null, postJson },
      ),
    ).rejects.toMatchObject({ name: "NotConnectedError", message: "Connect Slack in Studio first." });
    expect(posts).toHaveLength(1);

    await expect(
      dispatchConnectorAction(
        { connector: "slack", action: "post_slack", input: { text: "Hello team" } },
        ctx,
        { loadSlackWebhook: async () => "https://hooks.slack.com/services/T/1/abc", postJson: async () => ({ ok: false, status: 500 }) },
      ),
    ).rejects.toBeInstanceOf(ProviderError);
  });

  it("refuses an action no connector can perform", async () => {
    await expect(
      dispatchConnectorAction(
        { connector: "gmail", action: "create_calendar_event", input: {} },
        ctx,
        { myConnectionFetch: async () => okAnswer({}) },
      ),
    ).rejects.toBeInstanceOf(ProviderError);
  });
});

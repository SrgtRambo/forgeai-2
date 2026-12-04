// Dispatcher tests (connectors layer): success, not-connected,
// provider failure, validation, and idempotency — all against fakes,
// never a real provider call.
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ConnectionAnswer } from "../lib/connections.server";
import type { ConnectorQueryBuilder, ConnectorTable, ConnectorsDb } from "../lib/connectors/db";
import { DISPATCH_RATE_LIMIT, dispatchConnectorAction, resetDispatchRateLimits } from "../lib/connectors/dispatch";
import type { OwnerConnectionFetch, PersonConnectionFetch } from "../lib/connectors/gmail";

// The rate limiter is module-level (R42): reset it between tests so
// each test starts with a full budget, whatever earlier tests sent.
beforeEach(() => resetDispatchRateLimits());

// ── Fake Supabase client ────────────────────────────────────────────────
// In-memory rows per table; supports the query shapes the dispatcher
// and Slack helpers use (select/insert/update/upsert/delete + eq +
// maybeSingle/single + bare await).

type Row = Record<string, unknown>;

class FakeQuery implements ConnectorQueryBuilder {
  private filters: Array<{ col: string; value: unknown }> = [];
  private onConflict: string | null = null;

  constructor(
    private db: FakeDb,
    private table: string,
    private kind: "select" | "insert" | "update" | "upsert" | "delete",
    private values: Row | Row[] | null = null,
  ) {}

  eq(column: string, value: unknown): ConnectorQueryBuilder {
    this.filters.push({ col: column, value });
    return this;
  }
  select(_columns?: string): ConnectorQueryBuilder {
    return this;
  }
  insert(values: Row | Row[]): ConnectorQueryBuilder {
    this.kind = "insert";
    this.values = values;
    return this;
  }
  update(values: Row): ConnectorQueryBuilder {
    this.kind = "update";
    this.values = values;
    return this;
  }
  upsert(values: Row | Row[], options?: { onConflict?: string }): ConnectorQueryBuilder {
    this.kind = "upsert";
    this.values = values;
    this.onConflict = options?.onConflict ?? null;
    return this;
  }
  delete(): ConnectorQueryBuilder {
    this.kind = "delete";
    return this;
  }

  private rows(): Row[] {
    return (this.db.tables[this.table] ??= []);
  }
  private filtered(): Row[] {
    return this.rows().filter((r) => this.filters.every((f) => r[f.col] === f.value));
  }

  private exec(): { data: unknown; error: { message: string } | null } {
    if (this.kind === "insert") {
      const rows = (Array.isArray(this.values) ? this.values : [this.values as Row]).map((v) => ({ ...v }));
      this.rows().push(...rows);
      return { data: rows, error: null };
    }
    if (this.kind === "update") {
      const matched = this.filtered();
      for (const r of matched) Object.assign(r, this.values);
      return { data: matched, error: null };
    }
    if (this.kind === "upsert") {
      const target = this.rows();
      const conflictCols = this.onConflict ? this.onConflict.split(",").map((c) => c.trim()) : [];
      const out = (Array.isArray(this.values) ? this.values : [this.values as Row]).map((v) => {
        const existing = conflictCols.length
          ? target.find((r) => conflictCols.every((c) => r[c] === v[c]))
          : undefined;
        if (existing) {
          Object.assign(existing, v);
          return existing;
        }
        const row = { ...v };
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

  maybeSingle(): PromiseLike<{ data: unknown; error: { message: string } | null }> {
    const found = this.filtered()[0] ?? null;
    return Promise.resolve({ data: found, error: null });
  }
  single(): PromiseLike<{ data: unknown; error: { message: string } | null }> {
    return this.maybeSingle();
  }
  then<TResult1 = { data: unknown; error: { message: string } | null }, TResult2 = never>(
    onfulfilled?: ((value: { data: unknown; error: { message: string } | null }) => TResult1 | PromiseLike<TResult1>) | null,
    onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null,
  ): PromiseLike<TResult1 | TResult2> {
    return Promise.resolve(this.exec()).then(onfulfilled, onrejected);
  }
}

class FakeDb implements ConnectorsDb {
  tables: Record<string, Row[]> = {};
  from(table: string): ConnectorTable {
    const q = (kind: "select" | "insert" | "update" | "upsert" | "delete", values?: Row | Row[]) =>
      new FakeQuery(this, table, kind, values ?? null);
    return {
      select: () => q("select"),
      insert: (values) => q("insert", values),
      update: (values) => q("update", values as Row),
      upsert: (values, options) => {
        const query = q("upsert", values);
        return query.upsert(values, options);
      },
      delete: () => q("delete"),
    };
  }
}

// ── Fake provider answers ───────────────────────────────────────────────

function answer(body: unknown, opts: { ok?: boolean; status?: number; repeated?: "done" | "unknown" } = {}): ConnectionAnswer {
  return {
    ok: opts.ok ?? true,
    status: opts.status ?? 200,
    headers: { "content-type": "application/json" },
    ...(opts.repeated ? { repeated: opts.repeated } : {}),
    json: async () => body,
    text: async () => JSON.stringify(body),
  };
}

const ctx = { ownerUserId: "owner-1", idempotencyKey: "key-1" };

describe("dispatchConnectorAction — gmail", () => {
  it("sends via the owner connection and returns the Gmail message id", async () => {
    const calls: Array<{ provider: string; address: string }> = [];
    const connectionFetch: OwnerConnectionFetch = async (provider, address, init) => {
      calls.push({ provider, address });
      const body = init?.body as { raw?: string } | undefined;
      expect(typeof body?.raw).toBe("string");
      // The raw message decodes to the exact mail.
      const decoded = Buffer.from(body!.raw!, "base64url").toString("utf-8");
      expect(decoded).toContain("To: visitor@example.com");
      expect(decoded).toContain("Subject: Hello");
      expect(decoded).toContain("Thanks for writing.");
      return answer({ id: "msg-123" });
    };
    const result = await dispatchConnectorAction(
      { connector: "gmail", action: "send_email", input: { to: "visitor@example.com", subject: "Hello", text: "Thanks for writing." } },
      ctx,
      { connectionFetch, db: new FakeDb() },
    );
    expect(result).toEqual({ ok: true, providerId: "msg-123" });
    expect(calls).toHaveLength(1);
    expect(calls[0]).toEqual({ provider: "gmail", address: "https://gmail.googleapis.com/gmail/v1/users/me/messages/send" });
  });

  it("returns notConnected when neither connection exists", async () => {
    const result = await dispatchConnectorAction(
      { connector: "gmail", action: "send_email", input: { to: "a@b.co", subject: "Hi", text: "Hi" } },
      ctx,
      { connectionFetch: async () => null, db: new FakeDb() },
    );
    expect(result).toEqual({ ok: false, error: "Connect Gmail in Studio first.", notConnected: true });
  });

  it("falls back to the signed-in owner's connection with an actionKey", async () => {
    let seenKey: string | undefined;
    const myConnectionFetch: PersonConnectionFetch = async (_person, app, _address, init) => {
      seenKey = init?.actionKey;
      expect(app).toBe("gmail");
      return answer({ id: "msg-9" });
    };
    const result = await dispatchConnectorAction(
      { connector: "gmail", action: "send_email", input: { to: "a@b.co", subject: "Hi", text: "Hi" } },
      { ...ctx, sessionToken: "sess-1" },
      { connectionFetch: async () => null, myConnectionFetch, db: new FakeDb() },
    );
    expect(result).toEqual({ ok: true, providerId: "msg-9" });
    expect(seenKey).toBe("gmail-send:key-1");
  });

  it("treats a repeated interactive send as success, not not-connected", async () => {
    const myConnectionFetch: PersonConnectionFetch = async () => answer(null, { repeated: "done" });
    const result = await dispatchConnectorAction(
      { connector: "gmail", action: "send_email", input: { to: "a@b.co", subject: "Hi", text: "Hi" } },
      { ...ctx, sessionToken: "sess-1" },
      { connectionFetch: async () => null, myConnectionFetch },
    );
    expect(result).toEqual({ ok: true });
  });

  it("returns a provider failure as an error, not not-connected", async () => {
    const result = await dispatchConnectorAction(
      { connector: "gmail", action: "send_email", input: { to: "a@b.co", subject: "Hi", text: "Hi" } },
      ctx,
      { connectionFetch: async () => answer({ error: "boom" }, { ok: false, status: 500 }), db: new FakeDb() },
    );
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.notConnected).toBeUndefined();
  });

  it("rejects invalid input without calling the provider", async () => {
    const connectionFetch = vi.fn(async () => answer({ id: "x" }));
    const result = await dispatchConnectorAction(
      { connector: "gmail", action: "send_email", input: { to: "not-an-email", subject: "Hi", text: "Hi" } },
      ctx,
      { connectionFetch },
    );
    expect(result.ok).toBe(false);
    expect(connectionFetch).not.toHaveBeenCalled();
  });

  it("rejects a mismatched connector/action pair", async () => {
    const result = await dispatchConnectorAction(
      { connector: "gmail", action: "create_event", input: {} },
      ctx,
      {},
    );
    expect(result).toEqual({ ok: false, error: "Invalid action for gmail: expected send_email." });
  });
});

describe("dispatchConnectorAction — google_calendar", () => {
  const eventInput = {
    summary: "Booking: Ana",
    startIso: "2026-12-10T15:00:00.000Z",
    endIso: "2026-12-10T16:00:00.000Z",
  };

  it("creates the event via the owner connection", async () => {
    const connectionFetch: OwnerConnectionFetch = async (_provider, address, init) => {
      expect(address).toBe("https://www.googleapis.com/calendar/v3/calendars/primary/events");
      const body = init?.body as Record<string, unknown>;
      expect(body.summary).toBe("Booking: Ana");
      expect(body.start).toEqual({ dateTime: "2026-12-10T15:00:00.000Z", timeZone: "UTC" });
      return answer({ id: "evt-1" });
    };
    const result = await dispatchConnectorAction(
      { connector: "google_calendar", action: "create_event", input: eventInput },
      ctx,
      { connectionFetch, db: new FakeDb() },
    );
    expect(result).toEqual({ ok: true, providerId: "evt-1" });
  });

  it("returns notConnected when no calendar connection exists", async () => {
    const result = await dispatchConnectorAction(
      { connector: "google_calendar", action: "create_event", input: eventInput },
      ctx,
      { connectionFetch: async () => null, db: new FakeDb() },
    );
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.notConnected).toBe(true);
  });

  it("rejects an event whose end is before its start", async () => {
    const connectionFetch = vi.fn(async () => answer({ id: "x" }));
    const result = await dispatchConnectorAction(
      { connector: "google_calendar", action: "create_event", input: { ...eventInput, endIso: "2026-12-10T14:00:00.000Z" } },
      ctx,
      { connectionFetch },
    );
    expect(result.ok).toBe(false);
    expect(connectionFetch).not.toHaveBeenCalled();
  });
});

describe("dispatchConnectorAction — slack", () => {
  const webhook = "https://hooks.slack.com/services/T000/B000/secret";

  function dbWithWebhook(verifiedAt: string | null = null): FakeDb {
    const db = new FakeDb();
    db.tables.forge_connection_secrets = [
      { owner_id: "owner-1", connector: "slack", secret_name: "webhook_url", secret_value: webhook, verified_at: verifiedAt },
    ];
    return db;
  }

  it("posts via the stored webhook and marks it verified", async () => {
    const db = dbWithWebhook(null);
    const posted: Array<{ url: string; body: unknown }> = [];
    const fetchFn = async (url: string, init: { method: string; body?: string }) => {
      posted.push({ url, body: JSON.parse(init.body ?? "{}") });
      return { ok: true, status: 200, json: async () => ({ ok: true, ts: "123.456" }), text: async () => "" };
    };
    const result = await dispatchConnectorAction(
      { connector: "slack", action: "post_message", input: { text: "New booking!" } },
      ctx,
      { connectionFetch: async () => null, fetchFn, db },
    );
    expect(result).toEqual({ ok: true, providerId: "123.456", via: "webhook" });
    expect(posted).toHaveLength(1);
    expect(posted[0]!.url).toBe(webhook);
    expect(posted[0]!.body).toEqual({ text: "New booking!" });
    expect(db.tables.forge_connection_secrets![0]!.verified_at).toBeTruthy();
  });

  it("prefers a Foundable Slack connection over the webhook", async () => {
    const db = dbWithWebhook(null);
    const fetchFn = vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ ok: true, ts: "w" }), text: async () => "" }));
    const connectionFetch: OwnerConnectionFetch = async (provider, address) => {
      expect(provider).toBe("slack");
      expect(address).toBe("https://slack.com/api/chat.postMessage");
      return answer({ ok: true, ts: "999.001" });
    };
    const result = await dispatchConnectorAction(
      { connector: "slack", action: "post_message", input: { text: "Hi" } },
      ctx,
      { connectionFetch, fetchFn, db },
    );
    expect(result).toEqual({ ok: true, providerId: "999.001", via: "connection" });
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it("falls back to the webhook when the Foundable connection refuses", async () => {
    const db = dbWithWebhook(null);
    const fetchFn = async () => ({ ok: true, status: 200, json: async () => ({ ok: true, ts: "1.2" }), text: async () => "" });
    // HTTP 200 but Slack says ok: false — a refusal (missing scope),
    // so the connection path throws with the Slack error code.
    const connectionFetch: OwnerConnectionFetch = async () => answer({ ok: false, error: "missing_scope" });
    const logged: string[] = [];
    const log = vi.spyOn(console, "log").mockImplementation((...args: unknown[]) => {
      logged.push(args.map(String).join(" "));
    });
    try {
      const result = await dispatchConnectorAction(
        { connector: "slack", action: "post_message", input: { text: "Hi" } },
        ctx,
        { connectionFetch, fetchFn, db },
      );
      // The result names the path that delivered it (R40): the webhook
      // is pinned to its own channel, which may not be the one asked
      // for — the caller must be able to tell.
      expect(result).toEqual({ ok: true, providerId: "1.2", via: "webhook" });
      expect(logged.some((line) => line.includes("forge-slack-fallback-to-webhook"))).toBe(true);
      expect(logged.some((line) => line.includes("missing_scope"))).toBe(true);
    } finally {
      log.mockRestore();
    }
  });

  it("returns notConnected when Slack has neither a connection nor a webhook", async () => {
    const result = await dispatchConnectorAction(
      { connector: "slack", action: "post_message", input: { text: "Hi" } },
      ctx,
      { connectionFetch: async () => null, db: new FakeDb() },
    );
    expect(result).toEqual({ ok: false, error: "Connect Slack in Studio first.", notConnected: true });
  });

  it("returns a webhook failure as an error", async () => {
    const fetchFn = async () => ({ ok: true, status: 200, json: async () => ({ ok: false, error: "invalid_payload" }), text: async () => "" });
    const result = await dispatchConnectorAction(
      { connector: "slack", action: "post_message", input: { text: "Hi" } },
      ctx,
      { connectionFetch: async () => null, fetchFn, db: dbWithWebhook(null) },
    );
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toContain("invalid_payload");
  });
});

describe("dispatchConnectorAction — a failed send is never recorded as sent (R1)", () => {
  const emailAction = {
    connector: "gmail" as const,
    action: "send_email" as const,
    input: { to: "a@b.co", subject: "Hi", text: "Hi" },
  };
  const eventAction = {
    connector: "google_calendar" as const,
    action: "create_event" as const,
    input: {
      summary: "Booking: Ana",
      startIso: "2026-12-10T15:00:00.000Z",
      endIso: "2026-12-10T16:00:00.000Z",
    },
  };

  it("gmail: a null send with a throwing probe is a failure, not a recorded success — and the retry really sends", async () => {
    const db = new FakeDb();
    // Models the old bug exactly: the send call answers null (no
    // connection) and the follow-up probe throws (a transient
    // Foundable error). The old code read the probe failure as
    // "connected", recorded the key, and the retry could never send.
    const failingFetch: OwnerConnectionFetch = async (_provider, address) => {
      if (address === "https://gmail.googleapis.com/gmail/v1/users/me/messages/send") return null;
      throw new Error("Foundable hiccup");
    };
    const first = await dispatchConnectorAction(emailAction, ctx, { connectionFetch: failingFetch, db });
    expect(first).toEqual({ ok: false, error: "Connect Gmail in Studio first.", notConnected: true });
    expect(db.tables.forge_connector_idempotency ?? []).toHaveLength(0);

    const workingFetch: OwnerConnectionFetch = async () => answer({ id: "msg-2" });
    const second = await dispatchConnectorAction(emailAction, ctx, { connectionFetch: workingFetch, db });
    expect(second).toEqual({ ok: true, providerId: "msg-2" });
    expect(db.tables.forge_connector_idempotency ?? []).toHaveLength(1);
  });

  it("google_calendar: a null create with a throwing probe is a failure, not a recorded success", async () => {
    const db = new FakeDb();
    const failingFetch: OwnerConnectionFetch = async (_provider, address) => {
      if (address === "https://www.googleapis.com/calendar/v3/calendars/primary/events") return null;
      throw new Error("Foundable hiccup");
    };
    const first = await dispatchConnectorAction(eventAction, ctx, { connectionFetch: failingFetch, db });
    expect(first).toEqual({ ok: false, error: "Connect Google Calendar in Studio first.", notConnected: true });
    expect(db.tables.forge_connector_idempotency ?? []).toHaveLength(0);

    const workingFetch: OwnerConnectionFetch = async () => answer({ id: "evt-2" });
    const second = await dispatchConnectorAction(eventAction, ctx, { connectionFetch: workingFetch, db });
    expect(second).toEqual({ ok: true, providerId: "evt-2" });
  });

  it("gmail: a send that succeeds without an id is still a success — and the retry is deduped, not re-sent", async () => {
    const db = new FakeDb();
    const connectionFetch = vi.fn(async () => answer({}));
    const first = await dispatchConnectorAction(emailAction, ctx, { connectionFetch, db });
    expect(first).toEqual({ ok: true });
    const second = await dispatchConnectorAction(emailAction, ctx, { connectionFetch, db });
    expect(second).toEqual({ ok: true });
    expect(connectionFetch).toHaveBeenCalledTimes(1);
  });

  it("google_calendar: an event created without an id is still a success — and the retry is deduped", async () => {
    const db = new FakeDb();
    const connectionFetch = vi.fn(async () => answer({}));
    const first = await dispatchConnectorAction(eventAction, ctx, { connectionFetch, db });
    expect(first).toEqual({ ok: true });
    const second = await dispatchConnectorAction(eventAction, ctx, { connectionFetch, db });
    expect(second).toEqual({ ok: true });
    expect(connectionFetch).toHaveBeenCalledTimes(1);
  });

  it("slack: a connection post that succeeds without a timestamp is sent once — no second post through the webhook", async () => {
    const db = new FakeDb();
    db.tables.forge_connection_secrets = [
      {
        owner_id: "owner-1",
        connector: "slack",
        secret_name: "webhook_url",
        secret_value: "https://hooks.slack.com/services/T000/B000/secret",
        verified_at: null,
      },
    ];
    const connectionFetch = vi.fn(async () => answer({ ok: true }));
    const fetchFn = vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({ ok: true, ts: "w" }),
      text: async () => "",
    }));
    const action = { connector: "slack" as const, action: "post_message" as const, input: { text: "Hi" } };
    const first = await dispatchConnectorAction(action, ctx, { connectionFetch, fetchFn, db });
    expect(first).toEqual({ ok: true, via: "connection" });
    const second = await dispatchConnectorAction(action, ctx, { connectionFetch, fetchFn, db });
    expect(second).toEqual({ ok: true });
    expect(connectionFetch).toHaveBeenCalledTimes(1);
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it("slack: a failed webhook post records nothing, so the retry really posts", async () => {
    const db = new FakeDb();
    db.tables.forge_connection_secrets = [
      {
        owner_id: "owner-1",
        connector: "slack",
        secret_name: "webhook_url",
        secret_value: "https://hooks.slack.com/services/T000/B000/secret",
        verified_at: null,
      },
    ];
    const fetchFn = vi
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ ok: false, error: "channel_not_found" }),
        text: async () => "",
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ ok: true, ts: "9.9" }),
        text: async () => "",
      });
    const action = { connector: "slack" as const, action: "post_message" as const, input: { text: "Hi" } };
    const first = await dispatchConnectorAction(action, ctx, { connectionFetch: async () => null, fetchFn, db });
    expect(first.ok).toBe(false);
    const second = await dispatchConnectorAction(action, ctx, { connectionFetch: async () => null, fetchFn, db });
    expect(second).toEqual({ ok: true, providerId: "9.9", via: "webhook" });
    expect(fetchFn).toHaveBeenCalledTimes(2);
  });
});

describe("dispatchConnectorAction — R3: a broken owner connection falls back to the per-user connection", () => {
  const emailAction = {
    connector: "gmail" as const,
    action: "send_email" as const,
    input: { to: "a@b.co", subject: "Hi", text: "Hi" },
  };
  const eventAction = {
    connector: "google_calendar" as const,
    action: "create_event" as const,
    input: {
      summary: "Booking: Ana",
      startIso: "2026-12-10T15:00:00.000Z",
      endIso: "2026-12-10T16:00:00.000Z",
    },
  };

  it("gmail: owner 401 (lapsed token) + working Studio connection → the mail goes out via Studio", async () => {
    const db = new FakeDb();
    const ownerCalls: string[] = [];
    const connectionFetch: OwnerConnectionFetch = async (_provider, address) => {
      ownerCalls.push(address);
      // The lapsed Foundable token: the owner call throws, as the
      // adapter does on any non-2xx.
      return answer({ error: "invalid_grant" }, { ok: false, status: 401 });
    };
    let seenKey: string | undefined;
    const myConnectionFetch: PersonConnectionFetch = async (_person, app, _address, init) => {
      seenKey = init?.actionKey;
      expect(app).toBe("gmail");
      return answer({ id: "msg-studio" });
    };
    const result = await dispatchConnectorAction(emailAction, { ...ctx, sessionToken: "sess-1" }, {
      connectionFetch,
      myConnectionFetch,
      db,
    });
    expect(result).toEqual({ ok: true, providerId: "msg-studio" });
    expect(ownerCalls).toHaveLength(1);
    expect(seenKey).toBe("gmail-send:key-1");
    // The successful Studio send is recorded (R1) — a retry of the
    // same key returns the recorded id without re-sending.
    expect(db.tables.forge_connector_idempotency ?? []).toHaveLength(1);
    const again = await dispatchConnectorAction(emailAction, { ...ctx, sessionToken: "sess-1" }, {
      connectionFetch,
      myConnectionFetch,
      db,
    });
    expect(again).toEqual({ ok: true, providerId: "msg-studio" });
    expect(ownerCalls).toHaveLength(1);
  });

  it("gmail: owner 401 + no Studio connection → an honest failure naming the lapsed token, nothing recorded", async () => {
    const db = new FakeDb();
    const connectionFetch: OwnerConnectionFetch = async () => answer({ error: "invalid_grant" }, { ok: false, status: 401 });
    const result = await dispatchConnectorAction(emailAction, ctx, { connectionFetch, db });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error).toContain("401");
      expect(result.error).toContain("expired");
      expect(result.notConnected).toBe(true);
    }
    expect(db.tables.forge_connector_idempotency ?? []).toHaveLength(0);
    // And the retry really retries once the owner token works again.
    const workingFetch: OwnerConnectionFetch = async () => answer({ id: "msg-2" });
    const second = await dispatchConnectorAction(emailAction, ctx, { connectionFetch: workingFetch, db });
    expect(second).toEqual({ ok: true, providerId: "msg-2" });
  });

  it("gmail: owner 403 + Studio connection absent → the failure names the missing scope", async () => {
    const result = await dispatchConnectorAction(
      emailAction,
      ctx,
      { connectionFetch: async () => answer({ error: "insufficient_permissions" }, { ok: false, status: 403 }), db: new FakeDb() },
    );
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error).toContain("403");
      expect(result.error).toContain("not permitted");
      expect(result.notConnected).toBe(true);
    }
  });

  it("gmail: owner 500 + no Studio connection → a plain provider failure, not not-connected", async () => {
    const result = await dispatchConnectorAction(
      emailAction,
      ctx,
      { connectionFetch: async () => answer({ error: "x" }, { ok: false, status: 500 }), db: new FakeDb() },
    );
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error).toContain("500");
      expect(result.notConnected).toBeUndefined();
    }
  });

  it("gmail: a working owner connection still takes the normal path — the Studio connection is never called", async () => {
    const myConnectionFetch = vi.fn(async () => answer({ id: "msg-studio" }));
    const connectionFetch = vi.fn(async () => answer({ id: "msg-owner" }));
    const result = await dispatchConnectorAction(
      emailAction,
      { ...ctx, sessionToken: "sess-1" },
      { connectionFetch, myConnectionFetch, db: new FakeDb() },
    );
    expect(result).toEqual({ ok: true, providerId: "msg-owner" });
    expect(connectionFetch).toHaveBeenCalledTimes(1);
    expect(myConnectionFetch).not.toHaveBeenCalled();
  });

  it("google_calendar: owner 401 + working Studio connection → the event is created via Studio", async () => {
    const connectionFetch: OwnerConnectionFetch = async () =>
      answer({ error: "invalid_grant" }, { ok: false, status: 401 });
    const myConnectionFetch: PersonConnectionFetch = async (_person, app, _address, init) => {
      expect(app).toBe("google_calendar");
      expect(init?.actionKey).toBe("calendar-event:key-1");
      return answer({ id: "evt-studio" });
    };
    const result = await dispatchConnectorAction(eventAction, { ...ctx, sessionToken: "sess-1" }, {
      connectionFetch,
      myConnectionFetch,
      db: new FakeDb(),
    });
    expect(result).toEqual({ ok: true, providerId: "evt-studio" });
  });

  it("google_calendar: owner 401 + no Studio connection → an honest failure naming the lapsed token, nothing recorded", async () => {
    const db = new FakeDb();
    const connectionFetch: OwnerConnectionFetch = async () =>
      answer({ error: "invalid_grant" }, { ok: false, status: 401 });
    const result = await dispatchConnectorAction(eventAction, ctx, { connectionFetch, db });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error).toContain("401");
      expect(result.error).toContain("expired");
      expect(result.notConnected).toBe(true);
    }
    expect(db.tables.forge_connector_idempotency ?? []).toHaveLength(0);
  });
});

describe("dispatchConnectorAction — idempotency", () => {
  it("sends once and returns the recorded id on a repeat key", async () => {
    const db = new FakeDb();
    const connectionFetch = vi.fn(async () => answer({ id: "msg-77" }));
    const action = { connector: "gmail" as const, action: "send_email" as const, input: { to: "a@b.co", subject: "Hi", text: "Hi" } };
    const first = await dispatchConnectorAction(action, ctx, { connectionFetch, db });
    expect(first).toEqual({ ok: true, providerId: "msg-77" });
    const second = await dispatchConnectorAction(action, ctx, { connectionFetch, db });
    expect(second).toEqual({ ok: true, providerId: "msg-77" });
    expect(connectionFetch).toHaveBeenCalledTimes(1);
  });

  it("does not record a failed send, so a retry can succeed", async () => {
    const db = new FakeDb();
    const connectionFetch = vi
      .fn()
      .mockResolvedValueOnce(answer({ error: "x" }, { ok: false, status: 500 }))
      .mockResolvedValueOnce(answer({ id: "msg-2" }));
    const action = { connector: "gmail" as const, action: "send_email" as const, input: { to: "a@b.co", subject: "Hi", text: "Hi" } };
    const first = await dispatchConnectorAction(action, ctx, { connectionFetch, db });
    expect(first.ok).toBe(false);
    const second = await dispatchConnectorAction(action, ctx, { connectionFetch, db });
    expect(second).toEqual({ ok: true, providerId: "msg-2" });
    expect(connectionFetch).toHaveBeenCalledTimes(2);
  });
});

describe("dispatchConnectorAction — per-owner rate limit (R42)", () => {
  const email = {
    connector: "gmail" as const,
    action: "send_email" as const,
    input: { to: "a@b.co", subject: "Hi", text: "Hi" },
  };

  it("caps one owner at 60 sends per rolling minute — the 61st is rate-limited, never sent", async () => {
    const db = new FakeDb();
    let nowMs = 1_000_000;
    const connectionFetch = vi.fn(async () => answer({ id: "m1" }));
    const deps = { connectionFetch, db, now: () => new Date(nowMs) };
    for (let i = 0; i < DISPATCH_RATE_LIMIT.maxPerOwner; i++) {
      const r = await dispatchConnectorAction(email, { ownerUserId: "owner-limit", idempotencyKey: `k-${i}` }, deps);
      expect(r.ok).toBe(true);
    }
    expect(connectionFetch).toHaveBeenCalledTimes(DISPATCH_RATE_LIMIT.maxPerOwner);
    const limited = await dispatchConnectorAction(email, { ownerUserId: "owner-limit", idempotencyKey: "k-61" }, deps);
    expect(limited.ok).toBe(false);
    if (!limited.ok) {
      expect(limited.rateLimited).toBe(true);
      expect(limited.error).toContain("rate limit");
    }
    // The limited call never reached the provider.
    expect(connectionFetch).toHaveBeenCalledTimes(DISPATCH_RATE_LIMIT.maxPerOwner);
    // The window passing resumes sending.
    nowMs += DISPATCH_RATE_LIMIT.windowMs + 1000;
    const resumed = await dispatchConnectorAction(email, { ownerUserId: "owner-limit", idempotencyKey: "k-62" }, deps);
    expect(resumed.ok).toBe(true);
    expect(connectionFetch).toHaveBeenCalledTimes(DISPATCH_RATE_LIMIT.maxPerOwner + 1);
  });

  it("a replayed idempotency key never consumes budget", async () => {
    const db = new FakeDb();
    const connectionFetch = vi.fn(async () => answer({ id: "m1" }));
    const deps = { connectionFetch, db, now: () => new Date(2_000_000) };
    const first = await dispatchConnectorAction(email, { ownerUserId: "owner-replay", idempotencyKey: "a" }, deps);
    expect(first.ok).toBe(true);
    for (let i = 0; i < 70; i++) {
      const replay = await dispatchConnectorAction(email, { ownerUserId: "owner-replay", idempotencyKey: "a" }, deps);
      expect(replay.ok).toBe(true);
    }
    expect(connectionFetch).toHaveBeenCalledTimes(1);
    // A fresh key still sends: the 70 replays used no budget.
    const fresh = await dispatchConnectorAction(email, { ownerUserId: "owner-replay", idempotencyKey: "b" }, deps);
    expect(fresh.ok).toBe(true);
    expect(connectionFetch).toHaveBeenCalledTimes(2);
  });

  it("owners are limited independently", async () => {
    const db = new FakeDb();
    const connectionFetch = vi.fn(async () => answer({ id: "m1" }));
    const deps = { connectionFetch, db, now: () => new Date(3_000_000) };
    for (let i = 0; i < DISPATCH_RATE_LIMIT.maxPerOwner; i++) {
      await dispatchConnectorAction(email, { ownerUserId: "owner-a", idempotencyKey: `a-${i}` }, deps);
    }
    const limited = await dispatchConnectorAction(email, { ownerUserId: "owner-a", idempotencyKey: "a-61" }, deps);
    expect(limited.ok).toBe(false);
    const other = await dispatchConnectorAction(email, { ownerUserId: "owner-b", idempotencyKey: "b-1" }, deps);
    expect(other.ok).toBe(true);
  });
});

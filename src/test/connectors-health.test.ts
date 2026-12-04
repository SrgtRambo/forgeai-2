// Health-check tests (connectors layer): the connector state
// machine — connect → healthy → disconnect → not-connected — with
// live provider probes, all against fakes. Nothing here ever reports
// "connected" from configuration alone.
import { describe, expect, it } from "vitest";
import type { ConnectionAnswer } from "../lib/connections.server";
import { checkCalendarHealth, checkConnectorHealth, checkGmailHealth, checkSlackHealth, type HealthFetchers } from "../lib/connectors/health";
import type { OwnerConnectionFetch, PersonConnectionFetch } from "../lib/connectors/gmail";
import type { ConnectorQueryBuilder, ConnectorTable, ConnectorsDb } from "../lib/connectors/db";

// ── Fakes ───────────────────────────────────────────────────────────────

type Row = Record<string, unknown>;

class FakeQuery implements ConnectorQueryBuilder {
  private filters: Array<{ col: string; value: unknown }> = [];
  constructor(
    private db: FakeDb,
    private table: string,
    private kind: "select" | "update" | "upsert" | "delete",
    private values: Row | Row[] | null = null,
    private onConflict: string | null = null,
  ) {}
  eq(column: string, value: unknown): ConnectorQueryBuilder {
    this.filters.push({ col: column, value });
    return this;
  }
  select(): ConnectorQueryBuilder {
    return this;
  }
  private rows(): Row[] {
    return (this.db.tables[this.table] ??= []);
  }
  private filtered(): Row[] {
    return this.rows().filter((r) => this.filters.every((f) => r[f.col] === f.value));
  }
  private exec(): { data: unknown; error: { message: string } | null } {
    if (this.kind === "update") {
      const matched = this.filtered();
      for (const r of matched) Object.assign(r, this.values);
      return { data: matched, error: null };
    }
    if (this.kind === "upsert") {
      const target = this.rows();
      const cols = this.onConflict ? this.onConflict.split(",").map((c) => c.trim()) : [];
      const out = (Array.isArray(this.values) ? this.values : [this.values as Row]).map((v) => {
        const existing = cols.length ? target.find((r) => cols.every((c) => r[c] === v[c])) : undefined;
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
    return Promise.resolve({ data: this.filtered()[0] ?? null, error: null });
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
    return {
      select: () => new FakeQuery(this, table, "select"),
      insert: (values) => new FakeQuery(this, table, "upsert", values as Row | Row[]),
      update: (values) => new FakeQuery(this, table, "update", values as Row),
      upsert: (values, options) => new FakeQuery(this, table, "upsert", values as Row | Row[], options?.onConflict ?? null),
      delete: () => new FakeQuery(this, table, "delete"),
    };
  }
}

function answer(body: unknown, opts: { ok?: boolean; status?: number } = {}): ConnectionAnswer {
  return {
    ok: opts.ok ?? true,
    status: opts.status ?? 200,
    headers: { "content-type": "application/json" },
    json: async () => body,
    text: async () => JSON.stringify(body),
  };
}

const webhook = "https://hooks.slack.com/services/T000/B000/secret";

function dbWithWebhook(verifiedAt: string | null): FakeDb {
  const db = new FakeDb();
  db.tables.forge_connection_secrets = [
    { owner_id: "owner-1", connector: "slack", secret_name: "webhook_url", secret_value: webhook, verified_at: verifiedAt },
  ];
  return db;
}

describe("gmail health — connect → healthy → disconnect", () => {
  it("is healthy when the owner connection returns a profile", async () => {
    const connectionFetch: OwnerConnectionFetch = async (provider, address) => {
      expect(provider).toBe("gmail");
      expect(address).toBe("https://gmail.googleapis.com/gmail/v1/users/me/profile");
      return answer({ emailAddress: "owner@example.com" });
    };
    const health = await checkGmailHealth({ connectionFetch });
    expect(health).toEqual({
      connected: true,
      account: "owner@example.com",
      message: "Gmail connected as owner@example.com.",
    });
  });

  it("is not-connected when no Gmail connection exists", async () => {
    const health = await checkGmailHealth({ connectionFetch: async () => null });
    expect(health.connected).toBe(false);
    expect(health.message).toContain("not connected");
  });

  it("falls back to the signed-in owner's own connection", async () => {
    const myConnectionFetch: PersonConnectionFetch = async (person, app, address) => {
      expect(person).toBe("sess-1");
      expect(app).toBe("gmail");
      return answer({ emailAddress: "me@example.com" });
    };
    const health = await checkGmailHealth({
      connectionFetch: async () => null,
      myConnectionFetch,
      sessionToken: "sess-1",
    });
    expect(health.connected).toBe(true);
    expect(health.account).toBe("me@example.com");
  });

  it("reports a provider failure as not-connected with the failure named", async () => {
    const health = await checkGmailHealth({
      connectionFetch: async () => answer({ error: "x" }, { ok: false, status: 500 }),
    });
    expect(health.connected).toBe(false);
    expect(health.message).toContain("500");
  });
});

describe("google calendar health", () => {
  it("is healthy when the calendar list returns a primary calendar", async () => {
    const connectionFetch: OwnerConnectionFetch = async (provider, address) => {
      expect(provider).toBe("google_calendar");
      expect(address).toBe("https://www.googleapis.com/calendar/v3/users/me/calendarList");
      return answer({ items: [{ summary: "Work", primary: true }, { summary: "Other" }] });
    };
    const health = await checkCalendarHealth({ connectionFetch });
    expect(health.connected).toBe(true);
    expect(health.account).toBe("Work");
  });

  it("is not-connected when no Calendar connection exists", async () => {
    const health = await checkCalendarHealth({ connectionFetch: async () => null });
    expect(health.connected).toBe(false);
  });
});

describe("slack health — webhook is only connected once verified", () => {
  const fetchers = (db?: FakeDb): HealthFetchers => ({
    connectionFetch: async () => null,
    db,
    ownerUserId: "owner-1",
  });

  it("is healthy via a Foundable Slack connection (auth.test)", async () => {
    const health = await checkSlackHealth({
      connectionFetch: async (provider, address) => {
        expect(provider).toBe("slack");
        expect(address).toBe("https://slack.com/api/auth.test");
        return answer({ ok: true, team: "Acme", user: "jones" });
      },
    });
    expect(health.connected).toBe(true);
    expect(health.account).toBe("Acme · jones");
    // No db was given, so the health check cannot say whether a
    // webhook is saved — the field stays absent, never a guess.
    expect(health.webhookSaved).toBeUndefined();
    // The machine-readable state (R39) is always present, even then.
    expect(health.slackState).toBe("connected");
  });

  it("is not-connected when nothing is stored and no connection exists", async () => {
    const health = await checkSlackHealth(fetchers(new FakeDb()));
    expect(health.connected).toBe(false);
    expect(health.message).toContain("not connected");
    expect(health.webhookSaved).toBe(false);
    expect(health.slackState).toBe("not_connected");
  });

  it("is NOT connected for a stored-but-never-verified webhook", async () => {
    const health = await checkSlackHealth(fetchers(dbWithWebhook(null)));
    expect(health.connected).toBe(false);
    expect(health.message).toContain("not verified");
    expect(health.webhookSaved).toBe(true);
    expect(health.slackState).toBe("saved_unverified");
  });

  it("is connected for a stored webhook a real post has verified", async () => {
    const health = await checkSlackHealth(fetchers(dbWithWebhook("2026-12-03T12:00:00.000Z")));
    expect(health).toEqual({
      connected: true,
      account: "Incoming webhook",
      message: "Slack connected via incoming webhook (verified by a real post).",
      webhookSaved: true,
      slackState: "connected",
    });
  });

  it("reports a failed auth.test as not-connected, never as connected", async () => {
    const health = await checkSlackHealth({
      connectionFetch: async () => answer({ ok: false, error: "invalid_auth" }),
    });
    expect(health.connected).toBe(false);
    expect(health.message).toContain("invalid_auth");
    expect(health.slackState).toBe("not_connected");
  });
});

describe("R3 — a broken owner connection falls back to the per-user connection (health)", () => {
  it("gmail: owner profile 401 + working Studio connection → healthy as the Studio account", async () => {
    const connectionFetch: OwnerConnectionFetch = async () =>
      answer({ error: "invalid_grant" }, { ok: false, status: 401 });
    const myConnectionFetch: PersonConnectionFetch = async (person, app) => {
      expect(person).toBe("sess-1");
      expect(app).toBe("gmail");
      return answer({ emailAddress: "me@example.com" });
    };
    const health = await checkGmailHealth({ connectionFetch, myConnectionFetch, sessionToken: "sess-1" });
    expect(health).toEqual({
      connected: true,
      account: "me@example.com",
      message: "Gmail connected as me@example.com.",
    });
  });

  it("gmail: owner profile 401 + no Studio connection → not-connected with the 401 named, not a bare failure", async () => {
    const health = await checkGmailHealth({
      connectionFetch: async () => answer({ error: "invalid_grant" }, { ok: false, status: 401 }),
    });
    expect(health.connected).toBe(false);
    expect(health.message).toContain("401");
  });

  it("calendar: owner list 401 + working Studio connection → healthy as the Studio calendar", async () => {
    const connectionFetch: OwnerConnectionFetch = async () =>
      answer({ error: "invalid_grant" }, { ok: false, status: 401 });
    const myConnectionFetch: PersonConnectionFetch = async () =>
      answer({ items: [{ summary: "Studio Cal", primary: true }] });
    const health = await checkCalendarHealth({ connectionFetch, myConnectionFetch, sessionToken: "sess-1" });
    expect(health.connected).toBe(true);
    expect(health.account).toBe("Studio Cal");
  });

  it("calendar: owner list 401 + no Studio connection → not-connected with the 401 named", async () => {
    const health = await checkCalendarHealth({
      connectionFetch: async () => answer({ error: "invalid_grant" }, { ok: false, status: 401 }),
    });
    expect(health.connected).toBe(false);
    expect(health.message).toContain("401");
  });

  it("slack: a refusing Foundable connection + a verified webhook → connected via the webhook (F3)", async () => {
    const health = await checkSlackHealth({
      connectionFetch: async () => answer({ ok: false, error: "invalid_auth" }),
      db: dbWithWebhook("2026-12-03T12:00:00.000Z"),
      ownerUserId: "owner-1",
    });
    expect(health).toEqual({
      connected: true,
      account: "Incoming webhook",
      message: "Slack connected via incoming webhook (verified by a real post).",
      webhookSaved: true,
      slackState: "connected",
    });
  });

  it("slack: a refusing Foundable connection + no webhook → could not be checked, naming the refusal", async () => {
    const health = await checkSlackHealth({
      connectionFetch: async () => answer({ ok: false, error: "invalid_auth" }),
      db: new FakeDb(),
      ownerUserId: "owner-1",
    });
    expect(health.connected).toBe(false);
    expect(health.message).toContain("invalid_auth");
    expect(health.slackState).toBe("not_connected");
  });
});

describe("checkConnectorHealth routing", () => {
  it("routes each id to its check", async () => {
    const gmail = await checkConnectorHealth("gmail", { connectionFetch: async () => answer({ emailAddress: "a@b.co" }) });
    expect(gmail.connected).toBe(true);
    const calendar = await checkConnectorHealth("google_calendar", { connectionFetch: async () => answer({ items: [{ summary: "Cal" }] }) });
    expect(calendar.connected).toBe(true);
    const slack = await checkConnectorHealth("slack", { connectionFetch: async () => null, db: new FakeDb(), ownerUserId: "owner-1" });
    expect(slack.connected).toBe(false);
  });
});

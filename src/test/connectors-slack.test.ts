// Slack webhook storage + status endpoint tests (connectors layer):
// the webhook URL is stored server-side and NEVER echoed back to the
// browser; the status endpoint reports honest per-connector state.
// All against fakes — no real Slack or Google calls.
import { describe, expect, it } from "vitest";
import type { ConnectionAnswer } from "../lib/connections.server";
import { createConnectStatusHandler, createSlackWebhookHandler, type ConnectHandlerDeps } from "../lib/connectors/connect.server";
import type { ConnectorQueryBuilder, ConnectorTable, ConnectorsDb } from "../lib/connectors/db";
import type { OwnerConnectionFetch } from "../lib/connectors/gmail";

// ── Fake Supabase client ────────────────────────────────────────────────

type Row = Record<string, unknown>;

class FakeQuery implements ConnectorQueryBuilder {
  private filters: Array<{ col: string; value: unknown }> = [];
  constructor(
    private db: FakeDb,
    private table: string,
    private kind: "select" | "insert" | "update" | "upsert" | "delete",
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
      insert: (values) => new FakeQuery(this, table, "insert", values as Row | Row[]),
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

const OWNER = "owner-1";
const WEBHOOK = "https://hooks.slack.com/services/T000/B000/secret-abc";
const WEBHOOK_2 = "https://hooks.slack.com/services/T000/B000/secret-xyz";

function deps(db: FakeDb, extra: Partial<ConnectHandlerDeps> = {}): ConnectHandlerDeps {
  return {
    db,
    authenticate: async (token) => (token === "token-owner" ? OWNER : null),
    connectionFetch: async () => null,
    ...extra,
  };
}

function post(url: string, body: unknown, token = "token-owner"): Request {
  return new Request(url, {
    method: "POST",
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

describe("POST /api/connect/slack — webhook storage", () => {
  it("saves the URL and never echoes it back", async () => {
    const db = new FakeDb();
    const response = await createSlackWebhookHandler(deps(db))(
      post("https://example.com/api/connect/slack", { webhookUrl: WEBHOOK }),
    );
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body).toEqual({ saved: true, verified: false });
    // The URL appears nowhere in the response.
    expect(JSON.stringify(body)).not.toContain("hooks.slack.com");
    expect(JSON.stringify(body)).not.toContain("secret-abc");
    const stored = db.tables.forge_connection_secrets!;
    expect(stored).toHaveLength(1);
    expect(stored[0]!.secret_value).toBe(WEBHOOK);
    expect(stored[0]!.owner_id).toBe(OWNER);
    expect(stored[0]!.verified_at).toBeNull();
  });

  it("replacing the URL clears verification", async () => {
    const db = new FakeDb();
    db.tables.forge_connection_secrets = [
      { owner_id: OWNER, connector: "slack", secret_name: "webhook_url", secret_value: WEBHOOK, verified_at: "2026-12-03T00:00:00.000Z" },
    ];
    const response = await createSlackWebhookHandler(deps(db))(
      post("https://example.com/api/connect/slack", { webhookUrl: WEBHOOK_2 }),
    );
    expect(response.status).toBe(200);
    expect(db.tables.forge_connection_secrets).toHaveLength(1);
    expect(db.tables.forge_connection_secrets![0]!.secret_value).toBe(WEBHOOK_2);
    expect(db.tables.forge_connection_secrets![0]!.verified_at).toBeNull();
  });

  it("rejects non-Slack and non-HTTPS URLs", async () => {
    const db = new FakeDb();
    for (const bad of [
      "http://hooks.slack.com/services/T/B/S",
      "https://example.com/services/T/B/S",
      "https://hooks.slack.com/other/path",
      "not a url",
      "",
    ]) {
      const response = await createSlackWebhookHandler(deps(db))(
        post("https://example.com/api/connect/slack", { webhookUrl: bad }),
      );
      expect(response.status).toBe(400);
    }
    expect(db.tables.forge_connection_secrets ?? []).toHaveLength(0);
  });

  it("requires sign-in", async () => {
    const response = await createSlackWebhookHandler(deps(new FakeDb()))(
      post("https://example.com/api/connect/slack", { webhookUrl: WEBHOOK }, "bad-token"),
    );
    expect(response.status).toBe(401);
  });

  it("deletes the stored URL", async () => {
    const db = new FakeDb();
    db.tables.forge_connection_secrets = [
      { owner_id: OWNER, connector: "slack", secret_name: "webhook_url", secret_value: WEBHOOK, verified_at: null },
    ];
    const handler = createSlackWebhookHandler(deps(db));
    const response = await handler(
      new Request("https://example.com/api/connect/slack", {
        method: "DELETE",
        headers: { authorization: "Bearer token-owner" },
      }),
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ deleted: true });
    expect(db.tables.forge_connection_secrets).toHaveLength(0);
  });
});

describe("GET /api/connect/status", () => {
  function googleFetch(): OwnerConnectionFetch {
    return async (_provider, address) => {
      if (address.includes("gmail")) return answer({ emailAddress: "owner@example.com" });
      if (address.includes("calendarList")) return answer({ items: [{ summary: "Primary", primary: true }] });
      return null;
    };
  }

  it("reports live state for every catalog connector", async () => {
    const db = new FakeDb();
    db.tables.forge_connection_secrets = [
      { owner_id: OWNER, connector: "slack", secret_name: "webhook_url", secret_value: WEBHOOK, verified_at: "2026-12-03T00:00:00.000Z" },
    ];
    const response = await createConnectStatusHandler(deps(db, { connectionFetch: googleFetch() }))(
      new Request("https://example.com/api/connect/status", {
        headers: { authorization: "Bearer token-owner" },
      }),
    );
    expect(response.status).toBe(200);
    const body = await response.json();
    const byId = Object.fromEntries(body.connectors.map((c: { id: string }) => [c.id, c]));
    expect(Object.keys(byId).sort()).toEqual(["google-workspace", "hubspot", "microsoft-365", "slack"]);
    expect(byId["google-workspace"]).toMatchObject({
      lifecycle: "available",
      connected: true,
      account: "owner@example.com",
    });
    expect(byId.slack).toMatchObject({ lifecycle: "available", connected: true, account: "Incoming webhook" });
    expect(byId.slack.webhookSaved).toBe(true);
    expect(byId["microsoft-365"]).toMatchObject({ lifecycle: "planned", connected: false });
    expect(byId["microsoft-365"].message).toContain("planned");
    expect(byId.hubspot).toMatchObject({ lifecycle: "planned", connected: false });
    // No secret value anywhere in the status response.
    expect(JSON.stringify(body)).not.toContain("hooks.slack.com");
    expect(JSON.stringify(body)).not.toContain("secret-abc");
  });

  it("reports google as partially connected when only Gmail works", async () => {
    const gmailOnly: OwnerConnectionFetch = async (_provider, address) => {
      if (address.includes("gmail")) return answer({ emailAddress: "owner@example.com" });
      return null;
    };
    const response = await createConnectStatusHandler(deps(new FakeDb(), { connectionFetch: gmailOnly }))(
      new Request("https://example.com/api/connect/status", {
        headers: { authorization: "Bearer token-owner" },
      }),
    );
    const body = await response.json();
    const google = body.connectors.find((c: { id: string }) => c.id === "google-workspace");
    expect(google.connected).toBe(true);
    expect(google.partial).toBe(true);
    expect(google.message).toContain("Gmail connected as owner@example.com");
    expect(google.message).toContain("Google Calendar not connected");
    const slack = body.connectors.find((c: { id: string }) => c.id === "slack");
    expect(slack.webhookSaved).toBe(false);
  });

  it("reports google as not-connected when both probes find nothing", async () => {
    const response = await createConnectStatusHandler(deps(new FakeDb()))(
      new Request("https://example.com/api/connect/status", {
        headers: { authorization: "Bearer token-owner" },
      }),
    );
    const body = await response.json();
    const google = body.connectors.find((c: { id: string }) => c.id === "google-workspace");
    expect(google.connected).toBe(false);
    expect(google.message).toContain("not connected");
  });

  it("requires sign-in", async () => {
    const response = await createConnectStatusHandler(deps(new FakeDb()))(
      new Request("https://example.com/api/connect/status"),
    );
    expect(response.status).toBe(401);
  });
});

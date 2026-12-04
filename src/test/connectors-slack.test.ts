// Slack webhook storage + status endpoint tests (connectors layer):
// the webhook URL is stored server-side and NEVER echoed back to the
// browser; the status endpoint reports honest per-connector state.
// All against fakes — no real Slack or Google calls.
import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import type { ConnectionAnswer } from "../lib/connections.server";
import { slackWebhookStateFromEntry } from "../lib/api";
import { createConnectStatusHandler, createSlackWebhookHandler, type ConnectHandlerDeps } from "../lib/connectors/connect.server";

// slackWebhookStateFromEntry lives in api.ts; the backend client is
// mocked so importing the module never touches the network.
vi.mock("@/lib/backend", () => ({
  backend: { auth: { getSession: async () => ({ data: { session: null } }) } },
}));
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
      gmailConnected: true,
      calendarConnected: true,
    });
    expect(byId.slack).toMatchObject({ lifecycle: "available", connected: true, account: "Incoming webhook" });
    expect(byId.slack.webhookSaved).toBe(true);
    expect(byId.slack.slackState).toBe("connected");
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
    // Per-half state (R38): the panel's Gmail/Calendar badges read
    // these, not a second source.
    expect(google.gmailConnected).toBe(true);
    expect(google.calendarConnected).toBe(false);
    expect(google.message).toContain("Gmail connected as owner@example.com");
    expect(google.message).toContain("Google Calendar not connected");
    const slack = body.connectors.find((c: { id: string }) => c.id === "slack");
    expect(slack.webhookSaved).toBe(false);
    expect(slack.slackState).toBe("not_connected");
  });

  it("reports a saved-but-unverified webhook as saved_unverified, not connected (R39)", async () => {
    const db = new FakeDb();
    db.tables.forge_connection_secrets = [
      { owner_id: OWNER, connector: "slack", secret_name: "webhook_url", secret_value: WEBHOOK, verified_at: null },
    ];
    const response = await createConnectStatusHandler(deps(db))(
      new Request("https://example.com/api/connect/status", {
        headers: { authorization: "Bearer token-owner" },
      }),
    );
    const body = await response.json();
    const slack = body.connectors.find((c: { id: string }) => c.id === "slack");
    expect(slack.connected).toBe(false);
    expect(slack.webhookSaved).toBe(true);
    expect(slack.slackState).toBe("saved_unverified");
    expect(slack.message).toContain("saved but not verified");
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

// The connections migration is the only thing standing between the
// stored webhook URL (a bearer credential) and any authenticated
// browser session: the server reads it through the service-role
// client, so the SELECT grant must stay revoked (R37). Ted applies
// this migration in the live database; the app code must never work
// around it.
describe("connections migration — the webhook secret is never SELECT-able (R37)", () => {
  const SQL = readFileSync("supabase/migrations/20261203_forge_connections.sql", "utf8");

  it("revokes SELECT on forge_connection_secrets from authenticated", () => {
    expect(SQL).toContain("revoke select on public.forge_connection_secrets from authenticated");
  });

  it("keeps the owner RLS policy as the second layer for writes", () => {
    expect(SQL).toContain("enable row level security");
    expect(SQL).toContain("Owners manage their own connection secrets");
    expect(SQL).toContain("owner_id = auth.uid()");
  });
});

// The panel reads Slack webhook state from machine-readable fields,
// never by matching the wording of the status message (R39): reword
// the message and the state must not move.
describe("slackWebhookStateFromEntry — state from fields, never prose (R39)", () => {
  it("saved + connected = configured and verified", () => {
    expect(
      slackWebhookStateFromEntry({
        id: "slack",
        lifecycle: "available",
        connected: true,
        webhookSaved: true,
        slackState: "connected",
        message: "Slack connected via incoming webhook (verified by a real post).",
      }),
    ).toEqual({
      configured: true,
      verified: true,
      available: true,
      message: "Slack connected via incoming webhook (verified by a real post).",
    });
  });

  it("saved + not connected = configured, not verified", () => {
    expect(
      slackWebhookStateFromEntry({
        id: "slack",
        lifecycle: "available",
        connected: false,
        webhookSaved: true,
        slackState: "saved_unverified",
        message: "Slack webhook saved but not verified yet — send a test message to verify it.",
      }),
    ).toEqual({
      configured: true,
      verified: false,
      available: true,
      message: "Slack webhook saved but not verified yet — send a test message to verify it.",
    });
  });

  it("Foundable-only connection = not configured — no Remove button for a webhook that does not exist", () => {
    expect(
      slackWebhookStateFromEntry({
        id: "slack",
        lifecycle: "available",
        connected: true,
        webhookSaved: false,
        slackState: "connected",
        message: "Slack connected (Acme · jones).",
      }),
    ).toEqual({
      configured: false,
      verified: false,
      available: true,
      message: "Slack connected (Acme · jones).",
    });
  });

  it("rewording the message cannot change the state", () => {
    const state = slackWebhookStateFromEntry({
      id: "slack",
      lifecycle: "available",
      connected: false,
      webhookSaved: true,
      slackState: "saved_unverified",
      message: "Totally different words that never mention verification.",
    });
    expect(state).toMatchObject({ configured: true, verified: false });
  });

  it("no entry = everything off", () => {
    expect(slackWebhookStateFromEntry(undefined)).toEqual({
      configured: false,
      verified: false,
      available: false,
    });
  });
});

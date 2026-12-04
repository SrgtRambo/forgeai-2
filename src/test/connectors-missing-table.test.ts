// R20 + R22 + R23 — connector error and health honesty:
//  - a missing migration is named as a migration (503), never leaked
//    as raw database text and never misdiagnosed as "not connected";
//  - a dispatch 403 on the Studio (per-user) path names the missing
//    write scope and the Studio reconnect that fixes it;
//  - a Slack probe error still falls through to the stored webhook,
//    and a missing connections table does not mask that fallback
//    behind a generic "could not be checked".
import { describe, expect, it, vi } from "vitest";
import { createProjectShare, revokeProjectShares } from "../lib/api";
import { backend } from "../lib/backend";
import {
  CONNECTIONS_MIGRATION_MESSAGE,
  isMissingTableError,
  MissingTableError,
  SHARING_MIGRATION_MESSAGE,
} from "../lib/db-errors";
import type { ConnectionAnswer } from "../lib/connections.server";
import { createConnectDispatchHandler, createSlackWebhookHandler, type ConnectHandlerDeps } from "../lib/connectors/connect.server";
import type { ConnectorQueryBuilder, ConnectorTable, ConnectorsDb } from "../lib/connectors/db";
import { dispatchConnectorAction, resetDispatchRateLimits } from "../lib/connectors/dispatch";
import type { OwnerConnectionFetch, PersonConnectionFetch } from "../lib/connectors/gmail";
import { checkSlackHealth } from "../lib/connectors/health";
import { deleteSlackWebhook, readSlackWebhook, saveSlackWebhook } from "../lib/connectors/slack";

vi.mock("@/lib/backend", () => ({
  backend: {
    auth: { getUser: vi.fn() },
    from: vi.fn(),
  },
}));

// ── Fakes ───────────────────────────────────────────────────────────────

type DbError = { message: string };

/** A Supabase client where every call answers the same DB error. */
class ErrorDb implements ConnectorsDb {
  constructor(private error: DbError) {}
  from(): ConnectorTable {
    const err = this.error;
    const query: ConnectorQueryBuilder = {
      eq: () => query,
      select: () => query,
      maybeSingle: () => Promise.resolve({ data: null, error: err }),
      single: () => Promise.resolve({ data: null, error: err }),
      then<TResult1 = { data: unknown; error: DbError | null }, TResult2 = never>(
        onfulfilled?: ((value: { data: unknown; error: DbError | null }) => TResult1 | PromiseLike<TResult1>) | null,
        onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null,
      ): PromiseLike<TResult1 | TResult2> {
        return Promise.resolve({ data: null, error: err }).then(onfulfilled, onrejected);
      },
    };
    return {
      select: () => query,
      insert: () => query,
      update: () => query,
      upsert: () => query,
      delete: () => query,
    };
  }
}

const MISSING_TABLE = 'relation "public.forge_connection_secrets" does not exist';
const missingDb = () => new ErrorDb({ message: MISSING_TABLE });

function answer(body: unknown, opts: { ok?: boolean; status?: number } = {}): ConnectionAnswer {
  return {
    ok: opts.ok ?? true,
    status: opts.status ?? 200,
    headers: { "content-type": "application/json" },
    json: async () => body,
    text: async () => JSON.stringify(body),
  };
}

function handlerDeps(db: ConnectorsDb, extra: Partial<ConnectHandlerDeps> = {}): ConnectHandlerDeps {
  return {
    db,
    authenticate: async (token) => (token === "token-owner" ? "owner-1" : null),
    connectionFetch: async () => null,
    ...extra,
  };
}

function request(url: string, method: string, body?: unknown, token = "token-owner"): Request {
  return new Request(url, {
    method,
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
}

// ── db-errors ───────────────────────────────────────────────────────────

describe("isMissingTableError / MissingTableError", () => {
  it("detects the PostgREST 'does not exist' text and the 42P01 code", () => {
    expect(isMissingTableError({ message: 'relation "public.forge_connection_secrets" does not exist' })).toBe(true);
    expect(isMissingTableError({ message: 'column "x" does not exist' })).toBe(true);
    expect(isMissingTableError({ message: 'ERROR: 42P01: relation "foo" does not exist' })).toBe(true);
    expect(isMissingTableError({ message: "duplicate key value violates unique constraint" })).toBe(false);
    expect(isMissingTableError(null)).toBe(false);
    expect(isMissingTableError(undefined)).toBe(false);
  });

  it("MissingTableError carries the table and never the raw DB text", () => {
    const error = new MissingTableError("forge_connection_secrets");
    expect(error).toBeInstanceOf(Error);
    expect(error.table).toBe("forge_connection_secrets");
    expect(error.message).not.toContain("relation");
    expect(error.message).not.toContain("42P01");
  });
});

// ── R20: Slack webhook storage ──────────────────────────────────────────

describe("R20 — Slack webhook storage names the missing migration", () => {
  it("readSlackWebhook throws a typed MissingTableError when the table is missing", async () => {
    await expect(readSlackWebhook(missingDb(), "owner-1")).rejects.toBeInstanceOf(MissingTableError);
    await expect(readSlackWebhook(missingDb(), "owner-1")).rejects.toMatchObject({ table: "forge_connection_secrets" });
  });

  it("readSlackWebhook still answers null for any other DB error", async () => {
    const db = new ErrorDb({ message: "permission denied for table forge_connection_secrets" });
    await expect(readSlackWebhook(db, "owner-1")).resolves.toBeNull();
  });

  it("saveSlackWebhook throws MissingTableError when the table is missing, generic otherwise", async () => {
    await expect(
      saveSlackWebhook(missingDb(), "owner-1", "https://hooks.slack.com/services/T000/B000/secret"),
    ).rejects.toBeInstanceOf(MissingTableError);
    const other = new ErrorDb({ message: "duplicate key value violates unique constraint" });
    await expect(
      saveSlackWebhook(other, "owner-1", "https://hooks.slack.com/services/T000/B000/secret"),
    ).rejects.toThrow("could not be saved right now");
  });

  it("deleteSlackWebhook throws MissingTableError when the table is missing", async () => {
    await expect(deleteSlackWebhook(missingDb(), "owner-1")).rejects.toBeInstanceOf(MissingTableError);
  });
});

// ── R20: dispatch + handlers map the missing table to 503 ──────────────

describe("R20 — dispatch and handlers answer 503, not 409/502", () => {
  it("slack dispatch with the table missing answers migrationPending, never 'Connect Slack first'", async () => {
    const result = await dispatchConnectorAction(
      { connector: "slack", action: "post_message", input: { text: "hello" } },
      { ownerUserId: "owner-1", idempotencyKey: "key-1" },
      { db: missingDb() },
    );
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error).toBe(CONNECTIONS_MIGRATION_MESSAGE);
      expect(result.error).not.toContain("does not exist");
      expect(result.migrationPending).toBe(true);
      expect(result.notConnected).toBeUndefined();
    }
  });

  it("POST /api/connect/slack answers 503 naming the migration when the table is missing", async () => {
    const handler = createSlackWebhookHandler(handlerDeps(missingDb()));
    const response = await handler(
      request("https://forge.local/api/connect/slack", "POST", { webhookUrl: "https://hooks.slack.com/services/T000/B000/secret" }),
    );
    expect(response.status).toBe(503);
    expect(((await response.json()) as { error: string }).error).toBe(CONNECTIONS_MIGRATION_MESSAGE);
  });

  it("DELETE /api/connect/slack answers 503 naming the migration when the table is missing", async () => {
    const handler = createSlackWebhookHandler(handlerDeps(missingDb()));
    const response = await handler(request("https://forge.local/api/connect/slack", "DELETE"));
    expect(response.status).toBe(503);
    expect(((await response.json()) as { error: string }).error).toBe(CONNECTIONS_MIGRATION_MESSAGE);
  });

  it("POST /api/connect/dispatch answers 503 for a migrationPending result", async () => {
    const handler = createConnectDispatchHandler(handlerDeps(missingDb()));
    const response = await handler(
      request("https://forge.local/api/connect/dispatch", "POST", {
        connector: "slack",
        action: "post_message",
        input: { text: "hello" },
        idempotencyKey: "key-1",
      }),
    );
    expect(response.status).toBe(503);
    expect(((await response.json()) as { error: string }).error).toBe(CONNECTIONS_MIGRATION_MESSAGE);
  });
});

// ── R20: sharing never leaks raw DB text ────────────────────────────────

describe("R20 — sharing names the missing migration, never raw DB text", () => {
  const missingShareError = 'relation "public.forge_project_shares" does not exist';

  it("createProjectShare maps a missing share table to the migration message", async () => {
    vi.mocked(backend.auth.getUser).mockResolvedValue({ data: { user: { id: "owner-1" } }, error: null } as never);
    vi.mocked(backend.from).mockReturnValue({
      insert: () => Promise.resolve({ error: { message: missingShareError } }),
    } as never);
    await expect(createProjectShare("project-1")).rejects.toThrow(SHARING_MIGRATION_MESSAGE);
    await expect(createProjectShare("project-1")).rejects.not.toThrow(/does not exist/);
  });

  it("createProjectShare still surfaces a non-migration error as-is", async () => {
    vi.mocked(backend.auth.getUser).mockResolvedValue({ data: { user: { id: "owner-1" } }, error: null } as never);
    vi.mocked(backend.from).mockReturnValue({
      insert: () => Promise.resolve({ error: { message: "row violates row-level security" } }),
    } as never);
    await expect(createProjectShare("project-1")).rejects.toThrow("row violates row-level security");
  });

  it("createProjectShare still returns a link when the table exists", async () => {
    vi.mocked(backend.auth.getUser).mockResolvedValue({ data: { user: { id: "owner-1" } }, error: null } as never);
    vi.mocked(backend.from).mockReturnValue({
      insert: () => Promise.resolve({ error: null }),
    } as never);
    const link = await createProjectShare("project-1");
    expect(link).toContain("/share/");
  });

  it("revokeProjectShares maps a missing share table to the migration message", async () => {
    vi.mocked(backend.from).mockReturnValue({
      update: () => ({ eq: () => ({ is: () => Promise.resolve({ error: { message: missingShareError } }) }) }),
    } as never);
    await expect(revokeProjectShares("project-1")).rejects.toThrow(SHARING_MIGRATION_MESSAGE);
  });
});

// ── R22: per-user (Studio) 403 names the missing write scope ───────────

describe("R22 — a Studio-connection 403 names the missing write scope", () => {
  it("gmail: Studio send 403 → 'sending is not permitted', reconnect in Studio", async () => {
    const myConnectionFetch: PersonConnectionFetch = async () =>
      answer({ error: "insufficient_permissions" }, { ok: false, status: 403 });
    const result = await dispatchConnectorAction(
      { connector: "gmail", action: "send_email", input: { to: "a@example.com", subject: "Hi", text: "Hello" } },
      { ownerUserId: "owner-1", sessionToken: "sess-1", idempotencyKey: "key-1" },
      { myConnectionFetch },
    );
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error).toContain("403");
      expect(result.error).toContain("not permitted");
      expect(result.error).toContain("reconnect Gmail in Studio");
      expect(result.error).not.toContain("Foundable");
    }
  });

  it("google_calendar: Studio create 403 → 'creating events is not permitted', reconnect in Studio", async () => {
    const myConnectionFetch: PersonConnectionFetch = async () =>
      answer({ error: "insufficient_permissions" }, { ok: false, status: 403 });
    const result = await dispatchConnectorAction(
      {
        connector: "google_calendar",
        action: "create_event",
        input: { summary: "Call", startIso: "2026-12-07T10:00:00.000Z", endIso: "2026-12-07T11:00:00.000Z" },
      },
      { ownerUserId: "owner-1", sessionToken: "sess-1", idempotencyKey: "key-1" },
      { myConnectionFetch },
    );
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error).toContain("403");
      expect(result.error).toContain("not permitted");
      expect(result.error).toContain("reconnect Google Calendar in Studio");
    }
  });

  it("gmail: Studio send 401 → the Studio connection looks expired", async () => {
    const myConnectionFetch: PersonConnectionFetch = async () =>
      answer({ error: "invalid_grant" }, { ok: false, status: 401 });
    const result = await dispatchConnectorAction(
      { connector: "gmail", action: "send_email", input: { to: "a@example.com", subject: "Hi", text: "Hello" } },
      { ownerUserId: "owner-1", sessionToken: "sess-1", idempotencyKey: "key-1" },
      { myConnectionFetch },
    );
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error).toContain("401");
      expect(result.error).toContain("expired");
      expect(result.error).toContain("reconnect Gmail in Studio");
    }
  });
});

// ── R23: probe error + missing table names the migration, not the probe ─

describe("R23 — a missing table does not mask the Slack webhook fallback", () => {
  it("probe throws + webhook store unreadable (table missing) → the migration message, not 'could not be checked'", async () => {
    const connectionFetch: OwnerConnectionFetch = async () => {
      throw new Error("Slack auth.test failed (HTTP 401).");
    };
    const health = await checkSlackHealth({ connectionFetch, db: missingDb(), ownerUserId: "owner-1" });
    expect(health.connected).toBe(false);
    expect(health.message).toBe(CONNECTIONS_MIGRATION_MESSAGE);
    expect(health.message).not.toContain("401");
    expect(health.webhookSaved).toBeUndefined();
  });

  it("probe throws + a working Foundable connection is absent + table missing → still the migration message", async () => {
    const connectionFetch: OwnerConnectionFetch = async () => null;
    const health = await checkSlackHealth({ connectionFetch, db: missingDb(), ownerUserId: "owner-1" });
    expect(health.connected).toBe(false);
    expect(health.message).toBe(CONNECTIONS_MIGRATION_MESSAGE);
  });
});

// ── R42: per-owner dispatch rate limit + key contract ─────────────────

describe("R42 — dispatch is rate-limited per owner and keys are contracted", () => {
  it("rejects an idempotency key over 200 characters", async () => {
    const handler = createConnectDispatchHandler(handlerDeps(missingDb()));
    const response = await handler(
      request("https://forge.local/api/connect/dispatch", "POST", {
        connector: "gmail",
        action: "send_email",
        input: { to: "a@example.com", subject: "Hi", text: "Hello" },
        idempotencyKey: "k".repeat(201),
      }),
    );
    expect(response.status).toBe(400);
    const body = (await response.json()) as { error: string; field?: string };
    expect(body.field).toBe("idempotencyKey");
    expect(body.error).toContain("200 characters");
  });

  it("rejects an idempotency key with a space", async () => {
    const handler = createConnectDispatchHandler(handlerDeps(missingDb()));
    const response = await handler(
      request("https://forge.local/api/connect/dispatch", "POST", {
        connector: "gmail",
        action: "send_email",
        input: { to: "a@example.com", subject: "Hi", text: "Hello" },
        idempotencyKey: "two words",
      }),
    );
    expect(response.status).toBe(400);
  });

  it("answers 429 with Retry-After once one owner passes 60 sends in a minute", async () => {
    resetDispatchRateLimits();
    const sending: OwnerConnectionFetch = async () => answer({ id: "m1" });
    const handler = createConnectDispatchHandler(handlerDeps(missingDb(), { connectionFetch: sending }));
    const send = (key: string) =>
      handler(
        request("https://forge.local/api/connect/dispatch", "POST", {
          connector: "gmail",
          action: "send_email",
          input: { to: "a@example.com", subject: "Hi", text: "Hello" },
          idempotencyKey: key,
        }),
      );
    for (let i = 0; i < 60; i++) {
      expect((await send(`h-${i}`)).status).toBe(200);
    }
    const limited = await send("h-60");
    expect(limited.status).toBe(429);
    expect(limited.headers.get("Retry-After")).toBe("60");
    expect(((await limited.json()) as { error: string }).error).toContain("rate limit");
  });
});

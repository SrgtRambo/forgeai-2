// Server handlers for the connectors layer (connectors plan §4).
// Handler factories take their dependencies (a Supabase client, an
// authenticate function, the kit's connectionFetch/myConnectionFetch,
// a fetch for Slack webhooks) so tests can inject fakes —
// serverBackend() and the real kit functions are never hard-coded
// inside the handler logic. The thin TanStack routes in
// src/routes/api/connect/ wire the real ones.
//
// Owner-only: every route here takes a Bearer session token, resolves
// it to a user id, and scopes all reads/writes to that owner. The
// Slack webhook URL is stored server-side and is NEVER returned to
// the browser, logged, or included in any response.

import { CONNECTOR_CATALOG } from "./catalog";
import type { ConnectorsDb } from "./db";
import { dispatchConnectorAction, type ConnectorAction, type DispatchResult } from "./dispatch";
import { checkCalendarHealth, checkGmailHealth, checkSlackHealth, type ConnectorHealth } from "./health";
import type { OwnerConnectionFetch, PersonConnectionFetch } from "./gmail";
import {
  deleteSlackWebhook,
  isValidSlackWebhookUrl,
  saveSlackWebhook,
  type SlackFetch,
} from "./slack";
import { CONNECTIONS_MIGRATION_MESSAGE, MissingTableError } from "../db-errors";

export interface ConnectHandlerDeps {
  db: ConnectorsDb;
  /** The signed-in user's id for a bearer token, or null. */
  authenticate: (token: string) => Promise<string | null>;
  /** The kit's connectionFetch (dynamic import in the real route). */
  connectionFetch?: OwnerConnectionFetch;
  /** The kit's myConnectionFetch (dynamic import in the real route). */
  myConnectionFetch?: PersonConnectionFetch;
  /** Plain fetch for the Slack webhook POST. Defaults to global fetch. */
  fetchFn?: SlackFetch;
  now?: () => Date;
}

const json = (status: number, body: Record<string, unknown>, headers: Record<string, string> = {}) =>
  Response.json(body, { status, headers });

function bearerToken(request: Request): string | null {
  return /^Bearer (.+)$/.exec(request.headers.get("authorization") ?? "")?.[1] ?? null;
}

async function readJson(request: Request): Promise<unknown | null> {
  try {
    return await request.json();
  } catch {
    return null;
  }
}

async function ownerId(deps: ConnectHandlerDeps, request: Request): Promise<string | null> {
  const token = bearerToken(request);
  if (!token) return null;
  try {
    return await deps.authenticate(token);
  } catch {
    return null;
  }
}

function combineGoogle(gmail: ConnectorHealth, calendar: ConnectorHealth): ConnectorHealth {
  const connected = gmail.connected || calendar.connected;
  // Per-half state rides along (R38): the panel's Gmail / Calendar
  // rows read these instead of a second source of truth.
  const halves = { gmailConnected: gmail.connected, calendarConnected: calendar.connected };
  if (!connected) {
    return {
      connected: false,
      ...halves,
      message: "Google is not connected. Connect it in Foundable under Build → Tools → Integrations, or in Studio.",
    };
  }
  const parts = [
    gmail.connected ? `Gmail connected as ${gmail.account ?? "your account"}` : "Gmail not connected",
    calendar.connected ? `Google Calendar connected (${calendar.account ?? "primary calendar"})` : "Google Calendar not connected",
  ];
  // One half connected is not "Connected" — the badge says so, and
  // the message already names which half is missing.
  const partial = gmail.connected !== calendar.connected;
  return {
    connected: true,
    ...halves,
    ...(partial ? { partial: true } : {}),
    ...(gmail.account ? { account: gmail.account } : calendar.account ? { account: calendar.account } : {}),
    message: `${parts.join("; ")}.`,
  };
}

/**
 * GET /api/connect/status — owner only.
 * { connectors: [{ id, lifecycle, connected, account?, message? }] }
 * for every catalog entry. Google probes Gmail + Calendar live;
 * Slack probes auth.test / the stored webhook; planned connectors
 * report honestly as not connected with their planned message.
 * A provider that fails to answer still gets a row (connected false
 * with the failure as the message) — the status call itself never
 * fails because one provider is down.
 */
export function createConnectStatusHandler(deps: ConnectHandlerDeps) {
  return async function handleConnectStatus(request: Request): Promise<Response> {
    if (request.method !== "GET") return json(405, { error: "Use GET." });
    const token = bearerToken(request);
    if (!token) return json(401, { error: "Please sign in to check connections." });
    let userId: string | null;
    try {
      userId = await deps.authenticate(token);
    } catch {
      return json(503, { error: "Sign-in could not be checked right now. Try again shortly." });
    }
    if (!userId) return json(401, { error: "Please sign in to check connections." });

    const fetchers = {
      connectionFetch: deps.connectionFetch,
      myConnectionFetch: deps.myConnectionFetch,
      sessionToken: token,
      db: deps.db,
      ownerUserId: userId,
    };
    const google = combineGoogle(
      await checkGmailHealth(fetchers),
      await checkCalendarHealth(fetchers),
    );
    const slack = await checkSlackHealth(fetchers);

    const live: Record<string, ConnectorHealth> = {
      "google-workspace": google,
      slack,
    };
    const connectors = CONNECTOR_CATALOG.map((entry) => {
      const health = live[entry.id];
      if (health) {
        return {
          id: entry.id,
          lifecycle: entry.lifecycle,
          connected: health.connected,
          ...(health.partial ? { partial: true } : {}),
          ...(health.gmailConnected !== undefined ? { gmailConnected: health.gmailConnected } : {}),
          ...(health.calendarConnected !== undefined ? { calendarConnected: health.calendarConnected } : {}),
          ...(health.slackState ? { slackState: health.slackState } : {}),
          ...(health.webhookSaved !== undefined ? { webhookSaved: health.webhookSaved } : {}),
          ...(health.account ? { account: health.account } : {}),
          message: health.message,
        };
      }
      return {
        id: entry.id,
        lifecycle: entry.lifecycle,
        connected: false,
        message: `${entry.name} is not available yet — planned connector.`,
      };
    });
    return json(200, { connectors });
  };
}

/**
 * POST /api/connect/slack { webhookUrl } — owner only. Saves the
 * owner's Slack incoming-webhook URL server-side. Answers
 * { saved: true, verified: false } — the URL is never echoed back,
 * and a saved URL starts unverified until a real post succeeds.
 * DELETE /api/connect/slack — owner only. Removes the stored URL.
 * { deleted: true }. A bad URL is 400; a save/delete failure is 502.
 */
export function createSlackWebhookHandler(deps: ConnectHandlerDeps) {
  return async function handleSlackWebhook(request: Request): Promise<Response> {
    const userId = await ownerId(deps, request);
    if (!userId) return json(401, { error: "Please sign in to manage Slack." });

    if (request.method === "DELETE") {
      try {
        await deleteSlackWebhook(deps.db, userId);
      } catch (error) {
        if (error instanceof MissingTableError) return json(503, { error: CONNECTIONS_MIGRATION_MESSAGE });
        return json(502, { error: "The Slack webhook could not be removed right now. Try again shortly." });
      }
      return json(200, { deleted: true });
    }
    if (request.method !== "POST") return json(405, { error: "Use POST to save, DELETE to remove." });

    const input = await readJson(request);
    if (input === null || typeof input !== "object" || Array.isArray(input)) {
      return json(400, { error: "That request could not be read." });
    }
    const webhookUrl = typeof (input as Record<string, unknown>).webhookUrl === "string"
      ? ((input as Record<string, unknown>).webhookUrl as string)
      : "";
    if (!webhookUrl.trim()) {
      return json(400, { error: "Add the Slack webhook URL.", field: "webhookUrl" });
    }
    if (!isValidSlackWebhookUrl(webhookUrl)) {
      return json(400, {
        error: "That does not look like a Slack incoming-webhook URL (https://hooks.slack.com/services/…).",
        field: "webhookUrl",
      });
    }
    try {
      await saveSlackWebhook(deps.db, userId, webhookUrl.trim(), deps.now);
    } catch (error) {
      if (error instanceof MissingTableError) return json(503, { error: CONNECTIONS_MIGRATION_MESSAGE });
      return json(502, { error: "The Slack webhook could not be saved right now. Try again shortly." });
    }
    return json(200, { saved: true, verified: false });
  };
}

/**
 * POST /api/connect/dispatch { connector, action, input, idempotencyKey }
 * — owner only. Thin authenticated wrapper over
 * dispatchConnectorAction (the contract other agents consume).
 * Validation failures are 400, not-connected is 409 (the Studio UI
 * treats that as "connect first"), provider failures are 502, a
 * missing connections migration is 503 with the plain migration
 * message, a rate-limited owner is 429 with Retry-After, and success
 * is { ok: true, providerId?, via? }.
 *
 * Idempotency-key contract (R42): one key per logical send, at most
 * 200 characters, no spaces. A repeat of a recorded key returns the
 * first call's provider id without sending again — and without
 * consuming rate-limit budget.
 */
export function createConnectDispatchHandler(deps: ConnectHandlerDeps) {
  return async function handleConnectDispatch(request: Request): Promise<Response> {
    if (request.method !== "POST") return json(405, { error: "Use POST." });
    const token = bearerToken(request);
    if (!token) return json(401, { error: "Please sign in to use a connector." });
    let userId: string | null;
    try {
      userId = await deps.authenticate(token);
    } catch {
      return json(503, { error: "Sign-in could not be checked right now. Try again shortly." });
    }
    if (!userId) return json(401, { error: "Please sign in to use a connector." });

    const input = await readJson(request);
    if (input === null || typeof input !== "object" || Array.isArray(input)) {
      return json(400, { error: "That request could not be read." });
    }
    const body = input as Record<string, unknown>;
    const connector = body.connector;
    const actionName = body.action;
    const actionInput = body.input;
    const idempotencyKey = typeof body.idempotencyKey === "string" ? body.idempotencyKey : "";
    if (
      (connector !== "gmail" && connector !== "google_calendar" && connector !== "slack") ||
      (actionName !== "send_email" && actionName !== "create_event" && actionName !== "post_message") ||
      !actionInput || typeof actionInput !== "object" || Array.isArray(actionInput)
    ) {
      return json(400, { error: "Add a connector, an action, and the action input." });
    }
    if (!idempotencyKey) {
      return json(400, { error: "Add an idempotency key.", field: "idempotencyKey" });
    }
    if (idempotencyKey.length > 200 || /\s/.test(idempotencyKey)) {
      return json(400, {
        error: "Keep the idempotency key to 200 characters or fewer, with no spaces — one key per logical send.",
        field: "idempotencyKey",
      });
    }
    const action = { connector, action: actionName, input: actionInput as Record<string, unknown> } as ConnectorAction;
    let result: DispatchResult;
    try {
      result = await dispatchConnectorAction(action, { ownerUserId: userId, sessionToken: token, idempotencyKey }, {
        connectionFetch: deps.connectionFetch,
        myConnectionFetch: deps.myConnectionFetch,
        fetchFn: deps.fetchFn,
        db: deps.db,
        now: deps.now,
      });
    } catch {
      return json(502, { error: "The connector could not be reached right now. Try again shortly." });
    }
    if (result.ok) return json(200, { ok: true, ...(result.providerId ? { providerId: result.providerId } : {}), ...(result.via ? { via: result.via } : {}) });
    if (result.migrationPending) return json(503, { error: result.error });
    if (result.rateLimited) return json(429, { error: result.error }, { "Retry-After": "60" });
    if (result.notConnected) return json(409, { error: result.error });
    if (result.error.startsWith("Invalid")) return json(400, { error: result.error });
    return json(502, { error: result.error });
  };
}

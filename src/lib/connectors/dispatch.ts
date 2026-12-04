// Shared connector dispatcher — the contract other agents consume.
// DO NOT change this contract without coordinating with the Studio UI
// agent and the generator agent:
//
//   dispatchConnectorAction(action, ctx, deps?)
//   action = { connector: "gmail" | "google_calendar" | "slack",
//              action: "send_email" | "create_event" | "post_message",
//              input: Record<string, unknown> }
//   ctx    = { ownerUserId: string, sessionToken?: string, idempotencyKey: string }
//   → Promise<{ ok: true, providerId?: string, via?: "connection" | "webhook" }
//            | { ok: false, error: string, notConnected?: boolean }>
//
//   Slack's `via` names the path that delivered the message — the
//   Foundable connection or the stored webhook — because the two can
//   reach different channels (R40).
//
// Input shapes:
//   send_email   { to, subject, text }
//   create_event { summary, description?, startIso, endIso, attendeeEmail? }
//   post_message { channel?, text }
//
// Routing per action:
//   gmail / google_calendar — owner-level connectionFetch first
//   (cloud-runnable, no user session); when the owner connection is
//   absent OR refuses (lapsed token, missing scope, transient), the
//   signed-in owner's own connection via myConnectionFetch, with an
//   actionKey so a retry sends once. A broken owner connection must
//   never short-circuit the per-user fallback: the owner call is
//   wrapped per-path, and only when both paths fail does the
//   dispatcher answer with a failure naming the owner cause.
//   Slack — a Foundable Slack connection first
//   (chat.postMessage); otherwise the stored incoming webhook.
//   Tokens are never returned: only a provider id (message/event/ts)
//   comes back, or an error string.
//
// Idempotency: ctx.idempotencyKey is the caller's dedupe key (one per
// logical send, e.g. `reply:<submission-id>`, at most 200 characters —
// the connect route rejects longer keys; the app-action seam derives
// one when the caller supplies none). The interactive path
// passes it as the kit actionKey. The owner path cannot — the kit's
// connectionFetch takes no actionKey — so when deps.db is given, the
// dispatcher records the key with the provider id in
// forge_connector_idempotency AFTER a successful send, and a repeat
// of the same key returns the recorded provider id without calling
// the provider again. (A failed send records nothing, so a retry can
// succeed. Two concurrent sends with the same key can both go
// through — the table dedupes retries, not races.) Without a db
// there is no durable dedupe on the owner path; the routes always
// pass one. The owner adapters answer sent/not-connected explicitly
// (OwnerSendResult) — a send is recorded only when the adapter says
// it went out. A failed or never-attempted send records nothing, so
// a retry of the same key tries the provider again; only a genuinely
// delivered send is deduped. Sends are also rate-limited per owner
// (R42, DISPATCH_RATE_LIMIT) — a replayed key never consumes budget.

import { createCalendarEventAsOwner, createCalendarEventAsUser, validateCalendarEventInput, type CalendarEventInput } from "./google-calendar";
import { isValidEmailAddress, sendGmailAsOwner, sendGmailAsUser, type OwnerConnectionFetch, type PersonConnectionFetch } from "./gmail";
import { markSlackWebhookVerified, postSlackViaConnection, postSlackWebhook, readSlackWebhook, type SlackFetch } from "./slack";
import type { ConnectorsDb } from "./db";
import { CONNECTIONS_MIGRATION_MESSAGE, MissingTableError } from "../db-errors";

export type DispatchConnector = "gmail" | "google_calendar" | "slack";
export type DispatchActionName = "send_email" | "create_event" | "post_message";

export interface ConnectorAction {
  connector: DispatchConnector;
  action: DispatchActionName;
  input: Record<string, unknown>;
}

export interface DispatchContext {
  ownerUserId: string;
  sessionToken?: string;
  idempotencyKey: string;
}

export interface DispatchDeps {
  connectionFetch?: OwnerConnectionFetch;
  myConnectionFetch?: PersonConnectionFetch;
  /** Plain fetch for the Slack webhook POST. Defaults to global fetch. */
  fetchFn?: SlackFetch;
  /** Durable idempotency + Slack webhook store. Routes always pass it. */
  db?: ConnectorsDb;
  now?: () => Date;
}

export type DispatchResult =
  | { ok: true; providerId?: string; via?: "connection" | "webhook" }
  | { ok: false; error: string; notConnected?: boolean; migrationPending?: boolean; rateLimited?: boolean };

export const IDEMPOTENCY_TABLE = "forge_connector_idempotency";

/**
 * Per-owner dispatch rate limit (R42): a buggy or looping workflow
 * must not be able to send unbounded Gmail/Slack traffic through the
 * dispatcher. 60 sends per owner per rolling 60 seconds — far above
 * any legitimate burst (a workflow run is bounded by its action list
 * and its timeout), low enough that a loop is capped, not endless.
 * In-memory per isolate (like the generation 429 cooldowns): a loop
 * hammering one isolate is capped there; the limit is a guardrail,
 * not a global quota. Replayed idempotency keys never consume budget
 * (they return before this check), and validation failures don't
 * either. Tests reset it with resetDispatchRateLimits().
 */
export const DISPATCH_RATE_LIMIT = { windowMs: 60_000, maxPerOwner: 60 } as const;
const dispatchRateWindows = new Map<string, number[]>();
export const resetDispatchRateLimits = () => { dispatchRateWindows.clear(); };

function dispatchRateLimited(ownerUserId: string, nowMs: number): boolean {
  const windowStart = nowMs - DISPATCH_RATE_LIMIT.windowMs;
  const stamps = (dispatchRateWindows.get(ownerUserId) ?? []).filter((t) => t > windowStart);
  if (stamps.length >= DISPATCH_RATE_LIMIT.maxPerOwner) {
    dispatchRateWindows.set(ownerUserId, stamps);
    return true;
  }
  stamps.push(nowMs);
  dispatchRateWindows.set(ownerUserId, stamps);
  return false;
}

const CONNECTOR_ACTIONS: Record<DispatchConnector, DispatchActionName> = {
  gmail: "send_email",
  google_calendar: "create_event",
  slack: "post_message",
};

const asString = (value: unknown): string => (typeof value === "string" ? value : "");

/**
 * Plain-language guidance for the two owner-connection failures a
 * user can actually fix. 401 = the Foundable token lapsed; 403 = the
 * connection exists but the scope for this action was not granted.
 * Anything else is a transient provider failure — no guidance, just
 * the raw failure.
 */
const OWNER_FAILURE_GUIDANCE: Record<"gmail" | "google_calendar", { expired: string; forbidden: string }> = {
  gmail: {
    expired: "The Foundable Google connection looks expired — reconnect Google in Foundable, or connect Gmail in Studio.",
    forbidden: "Gmail is connected but sending is not permitted — check the scopes in Foundable → Integrations, or reconnect.",
  },
  google_calendar: {
    expired: "The Foundable Google connection looks expired — reconnect Google in Foundable, or connect Google Calendar in Studio.",
    forbidden: "Google Calendar is connected but creating events is not permitted — check the scopes in Foundable → Integrations, or reconnect.",
  },
};

function explainOwnerFailure(connector: "gmail" | "google_calendar", failure: string): string {
  const guidance = OWNER_FAILURE_GUIDANCE[connector];
  if (/HTTP 401\b/.test(failure)) return `${failure} ${guidance.expired}`;
  if (/HTTP 403\b/.test(failure)) return `${failure} ${guidance.forbidden}`;
  return failure;
}

/**
 * Plain-language guidance for the same two failures on the
 * signed-in owner's own (Studio) connection. The fix there is to
 * reconnect in Studio — not to connect in Foundable — so the
 * wording names Studio. A 403 here means the health check's read
 * passed but the write scope was never granted: "connected" never
 * proved the send would work, and this message says so by naming
 * the missing permission.
 */
const USER_FAILURE_GUIDANCE: Record<"gmail" | "google_calendar", { expired: string; forbidden: string }> = {
  gmail: {
    expired: "The Studio Gmail connection looks expired — reconnect Gmail in Studio.",
    forbidden: "Gmail is connected but sending is not permitted — reconnect Gmail in Studio to grant sending.",
  },
  google_calendar: {
    expired: "The Studio Google Calendar connection looks expired — reconnect Google Calendar in Studio.",
    forbidden: "Google Calendar is connected but creating events is not permitted — reconnect Google Calendar in Studio to grant event creation.",
  },
};

function explainUserFailure(connector: "gmail" | "google_calendar", failure: string): string {
  const guidance = USER_FAILURE_GUIDANCE[connector];
  if (/HTTP 401\b/.test(failure)) return `${failure} ${guidance.expired}`;
  if (/HTTP 403\b/.test(failure)) return `${failure} ${guidance.forbidden}`;
  return failure;
}

/**
 * A lapsed token (401) or a missing scope (403) is a reconnect, not
 * a missing connection — the fix is to reconnect, so the answer is
 * notConnected and the route maps it to 409 ("connect first").
 */
function ownerFailureIsReconnect(failure: string): boolean {
  return /HTTP 40[13]\b/.test(failure);
}

/**
 * The honest failure when the owner connection broke and the
 * per-user path cannot help: the owner failure named (with reconnect
 * guidance for a lapsed token / missing scope). Records nothing —
 * the caller never reached finish, so a retry really retries (R1).
 */
function ownerFailed(connector: "gmail" | "google_calendar", failure: string): DispatchResult {
  return {
    ok: false,
    error: explainOwnerFailure(connector, failure),
    ...(ownerFailureIsReconnect(failure) ? { notConnected: true as const } : {}),
  };
}

async function findRecorded(
  db: ConnectorsDb,
  ownerUserId: string,
  idempotencyKey: string,
): Promise<string | null | undefined> {
  try {
    const { data, error } = await db
      .from(IDEMPOTENCY_TABLE)
      .select("provider_id")
      .eq("owner_id", ownerUserId)
      .eq("idempotency_key", idempotencyKey)
      .maybeSingle();
    if (error || !data) return undefined;
    const id = (data as { provider_id?: unknown }).provider_id;
    return typeof id === "string" ? id : null;
  } catch {
    return undefined;
  }
}

async function recordSent(
  db: ConnectorsDb,
  args: { ownerUserId: string; idempotencyKey: string; connector: DispatchConnector; action: DispatchActionName; providerId: string | null },
): Promise<void> {
  try {
    await db.from(IDEMPOTENCY_TABLE).upsert(
      {
        owner_id: args.ownerUserId,
        idempotency_key: args.idempotencyKey,
        connector: args.connector,
        action: args.action,
        provider_id: args.providerId,
      },
      { onConflict: "owner_id,idempotency_key" },
    );
  } catch {
    // A failed bookkeeping write must never fail a send that already
    // went through; the worst case is a repeat key re-sending.
  }
}

function validate(action: ConnectorAction): string | null {
  const expected = CONNECTOR_ACTIONS[action.connector];
  if (!expected) return "Invalid connector.";
  if (action.action !== expected) return `Invalid action for ${action.connector}: expected ${expected}.`;
  const input = action.input;
  if (action.action === "send_email") {
    if (!isValidEmailAddress(asString(input.to))) return "Invalid email: add a valid recipient address.";
    if (!asString(input.subject).trim()) return "Invalid email: add a subject.";
    if (!asString(input.text).trim()) return "Invalid email: add a message.";
    if (asString(input.text).length > 2000) return "Invalid email: keep the message to 2000 characters or fewer.";
    return null;
  }
  if (action.action === "create_event") {
    return validateCalendarEventInput({
      summary: asString(input.summary),
      description: asString(input.description) || undefined,
      startIso: asString(input.startIso),
      endIso: asString(input.endIso),
      attendeeEmail: asString(input.attendeeEmail) || undefined,
    });
  }
  if (!asString(input.text).trim()) return "Invalid message: add text to post.";
  if (asString(input.text).length > 4000) return "Invalid message: keep it to 4000 characters or fewer.";
  return null;
}

export async function dispatchConnectorAction(
  action: ConnectorAction,
  ctx: DispatchContext,
  deps: DispatchDeps = {},
): Promise<DispatchResult> {
  if (!ctx.ownerUserId || !ctx.idempotencyKey) {
    return { ok: false, error: "Invalid dispatch: an owner and an idempotency key are required." };
  }
  const problem = validate(action);
  if (problem) return { ok: false, error: problem };

  // A repeat of a recorded key returns the first call's provider id
  // without touching the provider again — and without consuming
  // rate-limit budget (R42): a retry is free, only a new send counts.
  if (deps.db) {
    const recorded = await findRecorded(deps.db, ctx.ownerUserId, ctx.idempotencyKey);
    if (recorded !== undefined) {
      return { ok: true, ...(recorded ? { providerId: recorded } : {}) };
    }
  }
  // Rate limit (R42): per owner, per rolling minute, checked after the
  // replay above so a retried key is never the thing that trips it.
  const nowMs = deps.now ? deps.now().getTime() : Date.now();
  if (dispatchRateLimited(ctx.ownerUserId, nowMs)) {
    return {
      ok: false,
      error: "Too many sends — the connector rate limit was reached. Wait a minute and try again.",
      rateLimited: true,
    };
  }
  const finish = async (providerId: string | null, via?: "connection" | "webhook"): Promise<DispatchResult> => {
    if (deps.db) {
      await recordSent(deps.db, {
        ownerUserId: ctx.ownerUserId,
        idempotencyKey: ctx.idempotencyKey,
        connector: action.connector,
        action: action.action,
        providerId,
      });
    }
    return { ok: true, ...(providerId ? { providerId } : {}), ...(via ? { via } : {}) };
  };

  try {
    if (action.connector === "gmail") {
      const to = asString(action.input.to);
      const subject = asString(action.input.subject);
      const text = asString(action.input.text);
      // A broken owner connection (lapsed token, missing scope,
      // transient) falls through to the per-user connection below —
      // it never short-circuits the send. Only "not-connected" (no
      // owner connection at all) and a refusal behave the same way:
      // no send was attempted, so nothing is recorded (R1).
      let ownerFailure: string | null = null;
      if (deps.connectionFetch) {
        try {
          const sent = await sendGmailAsOwner(deps.connectionFetch, { to, subject, text });
          if (sent.outcome === "sent") return finish(sent.id);
        } catch (error) {
          ownerFailure = error instanceof Error ? error.message : "The owner Gmail connection could not be reached.";
        }
      }
      if (deps.myConnectionFetch && ctx.sessionToken) {
        try {
          const sent = await sendGmailAsUser(deps.myConnectionFetch, {
            sessionToken: ctx.sessionToken,
            to,
            subject,
            text,
            actionKey: `gmail-send:${ctx.idempotencyKey}`,
          });
          if (!sent.connected) {
            // No Studio connection either — name the owner failure
            // when there is one (lapsed vs. missing are different
            // fixes), instead of a bare "connect first".
            if (ownerFailure) return ownerFailed("gmail", ownerFailure);
            return { ok: false, error: "Connect Gmail in Studio first.", notConnected: true };
          }
          // connected (fresh send or a repeated "done") is a success;
          // a repeated send carries no new id.
          return finish(sent.id);
        } catch (error) {
          // A per-user send that threw (e.g. repeated "unknown" —
          // retry is safe) is a failure, never a success; name the
          // owner failure too when the fallback was reached because
          // the owner path broke. A 403 on this path gets the same
          // scope-specific wording as the owner path, aimed at
          // Studio instead of Foundable.
          const userFailure = error instanceof Error ? error.message : "The Studio Gmail connection could not be reached.";
          const explainedUserFailure = explainUserFailure("gmail", userFailure);
          return { ok: false, error: ownerFailure ? `${explainOwnerFailure("gmail", ownerFailure)} ${explainedUserFailure}` : explainedUserFailure };
        }
      }
      if (ownerFailure) return ownerFailed("gmail", ownerFailure);
      return { ok: false, error: "Connect Gmail in Studio first.", notConnected: true };
    }

    if (action.connector === "google_calendar") {
      const input: CalendarEventInput = {
        summary: asString(action.input.summary),
        description: asString(action.input.description) || undefined,
        startIso: asString(action.input.startIso),
        endIso: asString(action.input.endIso),
        attendeeEmail: asString(action.input.attendeeEmail) || undefined,
      };
      // Same rule as Gmail: a broken owner connection falls through
      // to the per-user connection — it never short-circuits the
      // create. "not-connected" means no event was attempted, so
      // nothing is recorded (R1).
      let ownerFailure: string | null = null;
      if (deps.connectionFetch) {
        try {
          const sent = await createCalendarEventAsOwner(deps.connectionFetch, input);
          if (sent.outcome === "sent") return finish(sent.id);
        } catch (error) {
          ownerFailure = error instanceof Error ? error.message : "The owner Google Calendar connection could not be reached.";
        }
      }
      if (deps.myConnectionFetch && ctx.sessionToken) {
        try {
          const created = await createCalendarEventAsUser(deps.myConnectionFetch, {
            sessionToken: ctx.sessionToken,
            actionKey: `calendar-event:${ctx.idempotencyKey}`,
            ...input,
          });
          if (!created.connected) {
            if (ownerFailure) return ownerFailed("google_calendar", ownerFailure);
            return { ok: false, error: "Connect Google Calendar in Studio first.", notConnected: true };
          }
          return finish(created.id);
        } catch (error) {
          const userFailure = error instanceof Error ? error.message : "The Studio Google Calendar connection could not be reached.";
          const explainedUserFailure = explainUserFailure("google_calendar", userFailure);
          return { ok: false, error: ownerFailure ? `${explainOwnerFailure("google_calendar", ownerFailure)} ${explainedUserFailure}` : explainedUserFailure };
        }
      }
      if (ownerFailure) return ownerFailed("google_calendar", ownerFailure);
      return { ok: false, error: "Connect Google Calendar in Studio first.", notConnected: true };
    }

    // slack — post_message.
    const text = asString(action.input.text);
    const channel = asString(action.input.channel) || undefined;
    if (deps.connectionFetch) {
      try {
        const sent = await postSlackViaConnection(deps.connectionFetch, { channel, text });
        if (sent.outcome === "sent") return finish(sent.id, "connection");
        // "not-connected": no Foundable Slack connection — fall
        // through to the webhook. A "sent" with no timestamp still
        // counts as sent: it went out, so it must not be posted a
        // second time through the webhook.
      } catch (error) {
        // A Foundable Slack connection that refuses (missing scope,
        // bad token) falls through to the webhook — a stored webhook
        // is the supported path, not an error. But the webhook is
        // pinned to the channel chosen at creation, which may not be
        // the channel the caller asked for, so the fallback is logged
        // and named in the result (via) instead of silently switching
        // channels behind the caller's back (R40).
        console.log(JSON.stringify({
          event: "forge-slack-fallback-to-webhook",
          reason: error instanceof Error ? error.message : "Slack connection refused the post",
          ...(channel ? { requestedChannel: channel } : {}),
        }));
      }
    }
    if (deps.db) {
      // A missing connections table is a migration problem, not a
      // missing connection: answer 503-shaped (migrationPending) with
      // the plain migration message — never 409 "Connect Slack
      // first", which would send the owner in a paste-the-webhook
      // loop while every save 502s for the same reason.
      let stored;
      try {
        stored = await readSlackWebhook(deps.db, ctx.ownerUserId);
      } catch (error) {
        if (error instanceof MissingTableError) {
          return { ok: false, error: CONNECTIONS_MIGRATION_MESSAGE, migrationPending: true };
        }
        throw error;
      }
      if (!stored) {
        return { ok: false, error: "Connect Slack in Studio first.", notConnected: true };
      }
      const fetchFn = deps.fetchFn ?? (globalThis.fetch as unknown as SlackFetch);
      const ts = await postSlackWebhook(fetchFn, stored.webhookUrl, { channel, text });
      await markSlackWebhookVerified(deps.db, ctx.ownerUserId, deps.now);
      return finish(ts, "webhook");
    }
    return { ok: false, error: "Connect Slack in Studio first.", notConnected: true };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : "The connector could not be reached right now." };
  }
}


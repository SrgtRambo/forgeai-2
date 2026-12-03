// Shared connector dispatcher — the contract other agents consume.
// DO NOT change this contract without coordinating with the Studio UI
// agent and the generator agent:
//
//   dispatchConnectorAction(action, ctx, deps?)
//   action = { connector: "gmail" | "google_calendar" | "slack",
//              action: "send_email" | "create_event" | "post_message",
//              input: Record<string, unknown> }
//   ctx    = { ownerUserId: string, sessionToken?: string, idempotencyKey: string }
//   → Promise<{ ok: true, providerId?: string }
//            | { ok: false, error: string, notConnected?: boolean }>
//
// Input shapes:
//   send_email   { to, subject, text }
//   create_event { summary, description?, startIso, endIso, attendeeEmail? }
//   post_message { channel?, text }
//
// Routing per action:
//   gmail / google_calendar — owner-level connectionFetch first
//   (cloud-runnable, no user session); when the owner connection is
//   absent and a sessionToken is present, the signed-in owner's own
//   connection via myConnectionFetch, with an actionKey so a retry
//   sends once. Slack — a Foundable Slack connection first
//   (chat.postMessage); otherwise the stored incoming webhook.
//   Tokens are never returned: only a provider id (message/event/ts)
//   comes back, or an error string.
//
// Idempotency: ctx.idempotencyKey is the caller's dedupe key (one per
// logical send, e.g. `reply:<submission-id>`). The interactive path
// passes it as the kit actionKey. The owner path cannot — the kit's
// connectionFetch takes no actionKey — so when deps.db is given, the
// dispatcher records the key with the provider id in
// forge_connector_idempotency AFTER a successful send, and a repeat
// of the same key returns the recorded provider id without calling
// the provider again. (A failed send records nothing, so a retry can
// succeed. Two concurrent sends with the same key can both go
// through — the table dedupes retries, not races.) Without a db
// there is no durable dedupe on the owner path; the routes always
// pass one.

import { createCalendarEventAsOwner, createCalendarEventAsUser, validateCalendarEventInput, type CalendarEventInput } from "./google-calendar";
import { isValidEmailAddress, sendGmailAsOwner, sendGmailAsUser, type OwnerConnectionFetch, type PersonConnectionFetch } from "./gmail";
import { markSlackWebhookVerified, postSlackViaConnection, postSlackWebhook, readSlackWebhook, type SlackFetch } from "./slack";
import type { ConnectorsDb } from "./db";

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
  | { ok: true; providerId?: string }
  | { ok: false; error: string; notConnected?: boolean };

export const IDEMPOTENCY_TABLE = "forge_connector_idempotency";

const CONNECTOR_ACTIONS: Record<DispatchConnector, DispatchActionName> = {
  gmail: "send_email",
  google_calendar: "create_event",
  slack: "post_message",
};

const asString = (value: unknown): string => (typeof value === "string" ? value : "");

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
  // without touching the provider again.
  if (deps.db) {
    const recorded = await findRecorded(deps.db, ctx.ownerUserId, ctx.idempotencyKey);
    if (recorded !== undefined) {
      return { ok: true, ...(recorded ? { providerId: recorded } : {}) };
    }
  }
  const finish = async (providerId: string | null): Promise<DispatchResult> => {
    if (deps.db) {
      await recordSent(deps.db, {
        ownerUserId: ctx.ownerUserId,
        idempotencyKey: ctx.idempotencyKey,
        connector: action.connector,
        action: action.action,
        providerId,
      });
    }
    return { ok: true, ...(providerId ? { providerId } : {}) };
  };

  try {
    if (action.connector === "gmail") {
      const to = asString(action.input.to);
      const subject = asString(action.input.subject);
      const text = asString(action.input.text);
      if (deps.connectionFetch) {
        const id = await sendGmailAsOwner(deps.connectionFetch, { to, subject, text });
        if (id !== null || (await ownerConnected(deps, "gmail"))) return finish(id);
        // Owner fetch answered null AND the probe says not connected:
        // fall through to the interactive path below.
      }
      if (deps.myConnectionFetch && ctx.sessionToken) {
        const sent = await sendGmailAsUser(deps.myConnectionFetch, {
          sessionToken: ctx.sessionToken,
          to,
          subject,
          text,
          actionKey: `gmail-send:${ctx.idempotencyKey}`,
        });
        if (!sent.connected) {
          return { ok: false, error: "Connect Gmail in Studio first.", notConnected: true };
        }
        // connected (fresh send or a repeated "done") is a success;
        // a repeated send carries no new id.
        return finish(sent.id);
      }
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
      if (deps.connectionFetch) {
        const id = await createCalendarEventAsOwner(deps.connectionFetch, input);
        if (id !== null || (await ownerConnected(deps, "google_calendar"))) return finish(id);
      }
      if (deps.myConnectionFetch && ctx.sessionToken) {
        const created = await createCalendarEventAsUser(deps.myConnectionFetch, {
          sessionToken: ctx.sessionToken,
          actionKey: `calendar-event:${ctx.idempotencyKey}`,
          ...input,
        });
        if (!created.connected) {
          return { ok: false, error: "Connect Google Calendar in Studio first.", notConnected: true };
        }
        return finish(created.id);
      }
      return { ok: false, error: "Connect Google Calendar in Studio first.", notConnected: true };
    }

    // slack — post_message.
    const text = asString(action.input.text);
    const channel = asString(action.input.channel) || undefined;
    if (deps.connectionFetch) {
      try {
        const id = await postSlackViaConnection(deps.connectionFetch, { channel, text });
        if (id !== null) return finish(id);
        // Null = no Foundable Slack connection: fall through to webhook.
      } catch {
        // A Foundable Slack connection that refuses (missing scope,
        // bad token) falls through to the webhook — a stored webhook
        // is the supported path, not an error.
      }
    }
    if (deps.db) {
      const stored = await readSlackWebhook(deps.db, ctx.ownerUserId);
      if (!stored) {
        return { ok: false, error: "Connect Slack in Studio first.", notConnected: true };
      }
      const fetchFn = deps.fetchFn ?? (globalThis.fetch as unknown as SlackFetch);
      const ts = await postSlackWebhook(fetchFn, stored.webhookUrl, { channel, text });
      await markSlackWebhookVerified(deps.db, ctx.ownerUserId, deps.now);
      return finish(ts);
    }
    return { ok: false, error: "Connect Slack in Studio first.", notConnected: true };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : "The connector could not be reached right now." };
  }
}

/**
 * Distinguish "the provider answered" from "no connection": the
 * owner adapters return null for both a sent mail with no id and a
 * missing connection, so the dispatcher re-probes with a cheap read.
 * Only used to decide whether a null send means success-without-id
 * or not-connected. A probe failure is treated as "connected" here —
 * the send already happened, and failing it would lie about that.
 */
async function ownerConnected(deps: DispatchDeps, provider: "gmail" | "google_calendar"): Promise<boolean> {
  if (!deps.connectionFetch) return false;
  try {
    const url =
      provider === "gmail"
        ? "https://gmail.googleapis.com/gmail/v1/users/me/profile"
        : "https://www.googleapis.com/calendar/v3/users/me/calendarList";
    const answer = await deps.connectionFetch(provider, url);
    return answer !== null;
  } catch {
    return true;
  }
}

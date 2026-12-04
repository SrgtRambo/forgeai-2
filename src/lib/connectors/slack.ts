// Slack adapter (connectors layer).
//
// Slack ships webhook-FIRST, not OAuth-first:
//  - The owner pastes an incoming-webhook URL in Studio; it is stored
//    server-side in forge_connection_secrets and NEVER returned to the
//    browser or logged. Posting goes through that stored URL.
//  - A Foundable Slack connection (Build → Tools → Integrations), if
//    one is present, is probed for auth.test / chat.postMessage and
//    preferred when it works — but nothing assumes it exists.
//  - Full Slack OAuth (chat:write via a bot token, channels, users)
//    is NOT built here; if a feature needs more than webhook posting,
//    that is the documented next step (see SETUP.md).
//
// A stored webhook is only "connected" once a real post through it
// has succeeded (verified_at). A saved-but-never-used webhook reports
// as not connected with an honest message — never a fake connected.

import type { OwnerConnectionFetch, OwnerSendResult, PersonConnectionFetch } from "./gmail";
import type { ConnectorsDb } from "./db";
import { isMissingTableError, MissingTableError } from "../db-errors";

/** Slack auth.test endpoint, used to probe a Foundable Slack connection. */
export const SLACK_AUTH_TEST_URL = "https://slack.com/api/auth.test";

/** Slack chat.postMessage endpoint, used when a Foundable Slack
 *  connection is present. */
export const SLACK_CHAT_POST_URL = "https://slack.com/api/chat.postMessage";

export const SLACK_SECRET_CONNECTOR = "slack";
export const SLACK_WEBHOOK_SECRET_NAME = "webhook_url";
export const CONNECTION_SECRETS_TABLE = "forge_connection_secrets";

/**
 * A Slack incoming-webhook (or workflow) URL. Only hooks.slack.com
 * URLs are accepted — a webhook URL pasted from anywhere else is
 * rejected rather than stored.
 */
export function isValidSlackWebhookUrl(value: string): boolean {
  try {
    const url = new URL(value.trim());
    return (
      url.protocol === "https:" &&
      url.hostname === "hooks.slack.com" &&
      (url.pathname.startsWith("/services/") || url.pathname.startsWith("/triggers/"))
    );
  } catch {
    return false;
  }
}

/** The webhook payload for one message. Pure, so tests can check it. */
export function buildSlackWebhookBody(args: { channel?: string; text: string }): Record<string, unknown> {
  const body: Record<string, unknown> = { text: args.text };
  if (args.channel) body.channel = args.channel;
  return body;
}

export type SlackFetch = (
  url: string,
  init: { method: string; headers?: Record<string, string>; body?: string },
) => Promise<{ ok: boolean; status: number; json(): Promise<unknown>; text(): Promise<string> }>;

/**
 * Post one message through a Slack incoming webhook URL.
 * Returns the Slack timestamp on success; throws on any failure
 * (Slack answers ok:false with an error string, or an HTTP error).
 */
export async function postSlackWebhook(
  fetchFn: SlackFetch,
  webhookUrl: string,
  args: { channel?: string; text: string },
): Promise<string | null> {
  const response = await fetchFn(webhookUrl, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(buildSlackWebhookBody(args)),
  });
  if (!response.ok) throw new Error(`Slack webhook post failed (HTTP ${response.status}).`);
  const body = await response.json().catch(() => null);
  if ((body as { ok?: unknown } | null)?.ok !== true) {
    const error = (body as { error?: unknown } | null)?.error;
    throw new Error(`Slack webhook post failed (${typeof error === "string" && error ? error : "unknown error"}).`);
  }
  const ts = (body as { ts?: unknown } | null)?.ts;
  return typeof ts === "string" && ts ? ts : null;
}

/**
 * Post one message via a Foundable Slack connection (chat.postMessage).
 * Returns { outcome: "sent", id } on success (id null when Slack
 * answered without a timestamp), { outcome: "not-connected" } where
 * no Foundable Slack connection exists (no post was attempted), and
 * throws where Slack refuses it (e.g. the connection lacks the
 * chat:write scope — the caller falls back to the webhook path).
 * The tri-state is deliberate — see OwnerSendResult in gmail.ts: a
 * bare null cannot tell "posted without a timestamp" from "no
 * connection", and the dispatcher must never post the same message
 * a second time through the webhook after a connection post that
 * already went out.
 */
export async function postSlackViaConnection(
  connectionFetch: OwnerConnectionFetch,
  args: { channel?: string; text: string },
): Promise<OwnerSendResult> {
  const answer = await connectionFetch("slack", SLACK_CHAT_POST_URL, {
    method: "POST",
    body: buildSlackWebhookBody(args),
  });
  if (answer === null) return { outcome: "not-connected" };
  if (!answer.ok) throw new Error(`Slack post failed (HTTP ${answer.status}).`);
  const body = await answer.json().catch(() => null);
  if ((body as { ok?: unknown } | null)?.ok !== true) {
    const error = (body as { error?: unknown } | null)?.error;
    throw new Error(`Slack post failed (${typeof error === "string" && error ? error : "unknown error"}).`);
  }
  const ts = (body as { ts?: unknown } | null)?.ts;
  return { outcome: "sent", id: typeof ts === "string" && ts ? ts : null };
}

/**
 * Probe a Foundable Slack connection with auth.test. Returns the
 * team/user label, null where no connection exists, and throws where
 * Slack refuses the call (bad token, missing scope). A broken owner
 * connection falls through to the per-user connection before any
 * conclusion is drawn — the owner failure is only reported when the
 * per-user path yields nothing either.
 */
export async function probeSlackConnection(
  fetchers: { connectionFetch?: OwnerConnectionFetch; myConnectionFetch?: PersonConnectionFetch; sessionToken?: string },
): Promise<{ team?: string; user?: string } | null> {
  const read = async (answer: Awaited<ReturnType<OwnerConnectionFetch>>): Promise<{ team?: string; user?: string } | null> => {
    if (answer === null) return null;
    if (!answer.ok) throw new Error(`Slack auth.test failed (HTTP ${answer.status}).`);
    const body = await answer.json().catch(() => null);
    if ((body as { ok?: unknown } | null)?.ok !== true) {
      const error = (body as { error?: unknown } | null)?.error;
      throw new Error(`Slack auth.test failed (${typeof error === "string" && error ? error : "unknown error"}).`);
    }
    const team = (body as { team?: unknown } | null)?.team;
    const user = (body as { user?: unknown } | null)?.user;
    return {
      ...(typeof team === "string" && team ? { team } : {}),
      ...(typeof user === "string" && user ? { user } : {}),
    };
  };
  let ownerError: Error | null = null;
  if (fetchers.connectionFetch) {
    try {
      const found = await read(await fetchers.connectionFetch("slack", SLACK_AUTH_TEST_URL));
      if (found) return found;
    } catch (error) {
      ownerError = error instanceof Error ? error : new Error("Slack auth.test failed.");
    }
  }
  if (fetchers.myConnectionFetch && fetchers.sessionToken) {
    const found = await read(await fetchers.myConnectionFetch(fetchers.sessionToken, "slack", SLACK_AUTH_TEST_URL));
    if (found) return found;
    if (ownerError) throw ownerError;
    return null;
  }
  if (ownerError) throw ownerError;
  return null;
}

export interface SlackWebhookRecord {
  webhookUrl: string;
  /** Set only once a real post through this URL has succeeded. */
  verifiedAt: string | null;
}

/**
 * Read the owner's stored Slack webhook URL (server-side only).
 * Returns null where none is stored. The URL is returned only to
 * server code — no handler ever sends it to the browser. A missing
 * connections table is NOT swallowed into null: it throws a typed
 * MissingTableError, so the caller can say the migration is missing
 * instead of misdiagnosing "not connected". Any other DB error
 * still answers null (no row, no connection).
 */
export async function readSlackWebhook(db: ConnectorsDb, ownerUserId: string): Promise<SlackWebhookRecord | null> {
  const { data, error } = await db
    .from(CONNECTION_SECRETS_TABLE)
    .select("secret_value, verified_at")
    .eq("owner_id", ownerUserId)
    .eq("connector", SLACK_SECRET_CONNECTOR)
    .eq("secret_name", SLACK_WEBHOOK_SECRET_NAME)
    .maybeSingle();
  if (error) {
    if (isMissingTableError(error)) throw new MissingTableError(CONNECTION_SECRETS_TABLE);
    return null;
  }
  if (!data) return null;
  const row = data as { secret_value?: unknown; verified_at?: unknown };
  if (typeof row.secret_value !== "string" || !row.secret_value) return null;
  return {
    webhookUrl: row.secret_value,
    verifiedAt: typeof row.verified_at === "string" ? row.verified_at : null,
  };
}

/** Save (or replace) the owner's Slack webhook URL. A replaced URL
 *  starts unverified — verified_at is cleared until a real post
 *  through the new URL succeeds. */
export async function saveSlackWebhook(
  db: ConnectorsDb,
  ownerUserId: string,
  webhookUrl: string,
  now: () => Date = () => new Date(),
): Promise<void> {
  const { error } = await db
    .from(CONNECTION_SECRETS_TABLE)
    .upsert(
      {
        owner_id: ownerUserId,
        connector: SLACK_SECRET_CONNECTOR,
        secret_name: SLACK_WEBHOOK_SECRET_NAME,
        secret_value: webhookUrl,
        verified_at: null,
        updated_at: now().toISOString(),
      },
      { onConflict: "owner_id,connector,secret_name" },
    );
  if (error) {
    if (isMissingTableError(error)) throw new MissingTableError(CONNECTION_SECRETS_TABLE);
    throw new Error("The Slack webhook could not be saved right now.");
  }
}

/** Delete the owner's stored Slack webhook URL. */
export async function deleteSlackWebhook(db: ConnectorsDb, ownerUserId: string): Promise<void> {
  const { error } = await db
    .from(CONNECTION_SECRETS_TABLE)
    .delete()
    .eq("owner_id", ownerUserId)
    .eq("connector", SLACK_SECRET_CONNECTOR)
    .eq("secret_name", SLACK_WEBHOOK_SECRET_NAME);
  if (error) {
    if (isMissingTableError(error)) throw new MissingTableError(CONNECTION_SECRETS_TABLE);
    throw new Error("The Slack webhook could not be removed right now.");
  }
}

/** Mark the owner's Slack webhook verified after a real post succeeds. */
export async function markSlackWebhookVerified(
  db: ConnectorsDb,
  ownerUserId: string,
  now: () => Date = () => new Date(),
): Promise<void> {
  try {
    await db
      .from(CONNECTION_SECRETS_TABLE)
      .update({ verified_at: now().toISOString(), updated_at: now().toISOString() })
      .eq("owner_id", ownerUserId)
      .eq("connector", SLACK_SECRET_CONNECTOR)
      .eq("secret_name", SLACK_WEBHOOK_SECRET_NAME);
  } catch {
    // Verification bookkeeping must never fail a post that already
    // went through — the next status check just reports unverified.
  }
}

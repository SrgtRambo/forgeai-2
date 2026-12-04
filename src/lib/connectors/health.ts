// Health checks that actually call the provider (connectors layer).
//
// Every check reads live from the provider — Gmail profile, Calendar
// calendarList, Slack auth.test — and returns an honest
// connected / not-connected answer with an account label and a plain
// message. Nothing here ever reports "connected" from configuration
// alone: a stored Slack webhook that has never carried a real post
// reports not-connected until one succeeds (verified_at).
//
// Probe order is owner connection first, then the signed-in owner's
// own connection (myConnectionFetch) when a session token is given.
// A broken owner connection falls through to the per-user connection
// (and, for Slack, to the stored webhook) before any conclusion is
// drawn. A null answer on both paths means "not connected"; a
// provider failure (non-2xx, bad payload) is reported as
// not-connected WITH the failure as the message, never thrown — the
// status endpoint must answer for every connector even when one
// provider is down.

import { readCalendarList } from "./google-calendar";
import { readGmailProfile, type OwnerConnectionFetch, type PersonConnectionFetch } from "./gmail";
import { probeSlackConnection, readSlackWebhook } from "./slack";
import type { ConnectorsDb } from "./db";
import { CONNECTIONS_MIGRATION_MESSAGE, MissingTableError } from "../db-errors";

export interface ConnectorHealth {
  connected: boolean;
  account?: string;
  message: string;
  /**
   * Slack only: whether the owner has a webhook URL saved in Studio,
   * whatever the connection state is. The panel needs this to tell a
   * saved webhook (removable here) apart from a Foundable connection
   * (removable only in Foundable) — the two must never be confused.
   */
  webhookSaved?: boolean;
  /**
   * Google Workspace only: true when exactly one of Gmail / Calendar
   * is connected. The badge says "Partially connected" then — one
   * half connected is not "Connected".
   */
  partial?: boolean;
  /**
   * Google Workspace only: per-half connection state, so the panel's
   * Gmail / Calendar rows can share one source of truth with the
   * combined Workspace row instead of reading a second one (R38).
   */
  gmailConnected?: boolean;
  calendarConnected?: boolean;
  /**
   * Slack only: the machine-readable state — "connected", a webhook
   * "saved_unverified" (saved but no real post through it yet), or
   * "not_connected". Readers must use this, never the wording of the
   * message (R39).
   */
  slackState?: "connected" | "saved_unverified" | "not_connected";
}

export interface HealthFetchers {
  connectionFetch?: OwnerConnectionFetch;
  myConnectionFetch?: PersonConnectionFetch;
  /** The signed-in owner's session token (enables the per-user fallback). */
  sessionToken?: string;
  /** Needed only for the Slack webhook fallback. */
  db?: ConnectorsDb;
  /** Needed only for the Slack webhook fallback. */
  ownerUserId?: string;
}

const notConnected = (message: string): ConnectorHealth => ({ connected: false, message });

/** Gmail health: GET users/me/profile. Account label is the address. */
export async function checkGmailHealth(fetchers: HealthFetchers): Promise<ConnectorHealth> {
  try {
    const profile = await readGmailProfile(fetchers);
    if (!profile) return notConnected("Gmail is not connected. Connect it in Foundable under Build → Tools → Integrations, or in Studio.");
    return { connected: true, account: profile.emailAddress, message: `Gmail connected as ${profile.emailAddress}.` };
  } catch (error) {
    return notConnected(
      `Gmail could not be checked right now (${error instanceof Error ? error.message : "unknown error"}).`,
    );
  }
}

/** Google Calendar health: GET users/me/calendarList. */
export async function checkCalendarHealth(fetchers: HealthFetchers): Promise<ConnectorHealth> {
  try {
    const list = await readCalendarList(fetchers);
    if (!list) return notConnected("Google Calendar is not connected. Connect it in Foundable under Build → Tools → Integrations, or in Studio.");
    return { connected: true, account: list.account, message: `Google Calendar connected (${list.account}).` };
  } catch (error) {
    return notConnected(
      `Google Calendar could not be checked right now (${error instanceof Error ? error.message : "unknown error"}).`,
    );
  }
}

/**
 * Slack health: auth.test on a Foundable Slack connection first;
 * otherwise the stored incoming webhook — connected only once a real
 * post through it has succeeded (verified_at). A stored-but-unverified
 * webhook is honest about it: not connected yet, with the next step.
 * A refusing Foundable connection falls through to the webhook
 * branch below — it never hides a stored webhook that works.
 */
export async function checkSlackHealth(fetchers: HealthFetchers): Promise<ConnectorHealth> {
  // Whether a webhook URL is saved is a fact of its own, independent
  // of which path is connected — read it first so every answer below
  // can carry it, even when the Foundable probe succeeds. A missing
  // connections table is remembered, not swallowed: the webhook
  // state is genuinely unknown then, and the answer below names the
  // migration instead of blaming the probe or the connection.
  let webhookSaved: boolean | undefined;
  let stored: Awaited<ReturnType<typeof readSlackWebhook>> = null;
  let storedReadFailed = false;
  let storedReadMissingTable = false;
  if (fetchers.db && fetchers.ownerUserId) {
    try {
      stored = await readSlackWebhook(fetchers.db, fetchers.ownerUserId);
      webhookSaved = stored !== null;
    } catch (error) {
      if (error instanceof MissingTableError) storedReadMissingTable = true;
      else storedReadFailed = true;
    }
  }
  const withSaved = (h: ConnectorHealth): ConnectorHealth => {
    // Machine-readable Slack state (R39): connected, a webhook saved
    // but not yet verified by a real post, or not connected. Derived
    // from the facts, never from the message wording.
    const slackState: ConnectorHealth["slackState"] = h.connected
      ? "connected"
      : stored && !stored.verifiedAt
        ? "saved_unverified"
        : "not_connected";
    return {
      ...h,
      slackState,
      ...(webhookSaved === undefined ? {} : { webhookSaved }),
    };
  };

  let probeError: Error | null = null;
  try {
    const probed = await probeSlackConnection(fetchers);
    if (probed) {
      const account = [probed.team, probed.user].filter(Boolean).join(" · ") || "Slack";
      return withSaved({ connected: true, account, message: `Slack connected (${account}).` });
    }
  } catch (error) {
    probeError = error instanceof Error ? error : new Error("unknown error");
  }
  if (fetchers.db && fetchers.ownerUserId) {
    if (storedReadMissingTable) {
      // The probe did not connect, and the webhook store cannot even
      // be read — the honest answer names the migration, not the
      // probe error and not "not connected".
      return withSaved(notConnected(CONNECTIONS_MIGRATION_MESSAGE));
    }
    if (storedReadFailed) {
      return withSaved(notConnected("Slack could not be checked right now (the saved webhook could not be read)."));
    }
    if (!stored) {
      // No webhook to fall back to — the probe failure is the honest
      // answer, not "not connected".
      if (probeError) return withSaved(notConnected(`Slack could not be checked right now (${probeError.message}).`));
      return withSaved(notConnected("Slack is not connected. Paste an incoming-webhook URL in Studio, or connect Slack in Foundable."));
    }
    if (!stored.verifiedAt) {
      return withSaved(notConnected("Slack webhook saved but not verified yet — send a test message to verify it."));
    }
    return withSaved({ connected: true, account: "Incoming webhook", message: "Slack connected via incoming webhook (verified by a real post)." });
  }
  if (probeError) return withSaved(notConnected(`Slack could not be checked right now (${probeError.message}).`));
  return withSaved(notConnected("Slack is not connected. Paste an incoming-webhook URL in Studio, or connect Slack in Foundable."));
}

/**
 * The full connector state machine in one place: connect → healthy →
 * disconnect → not-connected. "Disconnect" here is just the absence
 * of a live connection — the checks above read the provider each
 * time, so a revoked connection flips to not-connected on the next
 * check with no stored state to clean up. (The Slack webhook row is
 * the one stored credential: deleting it is disconnect.)
 */
export async function checkConnectorHealth(
  id: "gmail" | "google_calendar" | "slack",
  fetchers: HealthFetchers,
): Promise<ConnectorHealth> {
  if (id === "gmail") return checkGmailHealth(fetchers);
  if (id === "google_calendar") return checkCalendarHealth(fetchers);
  return checkSlackHealth(fetchers);
}

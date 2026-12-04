// Owner-level Gmail adapter (connectors layer).
//
// Two paths, same send:
//  - Owner path: connectionFetch("gmail", ...) — Foundable holds the
//    owner's Gmail tokens; cloud-runnable, no user session needed.
//    The kit's connectionFetch takes NO actionKey, so idempotency on
//    this path is the dispatcher's durable idempotency table, not the
//    provider call (see dispatch.ts).
//  - Interactive path: myConnectionFetch with the signed-in owner's
//    session — the same path site-inbox-reply.server.ts uses — which
//    DOES take an actionKey, so a retry sends one mail, not two.
//
// Tokens are never returned to the browser: these functions run
// server-side only and answer only a message id / success flag.

import type { ConnectionAnswer } from "../connections.server";

/** Gmail send endpoint (the owner's own account). Same endpoint the
 *  inbox reply uses; kept here as the connectors layer's copy. */
export const GMAIL_SEND_URL =
  "https://gmail.googleapis.com/gmail/v1/users/me/messages/send";

/** Gmail profile endpoint, used by the health check. */
export const GMAIL_PROFILE_URL =
  "https://gmail.googleapis.com/gmail/v1/users/me/profile";

export const MAX_EMAIL_TEXT_LENGTH = 2000;

function base64url(bytes: Uint8Array): string {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/u, "");
}

/**
 * The base64url RFC 822 message for one plain-text mail.
 * Pure, so tests can decode the exact message without sending
 * anything. Generalizes buildReplyRaw in site-inbox-reply.server.ts
 * (which fixes the subject to `Re: Your message to <business>`) to
 * an arbitrary subject.
 */
export function buildEmailRaw(args: {
  to: string;
  subject: string;
  text: string;
}): string {
  const message = [
    `To: ${args.to}`,
    `Subject: ${args.subject}`,
    `Content-Type: text/plain; charset="UTF-8"`,
    "",
    args.text,
  ].join("\r\n");
  return base64url(new TextEncoder().encode(message));
}

/** The smallest slice of the kit's connectionFetch these adapters use. */
export type OwnerConnectionFetch = (
  provider: string,
  address: string,
  init?: { method?: string; query?: Record<string, string | number | boolean | (string | number | boolean)[]>; body?: unknown },
) => Promise<ConnectionAnswer | null>;

/** The smallest slice of the kit's myConnectionFetch these adapters use. */
export type PersonConnectionFetch = (
  person: string,
  app: string,
  address: string,
  init?: { method?: string; body?: unknown; actionKey?: string },
) => Promise<ConnectionAnswer | null>;

export function isValidEmailAddress(value: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.trim());
}

/**
 * What an owner-level send did. The kit's connectionFetch answers
 * null for both "no connection" and (in principle) an unreachable
 * provider, so the adapter says explicitly which it was: a null
 * answer means no send was attempted; a non-null ok answer means
 * the mail went out (the id is null only when Gmail answered
 * without one). Callers must never treat "not-connected" as a
 * success — the old code re-probed the connection afterwards and
 * treated a probe failure as success, which recorded a send that
 * never happened and poisoned the idempotency key.
 */
export type OwnerSendResult =
  | { outcome: "sent"; id: string | null }
  | { outcome: "not-connected" };

/**
 * Send one mail as the OWNER's Gmail via Foundable's owner connection.
 * Returns { outcome: "sent", id } on success (id null when Gmail
 * answered without one), { outcome: "not-connected" } where the owner
 * has not connected Gmail (or Foundable cannot be reached — no send
 * was attempted), and throws where Foundable refuses the call as sent
 * or the provider fails.
 */
export async function sendGmailAsOwner(
  connectionFetch: OwnerConnectionFetch,
  args: { to: string; subject: string; text: string },
): Promise<OwnerSendResult> {
  const answer = await connectionFetch("gmail", GMAIL_SEND_URL, {
    method: "POST",
    body: { raw: buildEmailRaw(args) },
  });
  if (answer === null) return { outcome: "not-connected" };
  if (!answer.ok) throw new Error(`Gmail send failed (HTTP ${answer.status}).`);
  const body = await answer.json().catch(() => null);
  const id = (body as { id?: unknown } | null)?.id;
  return { outcome: "sent", id: typeof id === "string" && id ? id : null };
}

/**
 * What a per-user send did. `connected: false` is the only
 * not-connected case; `repeated: true` means the actionKey's first
 * call already sent it (success, no new id to report).
 */
export type UserSendResult =
  | { connected: true; repeated: boolean; id: string | null }
  | { connected: false };

/**
 * Send one mail as the signed-in owner's own Gmail connection, with
 * an actionKey so a retry or double-click sends one mail, not two.
 * A repeated "done" answer is a success with a null id (json() is
 * null on a repeated answer); a repeated "unknown" answer throws,
 * since the first send's outcome is unknown and the caller should
 * retry — the actionKey makes the retry safe.
 */
export async function sendGmailAsUser(
  myConnectionFetch: PersonConnectionFetch,
  args: { sessionToken: string; to: string; subject: string; text: string; actionKey: string },
): Promise<UserSendResult> {
  const answer = await myConnectionFetch(args.sessionToken, "gmail", GMAIL_SEND_URL, {
    method: "POST",
    body: { raw: buildEmailRaw({ to: args.to, subject: args.subject, text: args.text }) },
    actionKey: args.actionKey,
  });
  if (answer === null) return { connected: false };
  if (answer.repeated === "done") return { connected: true, repeated: true, id: null };
  if (answer.repeated === "unknown") {
    throw new Error("Gmail send outcome unknown — retry is safe, it will not send twice.");
  }
  if (!answer.ok) throw new Error(`Gmail send failed (HTTP ${answer.status}).`);
  const body = await answer.json().catch(() => null);
  const id = (body as { id?: unknown } | null)?.id;
  return { connected: true, repeated: false, id: typeof id === "string" && id ? id : null };
}

/** Read the Gmail profile (email address) for the health check. A
 *  broken owner connection (lapsed token, bad scope) falls through
 *  to the per-user connection before any conclusion is drawn — the
 *  owner failure is only reported when the per-user path yields
 *  nothing either, so a working Studio connection still reads
 *  healthy. */
export async function readGmailProfile(
  fetchers: { connectionFetch?: OwnerConnectionFetch; myConnectionFetch?: PersonConnectionFetch; sessionToken?: string },
): Promise<{ emailAddress: string } | null> {
  let ownerError: Error | null = null;
  if (fetchers.connectionFetch) {
    try {
      const answer = await fetchers.connectionFetch("gmail", GMAIL_PROFILE_URL);
      if (answer !== null) {
        if (!answer.ok) throw new Error(`Gmail profile read failed (HTTP ${answer.status}).`);
        const body = await answer.json().catch(() => null);
        const email = (body as { emailAddress?: unknown } | null)?.emailAddress;
        if (typeof email === "string" && email) return { emailAddress: email };
        throw new Error("Gmail answered without an email address.");
      }
    } catch (error) {
      ownerError = error instanceof Error ? error : new Error("Gmail profile read failed.");
    }
  }
  if (fetchers.myConnectionFetch && fetchers.sessionToken) {
    const answer = await fetchers.myConnectionFetch(fetchers.sessionToken, "gmail", GMAIL_PROFILE_URL);
    if (answer === null) {
      // No per-user connection either — the owner failure is the
      // honest answer, not "not connected".
      if (ownerError) throw ownerError;
      return null;
    }
    if (!answer.ok) throw new Error(`Gmail profile read failed (HTTP ${answer.status}).`);
    const body = await answer.json().catch(() => null);
    const email = (body as { emailAddress?: unknown } | null)?.emailAddress;
    if (typeof email === "string" && email) return { emailAddress: email };
    throw new Error("Gmail answered without an email address.");
  }
  if (ownerError) throw ownerError;
  return null;
}

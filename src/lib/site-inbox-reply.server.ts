// Server handler for replying to an inbox submission via the owner's
// Gmail (connectors plan §4.3). Handler factory takes its dependencies
// (a Supabase client, an authenticate function, the kit's
// myConnectionFetch) so tests can inject fakes — serverBackend() and
// the real myConnectionFetch are never hard-coded inside the handler
// logic. The thin TanStack route in src/routes/api/site/inbox/reply.ts
// wires the real ones.
//
// Per-person connection: the reply sends as the OWNER'S Gmail (the
// signed-in session is present, so the per-person connection can act
// as them). There is no threadId: a submission came from a web form,
// not from an email thread, so there is no thread to join — the reply
// is a fresh message to the visitor's address.
//
// No `replied` status exists: the status CHECK on
// forge_site_submissions allows only new/read/archived and the
// migration runner refuses CHECK changes, so a sent reply marks the
// submission `read` and records the Gmail message id in the
// submission `payload` jsonb ({ reply: { gmailMessageId, repliedAt } }),
// which the inbox GET surfaces as `replied: true`.
import { stripTags } from "./site-submissions";
import type { CalendarConnectionFetch } from "./site-availability.server";
import type { SubmissionsDb } from "./site-submissions.server";

/** Gmail send endpoint (the owner's own account, via myConnectionFetch). */
export const GMAIL_SEND_URL =
  "https://gmail.googleapis.com/gmail/v1/users/me/messages/send";

/** Reply text is capped like a submission message (1–2000 chars). */
export const MAX_REPLY_LENGTH = 2000;

export interface InboxReplyHandlerDeps {
  db: SubmissionsDb;
  /** The signed-in user's id for a bearer token, or null. */
  authenticate?: (token: string) => Promise<string | null>;
  /** The kit's myConnectionFetch (dynamic import in the real route).
   *  Tests inject a stub — never a real Google call. */
  myConnectionFetch?: CalendarConnectionFetch;
  now?: () => Date;
}

const json = (status: number, body: Record<string, unknown>) =>
  Response.json(body, { status });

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

function base64url(bytes: Uint8Array): string {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/u, "");
}

/**
 * The base64url RFC 822 message for one reply: plain text only for
 * v1, To the visitor, Subject `Re: Your message to <business name>`.
 * No threadId — form submissions arrive with no email thread to join.
 * Pure, so tests can decode the exact message without sending anything.
 */
export function buildReplyRaw(args: {
  to: string;
  businessName: string;
  text: string;
}): string {
  const message = [
    `To: ${args.to}`,
    `Subject: Re: Your message to ${args.businessName}`,
    `Content-Type: text/plain; charset="UTF-8"`,
    "",
    args.text,
  ].join("\r\n");
  return base64url(new TextEncoder().encode(message));
}

/**
 * POST /api/site/inbox/reply { submissionId, text } — owner only.
 * Sends the reply as the owner's Gmail (their signed-in session is
 * present, so the per-person connection can act as them).
 * actionKey "reply:<submission-id>" makes a retry or a double-click
 * send one mail, not two. Not connected → 409 with a plain message;
 * a Gmail failure → 502 and the submission is left untouched; success
 * → the submission is marked read, the Gmail message id is stored in
 * payload ({ reply: { gmailMessageId, repliedAt } }, merged with any
 * existing payload keys), and the answer is
 * { replied: true, messageId }. Unknown submission and not-the-owner
 * both 404. A repeated "done" answer (the first call with this
 * actionKey already sent it) is a success with messageId null —
 * json() is null on a repeated answer, so there is no id to record;
 * a repeated "unknown" answer is a 502, since the first send's
 * outcome is unknown and the owner should retry (the actionKey makes
 * the retry safe: it sends nothing twice).
 */
export function createInboxReplyHandler(deps: InboxReplyHandlerDeps) {
  return async function handleInboxReply(request: Request): Promise<Response> {
    if (request.method !== "POST") return json(405, { error: "Use POST." });
    const token = bearerToken(request);
    if (!token || !deps.authenticate || !deps.myConnectionFetch) {
      return json(401, { error: "Please sign in to reply to a message." });
    }
    let userId: string | null;
    try {
      userId = await deps.authenticate(token);
    } catch {
      return json(503, { error: "Sign-in could not be checked right now. Try again shortly." });
    }
    if (!userId) return json(401, { error: "Please sign in to reply to a message." });

    const input = await readJson(request);
    if (input === null || typeof input !== "object" || Array.isArray(input)) {
      return json(400, { error: "That request could not be read." });
    }
    const body = input as Record<string, unknown>;
    const submissionId =
      typeof body.submissionId === "string" ? body.submissionId : "";
    if (!submissionId) {
      return json(400, { error: "Add the message to reply to.", field: "submissionId" });
    }
    // Reply text is tag-stripped like a submission message
    // (validateSubmission's stripTags): HTML in the reply never
    // reaches the visitor, and the length check runs on the cleaned
    // text the visitor actually gets.
    const text = stripTags(typeof body.text === "string" ? body.text : "");
    if (!text) {
      return json(400, { error: "Add a reply.", field: "text" });
    }
    if (text.length > MAX_REPLY_LENGTH) {
      return json(400, {
        error: "Keep your reply to 2000 characters or fewer.",
        field: "text",
      });
    }

    const { data: found, error: foundError } = await deps.db
      .from("forge_site_submissions")
      .select("id, project_id, email, name, message, payload")
      .eq("id", submissionId)
      .maybeSingle();
    if (foundError || !found) {
      return json(404, { error: "That submission could not be found." });
    }
    const row = found as {
      id: string;
      project_id: string;
      email: string | null;
      name: string;
      message: string;
      payload?: unknown;
    };

    const { data: project, error: projectError } = await deps.db
      .from("forge_projects")
      .select("id, user_id, name")
      .eq("id", row.project_id)
      .maybeSingle();
    if (projectError || !project) {
      return json(404, { error: "That submission could not be found." });
    }
    const projectRow = project as { id: string; user_id: string; name?: string | null };
    if (projectRow.user_id !== userId) {
      return json(404, { error: "That submission could not be found." });
    }
    if (!row.email) {
      return json(400, { error: "That submission has no email address to reply to." });
    }
    const businessName =
      typeof projectRow.name === "string" && projectRow.name.trim()
        ? projectRow.name.trim()
        : "your site";

    let answer: Awaited<ReturnType<NonNullable<InboxReplyHandlerDeps["myConnectionFetch"]>>> | null = null;
    try {
      answer = await deps.myConnectionFetch(token, "gmail", GMAIL_SEND_URL, {
        method: "POST",
        body: { raw: buildReplyRaw({ to: row.email, businessName, text }) },
        actionKey: `reply:${submissionId}`,
      });
    } catch {
      return json(502, { error: "Gmail could not be reached right now. Try again shortly." });
    }
    if (answer === null) {
      return json(409, { error: "Connect Gmail in Studio first." });
    }
    if (answer.repeated !== "done" && !answer.ok) {
      return json(502, { error: "Gmail could not send that reply right now. Try again shortly." });
    }

    // The Gmail message id, when the answer carries one. A repeated
    // "done" answer has json() null, so the id is null — the row below
    // still gets marked read with the time, and any id a first call
    // already stored is kept (see the merge below).
    let messageId: string | null = null;
    if (answer.repeated !== "done") {
      const answerBody = await answer.json().catch(() => null);
      const id = (answerBody as { id?: unknown } | null)?.id;
      if (typeof id === "string" && id) messageId = id;
    }

    const now = deps.now?.() ?? new Date();
    const repliedAt = now.toISOString();
    const existingPayload =
      row.payload && typeof row.payload === "object" && !Array.isArray(row.payload)
        ? (row.payload as Record<string, unknown>)
        : {};
    const existingReply =
      existingPayload.reply && typeof existingPayload.reply === "object" && !Array.isArray(existingPayload.reply)
        ? (existingPayload.reply as Record<string, unknown>)
        : {};
    const existingMessageId =
      typeof existingReply.gmailMessageId === "string" && existingReply.gmailMessageId
        ? existingReply.gmailMessageId
        : null;
    const payload = {
      ...existingPayload,
      reply: { ...existingReply, gmailMessageId: messageId ?? existingMessageId, repliedAt },
    };

    // The mail is already sent at this point. If this update fails,
    // answer 502 with a plain message — and say the retry is safe:
    // the actionKey means a retry sends nothing twice, it just marks
    // the row (a repeated "done" answer, above).
    try {
      const { data: updated, error: updateError } = await deps.db
        .from("forge_site_submissions")
        .update({ status: "read", payload })
        .eq("id", submissionId)
        .select("id")
        .single();
      if (updateError || !updated) {
        return json(502, {
          error: "The reply was sent, but the inbox could not record it. Try again — the reply will not be sent twice.",
        });
      }
    } catch {
      return json(502, {
        error: "The reply was sent, but the inbox could not record it. Try again — the reply will not be sent twice.",
      });
    }
    return json(200, { replied: true, messageId });
  };
}

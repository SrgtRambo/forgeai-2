// Server handlers for generated-site form submissions.
// Handler factories take their dependencies (a Supabase client + an
// authenticate function) so tests can inject a fake — serverBackend() is
// never hard-coded inside the handler logic. The thin TanStack routes in
// src/routes/api/site/ wire the real serverBackend() in.
// See ~/workspace/forge-ai-fullstack.md §API and §2B.
import type { Email, SentEmail } from "./email.server";
import { isValidEmailAddress, validateSubmission } from "./site-submissions";
import {
  BOOKING_DURATION_MINUTES,
  isSlotBusy,
  nextFreeSlots,
} from "./site-availability";
import { readCalendarCache } from "./site-availability.server";

/** The smallest slice of the Supabase client these handlers use, so a fake
 *  can stand in for it in tests. The real client satisfies it structurally. */
export interface DbResult<T = unknown> {
  data: T | null;
  error: { message: string } | null;
  count?: number | null;
}

export interface SubmissionQueryBuilder extends PromiseLike<DbResult> {
  eq(column: string, value: unknown): SubmissionQueryBuilder;
  gte(column: string, value: unknown): SubmissionQueryBuilder;
  order(column: string, options?: { ascending?: boolean }): SubmissionQueryBuilder;
  limit(n: number): SubmissionQueryBuilder;
  select(
    columns?: string,
    options?: { count?: "exact" | "planned" | "estimated"; head?: boolean },
  ): SubmissionQueryBuilder;
  maybeSingle(): PromiseLike<DbResult>;
  single(): PromiseLike<DbResult>;
}

export interface SubmissionTable {
  select(
    columns?: string,
    options?: { count?: "exact" | "planned" | "estimated"; head?: boolean },
  ): SubmissionQueryBuilder;
  insert(values: Record<string, unknown> | Record<string, unknown>[]): SubmissionQueryBuilder;
  update(values: Record<string, unknown>): SubmissionQueryBuilder;
  upsert(values: Record<string, unknown> | Record<string, unknown>[], options?: { onConflict?: string }): SubmissionQueryBuilder;
}

export interface SubmissionsDb {
  from(table: string): SubmissionTable;
}

export interface SubmissionHandlerDeps {
  db: SubmissionsDb;
  /** The signed-in user's id for a bearer token, or null. Only the inbox needs it. */
  authenticate?: (token: string) => Promise<string | null>;
  now?: () => Date;
  /** Owner-notification mailer (Foundable's sendEmail in the real route).
   *  Absent → no notification is attempted. Best-effort: a failure never
   *  fails the visitor's submission. */
  sendEmail?: (email: Email) => Promise<SentEmail>;
  /** Cloudflare Turnstile secret (TURNSTILE_SECRET_KEY). Unset → the
   *  Turnstile check is skipped entirely; honeypot + hourly cap remain. */
  turnstileSecret?: string;
  /** Verifies a Turnstile token against the secret. Defaults to the real
   *  Cloudflare siteverify call; tests inject a stub. */
  verifyTurnstile?: (token: string) => Promise<boolean>;
  /** The Studio inbox URL for a project, used in the notification email.
   *  Defaults to the Forge AI app's inbox page. */
  inboxUrl?: (projectId: string) => string;
  /** Workflow trigger hook (cloud workflow runner): called best-effort
   *  after a submission row is stored, with the stored submission.
   *  Absent → no workflows run. A throw or rejection is swallowed:
   *  the visitor's submission must never fail because a workflow did. */
  onSubmission?: (args: {
    projectId: string;
    submissionId: string;
    type: "contact" | "booking";
    name: string;
    email: string | null;
    phone: string | null;
    message: string;
    bookingDate: string | null;
    bookingTime: string | null;
  }) => Promise<void>;
}

/** Cloudflare Turnstile server verification endpoint (design doc §2B). */
export const TURNSTILE_VERIFY_URL = "https://challenges.cloudflare.com/turnstile/v0/siteverify";

/** The Forge AI app, where the Studio inbox lives. */
export const FORGE_APP_URL = "https://forgeai.foundable.app";

/** Verify one Turnstile token with Cloudflare. Any failure — a "no" from
 *  Cloudflare, a network error, an unreadable answer — is a failed check
 *  (fail closed when a secret is configured). */
export async function verifyTurnstileToken(
  token: string,
  secret: string,
  fetchImpl: typeof fetch = fetch,
): Promise<boolean> {
  try {
    const res = await fetchImpl(TURNSTILE_VERIFY_URL, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ secret, response: token }),
      signal: AbortSignal.timeout(10000),
    });
    const answer = (await res.json().catch(() => ({}))) as { success?: unknown };
    return answer.success === true;
  } catch {
    return false;
  }
}

/** The owner-notification email for one stored submission. Reply-to is the
 *  visitor (when they gave an email); the body carries the visitor's
 *  details and a link to the Studio inbox. Pure, so tests can check the
 *  exact words without sending anything. */
export function buildOwnerNotificationEmail(args: {
  projectId: string;
  projectName: string;
  submissionId: string;
  type: "contact" | "booking";
  name: string;
  email: string | null;
  phone: string | null;
  message: string;
  bookingDate: string | null;
  bookingTime: string | null;
  notifyEmail: string;
  inboxUrl: (projectId: string) => string;
}): Email {
  const { projectName, submissionId, type } = args;
  const kind = type === "booking" ? "booking request" : "contact message";
  const subject = `New ${kind} on ${projectName}`;
  const lines = [
    `You have a new ${kind} on ${projectName}.`,
    "",
    `From: ${args.name}`,
    args.email ? `Email: ${args.email}` : null,
    args.phone ? `Phone: ${args.phone}` : null,
    args.bookingDate ? `Booking date: ${args.bookingDate}${args.bookingTime ? ` at ${args.bookingTime}` : ""}` : null,
    "",
    args.message,
    "",
    `See it in your inbox: ${args.inboxUrl(args.projectId)}`,
  ].filter((l): l is string => l !== null);
  const text = lines.join("\n");
  const esc = (s: string) =>
    s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  const html = [
    `<p>You have a new ${kind} on <strong>${esc(projectName)}</strong>.</p>`,
    `<p>From: ${esc(args.name)}${args.email ? `<br>Email: ${esc(args.email)}` : ""}${args.phone ? `<br>Phone: ${esc(args.phone)}` : ""}${args.bookingDate ? `<br>Booking date: ${esc(args.bookingDate)}${args.bookingTime ? ` at ${esc(args.bookingTime)}` : ""}` : ""}</p>`,
    `<p>${esc(args.message).replace(/\n/g, "<br>")}</p>`,
    `<p><a href="${esc(args.inboxUrl(args.projectId))}">See it in your inbox</a></p>`,
  ].join("\n");
  return {
    to: args.notifyEmail,
    subject,
    text,
    html,
    ...(args.email ? { replyTo: args.email } : {}),
    idempotencyKey: `submission-${submissionId}`,
  };
}

export type SubmissionStatus = "new" | "read" | "archived";

export interface SubmissionRow {
  id: string;
  type: "contact" | "booking";
  name: string;
  /** Null for phone-only bookings. */
  email: string | null;
  phone: string | null;
  message: string;
  bookingDate: string | null;
  bookingTime: string | null;
  status: SubmissionStatus;
  createdAt: string;
  /** True when a reply was sent from the owner's Gmail for this
   *  submission (payload.reply.gmailMessageId is present — see
   *  src/lib/site-inbox-reply.server.ts). No `replied` status exists:
   *  the status CHECK allows only new/read/archived. */
  replied: boolean;
}

/** Hourly submission cap per project (design doc §API). */
export const HOURLY_CAP = 50;

const json = (status: number, body: Record<string, unknown>, headers: Record<string, string> = {}) =>
  Response.json(body, { status, headers });

/** Generic failure body: never says whether a site key / project exists. */
const genericFailure = { error: "That submission could not be accepted." };

function bearerToken(request: Request): string | null {
  return /^Bearer (.+)$/.exec(request.headers.get("authorization") ?? "")?.[1] ?? null;
}

/** True when the row's payload records a sent Gmail reply
 *  ({ reply: { gmailMessageId } }); anything else (no payload, no
 *  reply key, no message id) is not replied. */
function hasReply(payload: unknown): boolean {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return false;
  const reply = (payload as { reply?: unknown }).reply;
  if (!reply || typeof reply !== "object" || Array.isArray(reply)) return false;
  const id = (reply as { gmailMessageId?: unknown }).gmailMessageId;
  return typeof id === "string" && id.length > 0;
}

function rowToResponse(row: Record<string, unknown>): SubmissionRow {
  return {
    id: String(row.id),
    type: row.type as "contact" | "booking",
    name: String(row.name ?? ""),
    email: (row.email as string | null) ?? null,
    phone: (row.phone as string | null) ?? null,
    message: String(row.message ?? ""),
    bookingDate: (row.booking_date as string | null) ?? null,
    bookingTime: (row.booking_time as string | null) ?? null,
    status: (row.status as SubmissionStatus) ?? "new",
    createdAt: String(row.created_at ?? ""),
    replied: hasReply(row.payload),
  };
}

/** POST /api/site/submit — public; called by strangers on a generated site. */
export function createSubmitHandler(deps: SubmissionHandlerDeps) {
  const turnstileSecret = deps.turnstileSecret ?? "";
  const verifyTurnstile =
    deps.verifyTurnstile ?? ((token: string) => verifyTurnstileToken(token, turnstileSecret));
  const inboxUrl =
    deps.inboxUrl ?? ((projectId: string) => `${FORGE_APP_URL}/inbox/${projectId}`);

  return async function handleSubmit(request: Request): Promise<Response> {
    if (request.method !== "POST") return json(405, { error: "Use POST." });
    let input: unknown;
    try {
      input = await request.json();
    } catch {
      return json(400, { error: "That request could not be read." });
    }

    const now = deps.now?.() ?? new Date();
    const checked = validateSubmission(input, now);
    if (!checked.ok) return json(400, { error: checked.error, field: checked.field });
    const value = checked.value;

    // Turnstile (design doc §2B): only when a secret is configured. A
    // missing secret means the check is skipped entirely — honeypot +
    // hourly cap remain the protection, and a legitimate submission is
    // never blocked for a missing key. A configured secret with a
    // missing or failing token is a plain 400.
    if (turnstileSecret) {
      if (!value.turnstileToken) {
        return json(400, { error: "Complete the spam check and try again.", field: "turnstileToken" });
      }
      if (!(await verifyTurnstile(value.turnstileToken))) {
        return json(400, { error: "The spam check could not be verified. Try again.", field: "turnstileToken" });
      }
    }

    // Unknown key → 404 with the same generic body as a validation failure:
    // never leak which site keys exist.
    const { data: project, error: projectError } = await deps.db
      .from("forge_projects")
      .select("id, name, notify_email")
      .eq("id", value.siteKey)
      .maybeSingle();
    if (projectError || !project) return json(404, genericFailure);
    const projectRow = project as { id: string; name?: string | null; notify_email?: string | null };

    // Calendar availability (connectors plan §4.2): when a cache row
    // exists for this project, a booking that overlaps the owner's
    // busy times is refused with 409 + the next free slots — and NO
    // row is inserted. No row, a missing table, or any cache error
    // means today's behaviour (accept): a stale or missing cache
    // never blocks a booking. A booking occupies a 60-minute slot
    // starting at bookingTime (the form carries date + time only, no
    // duration — see src/lib/site-availability.ts).
    if (value.type === "booking" && value.bookingDate && value.bookingTime) {
      const busy = await readCalendarCache(deps.db, value.siteKey);
      if (
        busy &&
        isSlotBusy(busy, value.bookingDate, value.bookingTime, BOOKING_DURATION_MINUTES)
      ) {
        return json(409, {
          error: "That time is taken.",
          nextFreeSlots: nextFreeSlots(busy, value.bookingDate, value.bookingTime),
        });
      }
    }

    const oneHourAgo = new Date(now.getTime() - 60 * 60 * 1000).toISOString();
    const { count, error: countError } = await deps.db
      .from("forge_site_submissions")
      .select("id", { count: "exact", head: true })
      .eq("project_id", value.siteKey)
      .gte("created_at", oneHourAgo);
    if (countError) {
      return json(503, { error: "Submissions are unavailable right now. Try again shortly." });
    }
    if (typeof count === "number" && count >= HOURLY_CAP) {
      return json(
        429,
        { error: "This site has received too many submissions in the last hour. Try again later." },
        { "Retry-After": "3600" },
      );
    }

    const { data: inserted, error: insertError } = await deps.db
      .from("forge_site_submissions")
      .insert({
        project_id: value.siteKey,
        type: value.type,
        name: value.name,
        email: value.email,
        phone: value.phone,
        message: value.message,
        booking_date: value.bookingDate,
        booking_time: value.bookingTime,
        payload: {},
      })
      .select("id")
      .single();
    if (insertError || !inserted) {
      return json(503, { error: "The submission could not be saved. Try again shortly." });
    }
    const submissionId = (inserted as { id: string }).id;

    // Owner notification (design doc §2B): best-effort, after the row is
    // stored. No notify_email set, no mailer wired, or an invalid stored
    // address → nothing to send. A mailer that reports not_available /
    // refused (or throws, though sendEmail never does) is logged and the
    // submission still answers 201 — the visitor's send must never fail
    // because the owner's notification did.
    const notifyEmail =
      typeof projectRow.notify_email === "string" ? projectRow.notify_email.trim() : "";
    if (deps.sendEmail && notifyEmail && isValidEmailAddress(notifyEmail)) {
      try {
        const sent = await deps.sendEmail(
          buildOwnerNotificationEmail({
            projectId: value.siteKey,
            projectName:
              typeof projectRow.name === "string" && projectRow.name.trim()
                ? projectRow.name.trim()
                : "your site",
            submissionId,
            type: value.type,
            name: value.name,
            email: value.email,
            phone: value.phone,
            message: value.message,
            bookingDate: value.bookingDate,
            bookingTime: value.bookingTime,
            notifyEmail,
            inboxUrl,
          }),
        );
        if (sent.status === "not_available" || sent.status === "refused") {
          console.warn(`Owner notification for submission ${submissionId} was ${sent.status}: ${sent.message}`);
        }
      } catch (e) {
        console.warn(`Owner notification for submission ${submissionId} failed: ${e instanceof Error ? e.message : "unknown error"}`);
      }
    }

    // Workflow trigger (cloud workflow runner): best-effort, after the
    // row is stored. A failing hook never fails the visitor's
    // submission — the hook itself swallows its own errors, and this
    // try/catch is the second net.
    if (deps.onSubmission) {
      try {
        await deps.onSubmission({
          projectId: value.siteKey,
          submissionId,
          type: value.type,
          name: value.name,
          email: value.email,
          phone: value.phone,
          message: value.message,
          bookingDate: value.bookingDate,
          bookingTime: value.bookingTime,
        });
      } catch (e) {
        console.warn(`Workflow trigger for submission ${submissionId} failed: ${e instanceof Error ? e.message : "unknown error"}`);
      }
    }

    return json(201, { id: submissionId, status: "new" });
  };
}

/** GET /api/site/inbox?projectId=… and PATCH /api/site/inbox — owner only. */
export function createInboxHandler(deps: SubmissionHandlerDeps) {
  /** The project row when the caller owns it, else null (unknown project and
   *  not-the-owner answer identically: 404). */
  async function ownedProject(projectId: string, userId: string) {
    const { data, error } = await deps.db
      .from("forge_projects")
      .select("id, user_id")
      .eq("id", projectId)
      .maybeSingle();
    if (error || !data) return null;
    const row = data as { id: string; user_id: string };
    return row.user_id === userId ? row : null;
  }

  async function authenticate(request: Request): Promise<string | null> {
    const token = bearerToken(request);
    if (!token || !deps.authenticate) return null;
    // A throw (e.g. the auth check itself failing) propagates to the caller,
    // which answers 503 — it is not an unauthenticated user.
    return deps.authenticate(token);
  }

  return async function handleInbox(request: Request): Promise<Response> {
    if (request.method !== "GET" && request.method !== "PATCH") {
      return json(405, { error: "Use GET or PATCH." });
    }
    let userId: string | null;
    try {
      userId = await authenticate(request);
    } catch {
      return json(503, { error: "Sign-in could not be checked right now. Try again shortly." });
    }
    if (!userId) return json(401, { error: "Please sign in to view the inbox." });

    if (request.method === "GET") {
      const projectId = new URL(request.url).searchParams.get("projectId");
      if (!projectId) return json(400, { error: "Add the project to list submissions for." });
      if (!(await ownedProject(projectId, userId))) {
        return json(404, { error: "That project could not be found." });
      }
      const { data, error } = await deps.db
        .from("forge_site_submissions")
        .select("id, type, name, email, phone, message, booking_date, booking_time, status, created_at, payload")
        .eq("project_id", projectId)
        .order("created_at", { ascending: false })
        .limit(100);
      if (error) {
        return json(503, { error: "The inbox is unavailable right now. Try again shortly." });
      }
      const rows = (data ?? []) as Record<string, unknown>[];
      return json(200, { submissions: rows.map(rowToResponse) });
    }

    // PATCH { id, status: "read" | "archived" } — ownership re-checked.
    let input: { id?: unknown; status?: unknown };
    try {
      input = await request.json();
    } catch {
      return json(400, { error: "That request could not be read." });
    }
    const id = typeof input.id === "string" ? input.id : "";
    if (!id) return json(400, { error: "Add the submission to update.", field: "id" });
    if (input.status !== "read" && input.status !== "archived") {
      return json(400, { error: "Choose read or archived.", field: "status" });
    }
    const { data: found, error: foundError } = await deps.db
      .from("forge_site_submissions")
      .select("id, project_id")
      .eq("id", id)
      .maybeSingle();
    if (foundError || !found) {
      return json(404, { error: "That submission could not be found." });
    }
    const projectId = (found as { project_id: string }).project_id;
    if (!(await ownedProject(projectId, userId))) {
      return json(404, { error: "That submission could not be found." });
    }
    const { data: updated, error: updateError } = await deps.db
      .from("forge_site_submissions")
      .update({ status: input.status })
      .eq("id", id)
      .select("id, status")
      .single();
    if (updateError || !updated) {
      return json(503, { error: "The submission could not be updated. Try again shortly." });
    }
    const row = updated as { id: string; status: SubmissionStatus };
    return json(200, { id: row.id, status: row.status });
  };
}

// App-action seam: the contract a generated app uses to act through the
// owner's connected accounts (docs/APP_ACTION_CONTRACT.md).
//
// A generated artifact never talks to Gmail, Google Calendar, or Slack
// directly and never holds a credential. It POSTs one action to
// /api/apps/actions with the visitor's session token, and this module
// (registry + handler) turns it into a call through the owner's
// connection.
//
// The LIVE dispatcher is the connectors layer's
// src/lib/connectors/dispatch.ts (bound, server-only, in
// dispatch.server.ts): the /api/apps/actions route calls it through
// the adapter below (toConnectorAction / adaptDispatchResult), which
// translates this seam's vocabulary to the dispatcher's — the
// dispatcher names the calendar action "create_event" (not
// "create_calendar_event") and the Slack action "post_message" (not
// "post_slack"), takes startIso/endIso (not start/end), and answers
// { ok, providerId? } | { ok: false, error, notConnected? } instead
// of throwing. The registry and the POST /api/apps/actions request
// contract in docs/APP_ACTION_CONTRACT.md are unchanged by that:
// the translation happens inside the route, never in the generated
// app.
//
// dispatchConnectorAction below is the same dispatcher in miniature
// (per-user path only): it is the injectable fallback the handler
// uses when no dispatch is provided, and what the unit tests exercise
// directly. In production the route always injects the canonical
// dispatcher, which tries the owner-level connection first.
//
// This file is browser-safe on purpose: it imports no server-only
// module. The server route (src/routes/api/apps/actions.ts) injects
// the real dispatcher and database; tests inject fakes.

export type AppActionId = "send-email" | "book-visit" | "post-slack";
export type AppActionConnector = "gmail" | "google_calendar" | "slack";
export type ConnectorActionId = "send_email" | "create_calendar_event" | "post_slack";

export interface AppActionField {
  name: string;
  label: string;
  required: boolean;
  type: "email" | "text" | "datetime" | "textarea";
  hint?: string;
}

export interface AppActionDef {
  id: AppActionId;
  needs: AppActionConnector;
  label: string;
  description: string;
  fields: AppActionField[];
}

/**
 * The only actions a generated app may ask for. Every entry names a
 * connector that can really perform it today — never offer an action
 * no connector can perform. "book-visit" creates a calendar event;
 * there is no generic "create anything" action.
 */
export const APP_ACTIONS: readonly AppActionDef[] = [
  {
    id: "send-email",
    needs: "gmail",
    label: "Send an email",
    description: "Send one plain-text email as the owner's Gmail.",
    fields: [
      { name: "to", label: "To", required: true, type: "email" },
      { name: "subject", label: "Subject", required: true, type: "text" },
      { name: "text", label: "Message", required: true, type: "textarea" },
    ],
  },
  {
    id: "book-visit",
    needs: "google_calendar",
    label: "Book a visit",
    description: "Create an event on the owner's Google Calendar.",
    fields: [
      { name: "summary", label: "Title", required: true, type: "text" },
      { name: "start", label: "Starts", required: true, type: "datetime", hint: "ISO date-time, e.g. 2026-12-10T14:00:00.000Z" },
      { name: "end", label: "Ends", required: true, type: "datetime", hint: "ISO date-time, after the start" },
      { name: "description", label: "Details", required: false, type: "textarea" },
      { name: "attendeeEmail", label: "Guest email", required: false, type: "email" },
    ],
  },
  {
    id: "post-slack",
    needs: "slack",
    label: "Post to Slack",
    description: "Post one message through the owner's saved Slack webhook.",
    fields: [
      { name: "text", label: "Message", required: true, type: "textarea" },
      { name: "channel", label: "Channel", required: false, type: "text", hint: "Optional, e.g. #general" },
    ],
  },
] as const;

export function getAppAction(id: string): AppActionDef | null {
  return APP_ACTIONS.find((a) => a.id === id) ?? null;
}

/** What each app action becomes at the connector: the exact call the
 *  dispatcher receives. */
export const APP_ACTION_CALLS: Record<AppActionId, { connector: AppActionConnector; action: ConnectorActionId }> = {
  "send-email": { connector: "gmail", action: "send_email" },
  "book-visit": { connector: "google_calendar", action: "create_calendar_event" },
  "post-slack": { connector: "slack", action: "post_slack" },
};

/** Plain-language "connect first" message per connector. The generated
 *  app shows this to the visitor when the owner has not connected. */
export const CONNECT_FIRST_MESSAGE: Record<AppActionConnector, string> = {
  gmail: "Connect Gmail in Studio first.",
  google_calendar: "Connect Google Calendar in Studio first.",
  slack: "Connect Slack in Studio first.",
};

// ── Client helper (generated artifacts + Studio) ────────────────────────

/**
 * POST one app action. The visitor's session token proves which project
 * this is for; the server checks the caller owns the project. Throws
 * with the server's plain message otherwise — including the
 * "Connect … in Studio first." message when the owner has not
 * connected that app, so the generated app can show it as-is.
 */
export async function callAppAction(
  projectId: string,
  action: AppActionId,
  sessionToken: string,
  input: Record<string, unknown> = {},
  idempotencyKey?: string,
): Promise<{ delivered: boolean; providerId: string | null }> {
  const res = await fetch("/api/apps/actions", {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${sessionToken}` },
    body: JSON.stringify({ projectId, action, input, ...(idempotencyKey ? { idempotencyKey } : {}) }),
  });
  const body: unknown = await res.json().catch(() => ({}));
  if (!res.ok) {
    const message = (body as { error?: unknown } | null)?.error;
    throw new Error(typeof message === "string" && message ? message : "That action could not be delivered.");
  }
  const out = body as { delivered?: unknown; providerId?: unknown };
  return {
    delivered: out.delivered === true,
    providerId: typeof out.providerId === "string" ? out.providerId : null,
  };
}

// ── Dispatcher ──────────────────────────────────────────────────────────

/** One call to a provider, through the owner's connection. */
export interface ConnectorActionCall {
  connector: AppActionConnector;
  action: ConnectorActionId;
  input: Record<string, unknown>;
}

export interface DispatchContext {
  ownerUserId: string;
  sessionToken: string;
  idempotencyKey: string;
}

export interface DispatchResult {
  delivered: true;
  providerId: string | null;
}

/** The owner's connection to this connector is missing. The handler
 *  turns this into 409 with the plain "Connect … in Studio first."
 *  message — never a silent failure. */
export class NotConnectedError extends Error {
  readonly connector: AppActionConnector;
  constructor(connector: AppActionConnector) {
    super(CONNECT_FIRST_MESSAGE[connector]);
    this.name = "NotConnectedError";
    this.connector = connector;
  }
}

/** The provider was reached (or could not be reached) and the action
 *  did not go through. The handler turns this into 502. */
export class ProviderError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ProviderError";
  }
}

/** The canonical dispatcher's per-owner rate limit was reached (R42).
 *  The handler turns this into 429 with a Retry-After — never a 502,
 *  which would blame the provider for a limit this side imposed. */
export class RateLimitedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "RateLimitedError";
  }
}

/** Minimal shape of the kit's myConnectionFetch answer that the
 *  dispatcher reads. The real ConnectionAnswer satisfies this. */
export interface DispatchAnswer {
  ok: boolean;
  status: number;
  repeated?: "done" | "unknown";
  json(): Promise<unknown>;
  text(): Promise<string>;
}

export type ConnectionFetchFn = (
  person: string,
  app: string,
  address: string,
  init: { method?: string; body?: unknown; actionKey?: string },
) => Promise<DispatchAnswer | null>;

export interface DispatcherDeps {
  /** The kit's myConnectionFetch (gmail / google_calendar). Absent →
   *  those actions answer "not ready" instead of pretending. */
  myConnectionFetch?: ConnectionFetchFn;
  /** The owner's saved Slack webhook URL, or null. Absent → Slack
   *  answers "not connected". The URL is never returned to a caller. */
  loadSlackWebhook?: (ownerUserId: string) => Promise<string | null>;
  /** POST a JSON body; defaults to global fetch. Tests inject a stub. */
  postJson?: (url: string, body: Record<string, unknown>) => Promise<{ ok: boolean; status: number }>;
}

/** Gmail send endpoint (the owner's own account, via myConnectionFetch). */
export const GMAIL_SEND_URL = "https://gmail.googleapis.com/gmail/v1/users/me/messages/send";
/** Google Calendar events endpoint (the owner's primary calendar). */
export const GOOGLE_CALENDAR_EVENTS_URL = "https://www.googleapis.com/calendar/v3/calendars/primary/events";

const MAX_TEXT = { email: 2000, calendarDescription: 2000, slack: 4000 } as const;

function base64url(bytes: Uint8Array): string {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/u, "");
}

/** The base64url RFC 822 message for one plain-text email. Pure, so
 *  tests can decode the exact message without sending anything. */
export function buildAppEmailRaw(args: { to: string; subject: string; text: string }): string {
  const message = [
    `To: ${args.to}`,
    `Subject: ${args.subject}`,
    `Content-Type: text/plain; charset="UTF-8"`,
    "",
    args.text,
  ].join("\r\n");
  return base64url(new TextEncoder().encode(message));
}

function asNonEmptyString(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

/**
 * The connectors dispatcher, with the exact signature the app-action
 * route calls:
 * dispatchConnectorAction({ connector, action, input },
 *   { ownerUserId, sessionToken, idempotencyKey })
 *
 * Gmail and Google Calendar go through the owner's per-person
 * connection (myConnectionFetch, actionKey = idempotencyKey, so a
 * retry sends nothing twice). Slack posts to the owner's saved
 * webhook URL. A null answer from myConnectionFetch, or a missing
 * webhook URL, is NotConnectedError; a provider refusal or a
 * repeated-"unknown" answer is ProviderError. Nothing fails silently.
 */
export async function dispatchConnectorAction(
  call: ConnectorActionCall,
  ctx: DispatchContext,
  deps: DispatcherDeps = {},
): Promise<DispatchResult> {
  const { connector, action, input } = call;
  if (connector === "gmail" && action === "send_email") {
    if (!deps.myConnectionFetch) throw new ProviderError("Gmail is not ready yet. Try again shortly.");
    const to = asNonEmptyString(input.to);
    const subject = asNonEmptyString(input.subject);
    const text = asNonEmptyString(input.text);
    if (!to || !subject || !text || text.length > MAX_TEXT.email) {
      throw new ProviderError("That email is missing its address, subject or message.");
    }
    let answer: DispatchAnswer | null;
    try {
      answer = await deps.myConnectionFetch(ctx.sessionToken, "gmail", GMAIL_SEND_URL, {
        method: "POST",
        body: { raw: buildAppEmailRaw({ to, subject, text }) },
        actionKey: ctx.idempotencyKey,
      });
    } catch {
      throw new ProviderError("Gmail could not be reached right now. Try again shortly.");
    }
    if (answer === null) throw new NotConnectedError("gmail");
    if (answer.repeated === "unknown") {
      throw new ProviderError("Gmail already took a send with this key, but its outcome is unknown. Try again — it will not send twice.");
    }
    if (answer.repeated !== "done" && !answer.ok) {
      throw new ProviderError("Gmail could not send that email right now. Try again shortly.");
    }
    let providerId: string | null = null;
    if (answer.repeated !== "done") {
      const body = await answer.json().catch(() => null);
      const id = (body as { id?: unknown } | null)?.id;
      if (typeof id === "string" && id) providerId = id;
    }
    return { delivered: true, providerId };
  }

  if (connector === "google_calendar" && action === "create_calendar_event") {
    if (!deps.myConnectionFetch) throw new ProviderError("Google Calendar is not ready yet. Try again shortly.");
    const summary = asNonEmptyString(input.summary);
    const start = asNonEmptyString(input.start);
    const end = asNonEmptyString(input.end);
    const description = asNonEmptyString(input.description);
    const attendeeEmail = asNonEmptyString(input.attendeeEmail);
    if (!summary || !start || !end || !Number.isFinite(Date.parse(start)) || !Number.isFinite(Date.parse(end))) {
      throw new ProviderError("That visit is missing a title, start or end time.");
    }
    let answer: DispatchAnswer | null;
    try {
      answer = await deps.myConnectionFetch(ctx.sessionToken, "google_calendar", GOOGLE_CALENDAR_EVENTS_URL, {
        method: "POST",
        actionKey: ctx.idempotencyKey,
        body: {
          summary,
          ...(description ? { description } : {}),
          start: { dateTime: new Date(start).toISOString(), timeZone: "UTC" },
          end: { dateTime: new Date(end).toISOString(), timeZone: "UTC" },
          ...(attendeeEmail ? { attendees: [{ email: attendeeEmail }] } : {}),
        },
      });
    } catch {
      throw new ProviderError("Google Calendar could not be reached right now. Try again shortly.");
    }
    if (answer === null) throw new NotConnectedError("google_calendar");
    if (answer.repeated === "unknown") {
      throw new ProviderError("Google Calendar already took a booking with this key, but its outcome is unknown. Try again — it will not book twice.");
    }
    if (answer.repeated !== "done" && !answer.ok) {
      throw new ProviderError("Google Calendar could not add that visit right now. Try again shortly.");
    }
    let providerId: string | null = null;
    if (answer.repeated !== "done") {
      const body = await answer.json().catch(() => null);
      const id = (body as { id?: unknown } | null)?.id;
      if (typeof id === "string" && id) providerId = id;
    }
    return { delivered: true, providerId };
  }

  if (connector === "slack" && action === "post_slack") {
    const text = asNonEmptyString(input.text);
    if (!text || text.length > MAX_TEXT.slack) {
      throw new ProviderError("That Slack message is missing its text.");
    }
    const webhookUrl = deps.loadSlackWebhook ? await deps.loadSlackWebhook(ctx.ownerUserId) : null;
    if (!webhookUrl) throw new NotConnectedError("slack");
    const post = deps.postJson ?? (async (url: string, body: Record<string, unknown>) => {
      const res = await fetch(url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
      return { ok: res.ok, status: res.status };
    });
    let res: { ok: boolean; status: number };
    try {
      res = await post(webhookUrl, { text, ...(asNonEmptyString(input.channel) ? { channel: asNonEmptyString(input.channel) } : {}) });
    } catch {
      throw new ProviderError("Slack could not be reached right now. Try again shortly.");
    }
    if (!res.ok) throw new ProviderError("Slack could not post that message right now. Try again shortly.");
    return { delivered: true, providerId: null };
  }

  throw new ProviderError("That action is not one a connector can perform.");
}

// ── Adapter to the canonical dispatcher ─────────────────────────────
// The route calls the connectors layer's dispatchConnectorAction
// (src/lib/connectors/dispatch.ts, bound in dispatch.server.ts).
// Its vocabulary differs from this seam's — see the file header — so
// the route translates with these two pure functions. The generated
// app never sees this: it posts the app-action ids in
// docs/APP_ACTION_CONTRACT.md.

/** This seam's call, in the canonical dispatcher's vocabulary. */
export interface CanonicalConnectorAction {
  connector: AppActionConnector;
  action: "send_email" | "create_event" | "post_message";
  input: Record<string, unknown>;
}

export function toConnectorAction(call: ConnectorActionCall): CanonicalConnectorAction {
  if (call.action === "send_email") {
    return {
      connector: "gmail",
      action: "send_email",
      input: { to: call.input.to, subject: call.input.subject, text: call.input.text },
    };
  }
  if (call.action === "create_calendar_event") {
    return {
      connector: "google_calendar",
      action: "create_event",
      input: {
        summary: call.input.summary,
        ...(call.input.description ? { description: call.input.description } : {}),
        startIso: call.input.start,
        endIso: call.input.end,
        ...(call.input.attendeeEmail ? { attendeeEmail: call.input.attendeeEmail } : {}),
      },
    };
  }
  return {
    connector: "slack",
    action: "post_message",
    input: {
      text: call.input.text,
      ...(call.input.channel ? { channel: call.input.channel } : {}),
    },
  };
}

/** The canonical dispatcher's result shape. */
export type CanonicalDispatchResult =
  | { ok: true; providerId?: string; via?: "connection" | "webhook" }
  | { ok: false; error: string; notConnected?: boolean; rateLimited?: boolean };

/**
 * Turns a canonical dispatch result into this handler's contract:
 * success → { delivered: true, providerId }, not-connected → throws
 * NotConnectedError (the handler answers 409), rate-limited → throws
 * RateLimitedError (the handler answers 429), anything else → throws
 * ProviderError (the handler answers 502).
 */
export function adaptDispatchResult(
  result: CanonicalDispatchResult,
  connector: AppActionConnector,
): DispatchResult {
  if (result.ok) return { delivered: true, providerId: result.providerId ?? null };
  if (result.notConnected) throw new NotConnectedError(connector);
  if (result.rateLimited) throw new RateLimitedError(result.error);
  throw new ProviderError(result.error);
}

// ── Server handler: POST /api/apps/actions ──────────────────────────────

/** The smallest slice of the Supabase client this handler uses, so a
 *  fake can stand in for it in tests. The real client satisfies it
 *  structurally (route casts with the same boundary-cast comment as
 *  the inbox routes). */
export interface AppActionQueryBuilder extends PromiseLike<{ data: unknown; error: { message: string } | null }> {
  eq(column: string, value: unknown): AppActionQueryBuilder;
  maybeSingle(): PromiseLike<{ data: unknown; error: { message: string } | null }>;
  single(): PromiseLike<{ data: unknown; error: { message: string } | null }>;
}
export interface AppActionTable {
  select(columns?: string): AppActionQueryBuilder;
  upsert(
    values: Record<string, unknown> | Record<string, unknown>[],
    options?: { onConflict?: string },
  ): AppActionQueryBuilder;
  delete(): AppActionQueryBuilder;
}
export interface AppActionsDb {
  from(table: string): AppActionTable;
}

export interface AppActionsHandlerDeps {
  db: AppActionsDb;
  /** The signed-in user's id for a bearer token, or null. */
  authenticate?: (token: string) => Promise<string | null>;
  /**
   * The dispatcher. Defaults to dispatchConnectorAction with the
   * injected myConnectionFetch / loadSlackWebhook. Tests inject a
   * fake dispatcher to prove the 200 / 409 / 502 mapping without a
   * provider call.
   */
  dispatch?: (call: ConnectorActionCall, ctx: DispatchContext) => Promise<DispatchResult>;
  myConnectionFetch?: ConnectionFetchFn;
  loadSlackWebhook?: (ownerUserId: string) => Promise<string | null>;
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

const stripTags = (value: string): string => value.replace(/<[^>]*>/g, "");
const isEmail = (value: string): boolean => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);

/** Deterministic key for a retry of the same logical call, so a
 *  double-click or a retried request delivers once. A caller-supplied
 *  idempotencyKey (≤200 chars, no spaces) wins when present. */
export function deriveIdempotencyKey(projectId: string, action: AppActionId, input: Record<string, unknown>): string {
  let hash = 5381;
  const s = JSON.stringify(input);
  for (let i = 0; i < s.length; i++) hash = ((hash << 5) + hash + s.charCodeAt(i)) >>> 0;
  return `app-action:${projectId}:${action}:${hash.toString(16)}`;
}

type FieldProblem = { field: string; error: string };

/** Validates + cleans one action's input. Returns the cleaned input
 *  or the first problem, in the visitor's terms. */
function validateActionInput(action: AppActionId, raw: unknown): { input: Record<string, unknown> } | { problem: FieldProblem } {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { problem: { field: "input", error: "Add the details for that action." } };
  }
  const body = raw as Record<string, unknown>;
  if (action === "send-email") {
    const to = typeof body.to === "string" ? body.to.trim() : "";
    if (!to || !isEmail(to)) return { problem: { field: "to", error: "Add a valid email address to send to." } };
    const subject = typeof body.subject === "string" ? body.subject.trim() : "";
    if (!subject) return { problem: { field: "subject", error: "Add a subject." } };
    if (subject.length > 200) return { problem: { field: "subject", error: "Keep the subject to 200 characters or fewer." } };
    const text = stripTags(typeof body.text === "string" ? body.text : "").trim();
    if (!text) return { problem: { field: "text", error: "Add a message." } };
    if (text.length > MAX_TEXT.email) return { problem: { field: "text", error: "Keep the message to 2000 characters or fewer." } };
    return { input: { to, subject, text } };
  }
  if (action === "book-visit") {
    const summary = typeof body.summary === "string" ? body.summary.trim() : "";
    if (!summary) return { problem: { field: "summary", error: "Add a title for the visit." } };
    if (summary.length > 200) return { problem: { field: "summary", error: "Keep the title to 200 characters or fewer." } };
    const start = typeof body.start === "string" ? body.start.trim() : "";
    const end = typeof body.end === "string" ? body.end.trim() : "";
    if (!start || !Number.isFinite(Date.parse(start))) return { problem: { field: "start", error: "Add a valid start time." } };
    if (!end || !Number.isFinite(Date.parse(end))) return { problem: { field: "end", error: "Add a valid end time." } };
    if (Date.parse(end) <= Date.parse(start)) return { problem: { field: "end", error: "The end time must be after the start time." } };
    const description = stripTags(typeof body.description === "string" ? body.description : "").trim();
    if (description.length > MAX_TEXT.calendarDescription) {
      return { problem: { field: "description", error: "Keep the details to 2000 characters or fewer." } };
    }
    const attendeeEmail = typeof body.attendeeEmail === "string" ? body.attendeeEmail.trim() : "";
    if (attendeeEmail && !isEmail(attendeeEmail)) {
      return { problem: { field: "attendeeEmail", error: "Add a valid guest email address, or leave it blank." } };
    }
    return {
      input: {
        summary, start, end,
        ...(description ? { description } : {}),
        ...(attendeeEmail ? { attendeeEmail } : {}),
      },
    };
  }
  // post-slack
  const text = stripTags(typeof body.text === "string" ? body.text : "").trim();
  if (!text) return { problem: { field: "text", error: "Add a message." } };
  if (text.length > MAX_TEXT.slack) return { problem: { field: "text", error: "Keep the message to 4000 characters or fewer." } };
  const channel = typeof body.channel === "string" ? body.channel.trim() : "";
  if (channel.length > 100) return { problem: { field: "channel", error: "Keep the channel to 100 characters or fewer." } };
  return { input: { text, ...(channel ? { channel } : {}) } };
}

/**
 * POST /api/apps/actions { projectId, action, input, idempotencyKey? }
 * — the visitor's session token in the Bearer header. The caller must
 * own the project (unknown project and not-the-owner both 404).
 * Answers 200 { delivered: true, providerId } on success,
 * 409 { error: "Connect Gmail in Studio first." } (or the Calendar /
 * Slack equivalent) when the owner has not connected that app, and
 * 502 when the provider fails. No silent failure: a generated app can
 * show the 409 message to the visitor as-is.
 */
export function createAppActionsHandler(deps: AppActionsHandlerDeps) {
  return async function handleAppActions(request: Request): Promise<Response> {
    if (request.method !== "POST") return json(405, { error: "Use POST." });
    const token = bearerToken(request);
    if (!token || !deps.authenticate) {
      return json(401, { error: "Please sign in to use that action." });
    }
    let userId: string | null;
    try {
      userId = await deps.authenticate(token);
    } catch {
      return json(503, { error: "Sign-in could not be checked right now. Try again shortly." });
    }
    if (!userId) return json(401, { error: "Please sign in to use that action." });

    const parsed = await readJson(request);
    if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
      return json(400, { error: "That request could not be read." });
    }
    const body = parsed as Record<string, unknown>;
    const projectId = typeof body.projectId === "string" ? body.projectId : "";
    if (!projectId) return json(400, { error: "Add the project to act for.", field: "projectId" });
    const action = typeof body.action === "string" ? body.action : "";
    const def = getAppAction(action);
    if (!def) return json(400, { error: "That action is not one a connector can perform.", field: "action" });
    const validated = validateActionInput(def.id, body.input);
    if ("problem" in validated) return json(400, { error: validated.problem.error, field: validated.problem.field });

    const { data: found, error: foundError } = await deps.db
      .from("forge_projects")
      .select("id, user_id")
      .eq("id", projectId)
      .maybeSingle();
    if (foundError || !found) return json(404, { error: "That project could not be found." });
    const project = found as { id: string; user_id: string };
    if (project.user_id !== userId) return json(404, { error: "That project could not be found." });

    const suppliedKey = typeof body.idempotencyKey === "string" ? body.idempotencyKey : "";
    const idempotencyKey =
      suppliedKey && suppliedKey.length <= 200 && !/\s/.test(suppliedKey)
        ? suppliedKey
        : deriveIdempotencyKey(projectId, def.id, validated.input);

    const call = APP_ACTION_CALLS[def.id];
    // No dispatch injected → the local fallback dispatcher below, with
    // the injected myConnectionFetch / loadSlackWebhook. The real route
    // always injects the canonical dispatcher instead. Slack without a
    // provided loader is "not connected": this seam holds no Slack
    // credential store of its own — the canonical store is
    // forge_connection_secrets, read by the canonical dispatcher.
    const dispatch =
      deps.dispatch ??
      ((c: ConnectorActionCall, ctx: DispatchContext) =>
        dispatchConnectorAction(c, ctx, {
          myConnectionFetch: deps.myConnectionFetch,
          loadSlackWebhook: deps.loadSlackWebhook,
        }));

    try {
      const result = await dispatch(
        { connector: call.connector, action: call.action, input: validated.input },
        { ownerUserId: userId, sessionToken: token, idempotencyKey },
      );
      return json(200, { delivered: true, providerId: result.providerId });
    } catch (error) {
      if (error instanceof NotConnectedError) return json(409, { error: error.message });
      if (error instanceof RateLimitedError) {
        return json(429, { error: error.message }, { "Retry-After": "60" });
      }
      if (error instanceof ProviderError) return json(502, { error: error.message });
      return json(502, { error: "That action could not be delivered right now. Try again shortly." });
    }
  };
}

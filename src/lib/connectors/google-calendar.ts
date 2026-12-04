// Owner-level Google Calendar adapter (connectors layer).
//
// Same two paths as Gmail: owner-level connectionFetch (cloud-runnable,
// no user session; no actionKey on this path — idempotency is the
// dispatcher's durable table) and interactive myConnectionFetch with
// an actionKey (the same path site-availability.server.ts uses for
// booking events). Tokens are never returned to the browser.

import type { OwnerConnectionFetch, OwnerSendResult, PersonConnectionFetch, UserSendResult } from "./gmail";

/** Google Calendar events endpoint (the owner's primary calendar).
 *  Same endpoint the booking add-to-calendar handler uses. */
export const GOOGLE_CALENDAR_EVENTS_URL =
  "https://www.googleapis.com/calendar/v3/calendars/primary/events";

/** Calendar list endpoint, used by the health check. */
export const GOOGLE_CALENDAR_LIST_URL =
  "https://www.googleapis.com/calendar/v3/users/me/calendarList";

export interface CalendarEventInput {
  summary: string;
  description?: string;
  startIso: string;
  endIso: string;
  attendeeEmail?: string;
}

/**
 * The Calendar API body for one event. Pure, so tests can check the
 * exact payload without creating anything. Times are RFC 3339 with
 * an explicit UTC zone; an attendee is added only when given.
 */
export function buildCalendarEventBody(input: CalendarEventInput): Record<string, unknown> {
  const body: Record<string, unknown> = {
    summary: input.summary,
    start: { dateTime: input.startIso, timeZone: "UTC" },
    end: { dateTime: input.endIso, timeZone: "UTC" },
  };
  if (input.description) body.description = input.description;
  if (input.attendeeEmail) body.attendees = [{ email: input.attendeeEmail }];
  return body;
}

function isValidIso(value: string): boolean {
  return Number.isFinite(Date.parse(value));
}

/** Validate a calendar event input; returns the first problem, if any. */
export function validateCalendarEventInput(input: CalendarEventInput): string | null {
  if (!input.summary.trim()) return "Invalid event: add a title.";
  if (!isValidIso(input.startIso)) return "Invalid event: add a valid start time.";
  if (!isValidIso(input.endIso)) return "Invalid event: add a valid end time.";
  if (Date.parse(input.endIso) <= Date.parse(input.startIso)) {
    return "Invalid event: the end time must be after the start time.";
  }
  if (input.attendeeEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(input.attendeeEmail.trim())) {
    return "Invalid event: the attendee email address is not valid.";
  }
  return null;
}

/**
 * Create one event on the OWNER's primary calendar via Foundable's
 * owner connection. Returns { outcome: "sent", id } on success (id
 * null when Calendar answered without one), { outcome:
 * "not-connected" } where the owner has not connected Google
 * Calendar (no event was attempted), and throws where the provider
 * fails. The tri-state is deliberate — see OwnerSendResult in
 * gmail.ts: a bare null cannot tell "sent without an id" from "no
 * connection", and the dispatcher must never record the second as
 * a success.
 */
export async function createCalendarEventAsOwner(
  connectionFetch: OwnerConnectionFetch,
  input: CalendarEventInput,
): Promise<OwnerSendResult> {
  const answer = await connectionFetch("google_calendar", GOOGLE_CALENDAR_EVENTS_URL, {
    method: "POST",
    body: buildCalendarEventBody(input),
  });
  if (answer === null) return { outcome: "not-connected" };
  if (!answer.ok) throw new Error(`Google Calendar event create failed (HTTP ${answer.status}).`);
  const body = await answer.json().catch(() => null);
  const id = (body as { id?: unknown } | null)?.id;
  return { outcome: "sent", id: typeof id === "string" && id ? id : null };
}

/**
 * Create one event as the signed-in owner's own Google Calendar
 * connection, with an actionKey so a retry creates one event, not
 * two. A repeated "done" answer is a success with a null id; a
 * repeated "unknown" answer throws (retry is safe via the key).
 */
export async function createCalendarEventAsUser(
  myConnectionFetch: PersonConnectionFetch,
  args: { sessionToken: string; actionKey: string } & CalendarEventInput,
): Promise<UserSendResult> {
  const answer = await myConnectionFetch(
    args.sessionToken,
    "google_calendar",
    GOOGLE_CALENDAR_EVENTS_URL,
    {
      method: "POST",
      body: buildCalendarEventBody(args),
      actionKey: args.actionKey,
    },
  );
  if (answer === null) return { connected: false };
  if (answer.repeated === "done") return { connected: true, repeated: true, id: null };
  if (answer.repeated === "unknown") {
    throw new Error("Calendar event outcome unknown — retry is safe, it will not create twice.");
  }
  if (!answer.ok) throw new Error(`Google Calendar event create failed (HTTP ${answer.status}).`);
  const body = await answer.json().catch(() => null);
  const id = (body as { id?: unknown } | null)?.id;
  return { connected: true, repeated: false, id: typeof id === "string" && id ? id : null };
}

/**
 * Read the calendar list for the health check. Returns the primary
 * calendar's summary (or the first calendar's) as the account label,
 * or null where no Google Calendar connection exists. A broken owner
 * connection falls through to the per-user connection before any
 * conclusion is drawn — the owner failure is only reported when the
 * per-user path yields nothing either.
 */
export async function readCalendarList(
  fetchers: { connectionFetch?: OwnerConnectionFetch; myConnectionFetch?: PersonConnectionFetch; sessionToken?: string },
): Promise<{ account: string } | null> {
  const read = async (answer: Awaited<ReturnType<OwnerConnectionFetch>>): Promise<{ account: string } | null> => {
    if (answer === null) return null;
    if (!answer.ok) throw new Error(`Google Calendar list read failed (HTTP ${answer.status}).`);
    const body = await answer.json().catch(() => null);
    const items = (body as { items?: unknown } | null)?.items;
    if (!Array.isArray(items)) throw new Error("Google Calendar answered without a calendar list.");
    const primary = items.find(
      (i): i is { summary?: unknown } => !!i && typeof i === "object" && (i as { primary?: unknown }).primary === true,
    );
    const first = items[0];
    const summary =
      (primary?.summary as string | undefined) ??
      (first && typeof first === "object" ? ((first as { summary?: unknown }).summary as string | undefined) : undefined);
    if (typeof summary === "string" && summary) return { account: summary };
    throw new Error("Google Calendar answered without a calendar name.");
  };
  let ownerError: Error | null = null;
  if (fetchers.connectionFetch) {
    try {
      const found = await read(await fetchers.connectionFetch("google_calendar", GOOGLE_CALENDAR_LIST_URL));
      if (found) return found;
    } catch (error) {
      ownerError = error instanceof Error ? error : new Error("Google Calendar list read failed.");
    }
  }
  if (fetchers.myConnectionFetch && fetchers.sessionToken) {
    const found = await read(await fetchers.myConnectionFetch(fetchers.sessionToken, "google_calendar", GOOGLE_CALENDAR_LIST_URL));
    if (found) return found;
    if (ownerError) throw ownerError;
    return null;
  }
  if (ownerError) throw ownerError;
  return null;
}

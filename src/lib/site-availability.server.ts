// Server handlers for Google Calendar bookings (connectors plan §4.2).
// Handler factories take their dependencies (a Supabase client, an
// authenticate function, the kit's myConnectionFetch) so tests can
// inject fakes — serverBackend() and the real myConnectionFetch are
// never hard-coded inside the handler logic. The thin TanStack routes
// in src/routes/api/site/ wire the real ones.
//
// Defensive by design: the availability cache activates ONLY when a
// cache row exists. No row, a missing table, or any cache error all
// answer "not checked" — a booking is never blocked by a cache that
// is stale, missing, or unreadable. Only a row that is actually there
// can refuse a booking (409), and only the owner's own signed-in
// session can add a booking to their calendar.
import type { ConnectionAnswer, ConnectionEvent } from "./connections.server";
import {
  BOOKING_DURATION_MINUTES,
  busyForDate,
  busyInWindow,
  type BusyInterval,
} from "./site-availability";
import type { SubmissionsDb } from "./site-submissions.server";

/** The smallest slice of a myConnectionFetch answer these handlers use. */
export type CalendarConnectionFetch = (
  person: string | ConnectionEvent,
  app: string,
  address: string,
  init?: { method?: string; body?: unknown; actionKey?: string },
) => Promise<ConnectionAnswer | null>;

export interface AvailabilityHandlerDeps {
  db: SubmissionsDb;
  /** The signed-in user's id for a bearer token, or null. Only the
   *  add-to-calendar route needs it. */
  authenticate?: (token: string) => Promise<string | null>;
  /** The kit's myConnectionFetch (dynamic import in the real route).
   *  Only the add-to-calendar route needs it. Tests inject a stub —
   *  never a real Google call. */
  myConnectionFetch?: CalendarConnectionFetch;
  now?: () => Date;
}

const json = (status: number, body: Record<string, unknown>) =>
  Response.json(body, { status });

/** Generic failure body: never says whether a site key / project exists. */
const genericFailure = { error: "That submission could not be accepted." };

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

/** The project row when the caller owns it, else null (unknown project
 *  and not-the-owner answer identically: 404). */
async function ownedProject(db: SubmissionsDb, projectId: string, userId: string) {
  const { data, error } = await db
    .from("forge_projects")
    .select("id, user_id")
    .eq("id", projectId)
    .maybeSingle();
  if (error || !data) return null;
  const row = data as { id: string; user_id: string };
  return row.user_id === userId ? row : null;
}

/**
 * The cached busy intervals for a project, or null when there is no
 * cache row, the table is missing, or any read fails. Tolerant, never
 * throws: the caller treats null as "availability not checked", never
 * as an error — a missing cache must never block a booking.
 * The busy value is an array of { start, end } ISO-8601 strings;
 * anything else in the row answers null too.
 */
export async function readCalendarCache(
  db: SubmissionsDb,
  projectId: string,
): Promise<BusyInterval[] | null> {
  try {
    const { data, error } = await db
      .from("forge_site_calendar_cache")
      .select("busy")
      .eq("project_id", projectId)
      .maybeSingle();
    if (error || !data) return null;
    const busy = (data as { busy?: unknown }).busy;
    if (!Array.isArray(busy)) return null;
    const intervals = busy.filter(
      (b): b is BusyInterval =>
        !!b && typeof b === "object" &&
        typeof (b as { start?: unknown }).start === "string" &&
        typeof (b as { end?: unknown }).end === "string",
    );
    return intervals;
  } catch {
    return null;
  }
}

/**
 * GET /api/site/availability?siteKey=…[&date=YYYY-MM-DD] — public (no
 * sign-in; the siteKey is the bearer-ish key, same as submit).
 * With a cache row: { availabilityChecked: true, busy: [...] } — for
 * the requested date when ?date is given, else the next 7 days' busy
 * intervals. Without a row, or on any cache error:
 * { availabilityChecked: false, busy: [] } — never an error status
 * for a missing cache. Unknown siteKey → 404 with the same generic
 * body as submit (never leak which keys exist).
 */
export function createAvailabilityHandler(deps: AvailabilityHandlerDeps) {
  return async function handleAvailability(request: Request): Promise<Response> {
    if (request.method !== "GET") return json(405, { error: "Use GET." });
    const url = new URL(request.url);
    const siteKey = url.searchParams.get("siteKey") ?? "";
    if (!siteKey) {
      return json(400, { error: "Add the site to check availability for.", field: "siteKey" });
    }
    const { data: project, error: projectError } = await deps.db
      .from("forge_projects")
      .select("id")
      .eq("id", siteKey)
      .maybeSingle();
    if (projectError || !project) return json(404, genericFailure);

    const busy = await readCalendarCache(deps.db, siteKey);
    if (!busy) return json(200, { availabilityChecked: false, busy: [] });

    const date = url.searchParams.get("date") ?? "";
    if (/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      return json(200, { availabilityChecked: true, busy: busyForDate(busy, date) });
    }
    // No (valid) date: the next 7 days from now, UTC day boundaries.
    const now = deps.now?.() ?? new Date();
    const windowStartMs = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
    const windowEndMs = windowStartMs + 7 * 24 * 60 * 60 * 1000;
    return json(200, {
      availabilityChecked: true,
      busy: busyInWindow(busy, windowStartMs, windowEndMs),
    });
  };
}

/** Google Calendar events endpoint (the owner's primary calendar). */
export const GOOGLE_CALENDAR_EVENTS_URL =
  "https://www.googleapis.com/calendar/v3/calendars/primary/events";

/**
 * POST /api/site/inbox/add-to-calendar { submissionId } — owner only.
 * Creates the booking as an event on the owner's own Google Calendar
 * (their signed-in session is present, so the per-person connection
 * can act as them). The booking occupies a 60-minute slot from
 * bookingTime (the form carries no duration — see site-availability.ts).
 * actionKey "booking-event:<submission-id>" makes a retry or a
 * double-click create one event, not two. Not connected → 409 with a
 * plain message; a Google failure → 502 and the submission is left
 * untouched; success → the submission is marked read and the answer
 * is { added: true }. Unknown submission and not-the-owner both 404.
 */
export function createAddToCalendarHandler(deps: AvailabilityHandlerDeps) {
  return async function handleAddToCalendar(request: Request): Promise<Response> {
    if (request.method !== "POST") return json(405, { error: "Use POST." });
    const token = bearerToken(request);
    if (!token || !deps.authenticate || !deps.myConnectionFetch) {
      return json(401, { error: "Please sign in to add a booking to your calendar." });
    }
    let userId: string | null;
    try {
      userId = await deps.authenticate(token);
    } catch {
      return json(503, { error: "Sign-in could not be checked right now. Try again shortly." });
    }
    if (!userId) return json(401, { error: "Please sign in to add a booking to your calendar." });

    const input = await readJson(request);
    if (input === null || typeof input !== "object" || Array.isArray(input)) {
      return json(400, { error: "That request could not be read." });
    }
    const submissionId =
      typeof (input as Record<string, unknown>).submissionId === "string"
        ? ((input as Record<string, unknown>).submissionId as string)
        : "";
    if (!submissionId) {
      return json(400, { error: "Add the booking to add to the calendar.", field: "submissionId" });
    }

    const { data: found, error: foundError } = await deps.db
      .from("forge_site_submissions")
      .select("id, project_id, type, name, email, phone, message, booking_date, booking_time")
      .eq("id", submissionId)
      .maybeSingle();
    if (foundError || !found) {
      return json(404, { error: "That submission could not be found." });
    }
    const row = found as {
      id: string;
      project_id: string;
      type: string;
      name: string;
      email: string | null;
      phone: string | null;
      message: string;
      booking_date: string | null;
      booking_time: string | null;
    };
    if (!(await ownedProject(deps.db, row.project_id, userId))) {
      return json(404, { error: "That submission could not be found." });
    }
    if (row.type !== "booking") {
      return json(400, { error: "Only booking requests can be added to the calendar." });
    }
    if (!row.booking_date) {
      return json(400, { error: "That booking has no date to add to the calendar." });
    }
    const startMs = Date.parse(`${row.booking_date}T${row.booking_time ?? "00:00"}:00.000Z`);
    if (!Number.isFinite(startMs)) {
      return json(400, { error: "That booking has no usable date to add to the calendar." });
    }
    const endMs = startMs + BOOKING_DURATION_MINUTES * 60 * 1000;
    const startIso = new Date(startMs).toISOString();
    const endIso = new Date(endMs).toISOString();
    const contact = [row.email, row.phone].filter(Boolean).join(" · ");
    const description = `${row.message}${contact ? `\n\nContact: ${row.name}${contact ? ` — ${contact}` : ""}` : ""}`;

    let answer: ConnectionAnswer | null;
    try {
      answer = await deps.myConnectionFetch(token, "google_calendar", GOOGLE_CALENDAR_EVENTS_URL, {
        method: "POST",
        actionKey: `booking-event:${submissionId}`,
        body: {
          summary: `Booking: ${row.name}`,
          description,
          start: { dateTime: startIso, timeZone: "UTC" },
          end: { dateTime: endIso, timeZone: "UTC" },
        },
      });
    } catch {
      return json(502, { error: "Google Calendar could not be reached right now. Try again shortly." });
    }
    if (answer === null) {
      return json(409, { error: "Connect Google Calendar in Studio first." });
    }
    if (!answer.ok) {
      return json(502, { error: "Google Calendar could not add that booking right now. Try again shortly." });
    }

    // The event exists on the owner's calendar; mark the submission
    // read so the inbox shows it handled. A failure to mark it never
    // fails the answer — the calendar event is already made, and a
    // retry is safe anyway (the actionKey makes it a no-op).
    try {
      await deps.db
        .from("forge_site_submissions")
        .update({ status: "read" })
        .eq("id", submissionId)
        .select("id")
        .single();
    } catch {
      console.warn(`Booking ${submissionId} was added to the calendar but could not be marked read.`);
    }
    return json(200, { added: true });
  };
}

// Handler for watched Google Calendar events (connectors plan §4.2).
// Wired to POST /api/connection-events by the thin route in
// src/routes/api/connection-events.ts, via connectionEventRoute in
// src/lib/connections.server.ts (Foundable-written kit — never edit it).
//
// A ConnectionEvent names NO payload: it is a ping that says "go read
// the app". So this handler always re-reads the owner's busy times
// with the event's delivery token (myConnectionFetch with the event
// as the person — a strict call) and refreshes the availability
// cache for every Forge project that owner has. The upsert is
// idempotent, so reprocessing the same event id is harmless.
//
// Throw only when the fetch itself errors: connectionEventRoute
// answers 500 then, and Foundable reposts the event. A null answer
// (no connection, or the event is no longer theirs) returns quietly
// — a throw there would make Foundable repost forever. A cache write
// that fails is logged and skipped, never thrown: with no cache row
// the feature simply stays inactive (today's behaviour), it never
// blocks a booking.
import type { ConnectionEvent } from "./connections.server";
import type { CalendarConnectionFetch } from "./site-availability.server";
import type { BusyInterval } from "./site-availability";
import type { SubmissionsDb } from "./site-submissions.server";

/** Google Calendar freeBusy endpoint (the owner's primary calendar). */
export const GOOGLE_CALENDAR_FREEBUSY_URL = "https://www.googleapis.com/calendar/v3/freeBusy";

/** How far ahead busy times are cached (freeBusy timeMin → timeMax). */
export const CALENDAR_CACHE_WINDOW_DAYS = 30;

export interface ConnectionEventHandlerDeps {
  db: SubmissionsDb;
  /** The kit's myConnectionFetch (dynamic import in the real route).
   *  Tests inject a stub — never a real Google call. */
  myConnectionFetch: CalendarConnectionFetch;
  now?: () => Date;
}

/** The primary calendar's busy intervals from a freeBusy answer, or
 *  [] when the answer carries none (tolerant: a missing calendars /
 *  primary / busy shape is an empty calendar, not an error). */
export function extractPrimaryBusy(answer: unknown): BusyInterval[] {
  const busy = (answer as { calendars?: { primary?: { busy?: unknown } } } | null)?.calendars
    ?.primary?.busy;
  if (!Array.isArray(busy)) return [];
  return busy.filter(
    (b): b is BusyInterval =>
      !!b && typeof b === "object" &&
      typeof (b as { start?: unknown }).start === "string" &&
      typeof (b as { end?: unknown }).end === "string",
  );
}

/** Refresh the calendar cache for one watched calendar_event. */
export function createConnectionEventHandler(deps: ConnectionEventHandlerDeps) {
  return async function handleConnectionEvent(event: ConnectionEvent): Promise<void> {
    // Only Google Calendar change pings refresh the cache; every other
    // app/event is ignored (a Gmail watch, for example, is not ours).
    if (event.app !== "google_calendar" || event.event !== "calendar_event") return;

    const { data: projects, error: projectsError } = await deps.db
      .from("forge_projects")
      .select("id")
      .eq("user_id", event.user);
    if (projectsError) {
      // The project list is core data; a failure here is transient, so
      // throw and let Foundable repost the event.
      throw new Error(`Could not list projects for connection event ${event.id}.`);
    }
    const rows = (projects ?? []) as { id: string }[];
    if (rows.length === 0) return;

    const now = deps.now?.() ?? new Date();
    const timeMin = now.toISOString();
    const timeMax = new Date(now.getTime() + CALENDAR_CACHE_WINDOW_DAYS * 24 * 60 * 60 * 1000).toISOString();

    for (const project of rows) {
      // Strict event call: throws where Foundable could not answer now,
      // so the event is reposted; null where the person holds no
      // connection to the app or the event is no longer theirs.
      const answer = await deps.myConnectionFetch(event, "google_calendar", GOOGLE_CALENDAR_FREEBUSY_URL, {
        method: "POST",
        body: { timeMin, timeMax, items: [{ id: "primary" }] },
      });
      if (answer === null) return;
      if (!answer.ok) {
        // A Google-side refusal for this owner: log it and move on
        // (reposting will not fix a refused calendar read).
        console.warn(
          `Google Calendar freeBusy for project ${project.id} answered ${answer.status}; cache not refreshed.`,
        );
        continue;
      }
      const body = await answer.json().catch(() => null);
      const busy = extractPrimaryBusy(body);
      try {
        const { error: upsertError } = await deps.db
          .from("forge_site_calendar_cache")
          .upsert(
            { project_id: project.id, busy, updated_at: now.toISOString() },
            { onConflict: "project_id" },
          )
          .select("project_id")
          .single();
        if (upsertError) {
          console.warn(
            `Calendar cache for project ${project.id} could not be saved: ${upsertError.message}`,
          );
        }
      } catch (e) {
        // Never throw for a cache write: without a row the feature
        // simply stays inactive, and the next event re-reads anyway.
        console.warn(
          `Calendar cache for project ${project.id} could not be saved: ${e instanceof Error ? e.message : "unknown error"}`,
        );
      }
    }
  };
}

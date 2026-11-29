// Pure booking-availability helpers (connectors plan §4.2).
// No I/O, no imports from server modules — unit-tested directly, and
// the logic here is the same check the submit handler enforces.
//
// A booking occupies a 60-minute slot starting at bookingTime. The
// booking form carries a date + a time only, no duration, so 60
// minutes is the assumption (recorded here, in the submit handler,
// and in the design doc). Times are read as UTC: the form carries no
// timezone, the cached busy intervals are ISO-8601 instants, and the
// calendar event the inbox creates is also written in UTC — one
// clock throughout, never a local-time guess.
export interface BusyInterval {
  start: string;
  end: string;
}

/** A booking's default length in minutes (the form has no duration field). */
export const BOOKING_DURATION_MINUTES = 60;

/** 30 minutes in milliseconds — the step between candidate start times. */
const SLOT_STEP_MS = 30 * 60 * 1000;

function parseDate(date: string): { y: number; m: number; d: number } | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  if (!match) return null;
  return { y: Number(match[1]), m: Number(match[2]), d: Number(match[3]) };
}

function parseTime(time: string): { h: number; min: number } | null {
  const match = /^(\d{2}):(\d{2})$/.exec(time);
  if (!match) return null;
  const h = Number(match[1]);
  const min = Number(match[2]);
  if (h > 23 || min > 59) return null;
  return { h, min };
}

/** Milliseconds since the epoch for a date + HH:MM, read as UTC. Null when either part is malformed. */
export function slotStartMs(date: string, time: string): number | null {
  const d = parseDate(date);
  const t = parseTime(time);
  if (!d || !t) return null;
  return Date.UTC(d.y, d.m - 1, d.d, t.h, t.min);
}

/** Start of a YYYY-MM-DD day in UTC, or null for a malformed date. */
export function dayStartMs(date: string): number | null {
  const d = parseDate(date);
  if (!d) return null;
  return Date.UTC(d.y, d.m - 1, d.d);
}

/** "HH:MM" for an instant, in UTC. */
export function formatTimeMs(ms: number): string {
  const date = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${pad(date.getUTCHours())}:${pad(date.getUTCMinutes())}`;
}

interface ParsedBusy {
  startMs: number;
  endMs: number;
}

/** Busy intervals as instants, dropping anything unparseable or empty (end <= start). */
function parsedBusy(busy: BusyInterval[]): ParsedBusy[] {
  const out: ParsedBusy[] = [];
  for (const interval of busy ?? []) {
    const startMs = Date.parse(interval?.start ?? "");
    const endMs = Date.parse(interval?.end ?? "");
    if (Number.isFinite(startMs) && Number.isFinite(endMs) && endMs > startMs) {
      out.push({ startMs, endMs });
    }
  }
  return out;
}

/** True when [startMs, startMs + duration) overlaps any busy interval. */
function isMsBusy(parsed: ParsedBusy[], startMs: number, durationMinutes: number): boolean {
  const endMs = startMs + durationMinutes * 60 * 1000;
  // Half-open overlap: a slot that starts exactly when a busy interval
  // ends, or ends exactly when one starts, is free (edge-touching).
  return parsed.some((b) => startMs < b.endMs && b.startMs < endMs);
}

/**
 * True when a booking on `date` at `time` (60 minutes by default)
 * overlaps any busy interval. A malformed date/time is never "busy" —
 * the caller validates the shape; availability must not invent a clash.
 */
export function isSlotBusy(
  busy: BusyInterval[],
  date: string,
  time: string,
  durationMinutes: number = BOOKING_DURATION_MINUTES,
): boolean {
  const startMs = slotStartMs(date, time);
  if (startMs === null) return false;
  return isMsBusy(parsedBusy(busy), startMs, durationMinutes);
}

/**
 * Busy intervals overlapping one day (UTC). An interval that starts
 * the day before and runs past midnight still counts.
 */
export function busyForDate(busy: BusyInterval[], date: string): BusyInterval[] {
  const startMs = dayStartMs(date);
  if (startMs === null) return [];
  const endMs = startMs + 24 * 60 * 60 * 1000;
  return (busy ?? []).filter((interval) => {
    const s = Date.parse(interval?.start ?? "");
    const e = Date.parse(interval?.end ?? "");
    return Number.isFinite(s) && Number.isFinite(e) && s < endMs && e > startMs;
  });
}

/**
 * Busy intervals overlapping [windowStartMs, windowEndMs). Used for the
 * dateless availability read (the next 7 days).
 */
export function busyInWindow(busy: BusyInterval[], windowStartMs: number, windowEndMs: number): BusyInterval[] {
  return (busy ?? []).filter((interval) => {
    const s = Date.parse(interval?.start ?? "");
    const e = Date.parse(interval?.end ?? "");
    return Number.isFinite(s) && Number.isFinite(e) && s < windowEndMs && e > windowStartMs;
  });
}

/**
 * The next free start times on `date` after `afterTime`, in 30-minute
 * steps, each a free 60-minute slot (the duration argument). Up to
 * `count` times (default 3); a slot must end by midnight — 23:00 is
 * the last 60-minute start of the day. A candidate on a 30-minute
 * boundary that is itself busy is skipped, not returned. Advisory
 * only: the server's 409 is the enforcement, and this mirrors it.
 */
export function nextFreeSlots(
  busy: BusyInterval[],
  date: string,
  afterTime: string,
  count: number = 3,
  durationMinutes: number = BOOKING_DURATION_MINUTES,
): string[] {
  const startMs = slotStartMs(date, afterTime);
  const dayStart = dayStartMs(date);
  if (startMs === null || dayStart === null) return [];
  const dayEndMs = dayStart + 24 * 60 * 60 * 1000;
  const parsed = parsedBusy(busy);
  const out: string[] = [];
  // Round up to the next :00/:30 boundary; a time already on one stays
  // put (the clashing slot itself is then skipped as busy, below).
  let candidate = Math.ceil(startMs / SLOT_STEP_MS) * SLOT_STEP_MS;
  while (out.length < count && candidate + durationMinutes * 60 * 1000 <= dayEndMs) {
    if (!isMsBusy(parsed, candidate, durationMinutes)) out.push(formatTimeMs(candidate));
    candidate += SLOT_STEP_MS;
  }
  return out;
}

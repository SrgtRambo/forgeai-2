// Pure submission validation for generated-site forms (contact + booking).
// Server-only: the export template never imports this. No I/O, no Supabase,
// so it unit-tests without any client. See ~/workspace/forge-ai-fullstack.md §API.
export type SubmissionType = "contact" | "booking";

export interface SubmissionInput {
  siteKey?: unknown;
  type?: unknown;
  name?: unknown;
  email?: unknown;
  phone?: unknown;
  message?: unknown;
  bookingDate?: unknown;
  bookingTime?: unknown;
  /** Honeypot: must be empty. */
  website?: unknown;
  /** Cloudflare Turnstile token from the generated-site form, if any. */
  turnstileToken?: unknown;
}

/** A submission after validation + sanitising: every string tag-stripped and trimmed. */
export interface ValidatedSubmission {
  siteKey: string;
  type: SubmissionType;
  name: string;
  /** Null for phone-only bookings; contact submissions always carry one. */
  email: string | null;
  phone: string | null;
  message: string;
  bookingDate: string | null;
  bookingTime: string | null;
  /** Turnstile token as submitted, or null when the form sent none. */
  turnstileToken: string | null;
}

export type ValidationResult =
  | { ok: true; value: ValidatedSubmission }
  | { ok: false; field: string; error: string };

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** The same email shape the submission validator accepts. Shared with
 *  Studio (the notify-email field) so the client and server agree. */
export function isValidEmailAddress(value: string): boolean {
  return value.length <= 254 && EMAIL_RE.test(value);
}
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/** Strip anything that looks like an HTML tag, then trim. */
export function stripTags(value: string): string {
  return value.replace(/<[^>]*>/g, "").trim();
}

function fail(field: string, error: string): ValidationResult {
  return { ok: false, field, error };
}

function asCleanString(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const clean = stripTags(value);
  return clean === "" ? null : clean;
}

/** Today's date (UTC) as YYYY-MM-DD, for the "booking date must not be past" check. */
export function todayIso(now: Date = new Date()): string {
  return now.toISOString().slice(0, 10);
}

export function validateSubmission(input: unknown, now: Date = new Date()): ValidationResult {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    return fail("body", "That submission could not be read.");
  }
  const body = input as Record<string, unknown>;

  // Honeypot first: a filled `website` field is a bot, and the reply stays
  // a plain validation failure so nothing about the check leaks.
  if (typeof body.website === "string" && body.website.trim() !== "") {
    return fail("website", "That submission could not be accepted.");
  }
  if (body.website !== undefined && body.website !== null && body.website !== "") {
    return fail("website", "That submission could not be accepted.");
  }

  const siteKey = asCleanString(body.siteKey);
  if (!siteKey) return fail("siteKey", "Add the site this submission belongs to.");

  if (body.type !== "contact" && body.type !== "booking") {
    return fail("type", "Choose contact or booking.");
  }
  const type = body.type as SubmissionType;

  const name = asCleanString(body.name);
  if (!name) return fail("name", "Add your name.");
  if (name.length > 100) return fail("name", "Keep your name to 100 characters or fewer.");

  // Email is required for contact, but a booking may come by phone alone:
  // the booking form has one "Phone or email" field, and a phone-only
  // booking is a real booking. Either way, at least one contact channel.
  const email = asCleanString(body.email);
  if (email !== null && (email.length > 254 || !EMAIL_RE.test(email))) {
    return fail("email", "Add a valid email address.");
  }

  let phone: string | null = null;
  if (body.phone !== undefined && body.phone !== null && body.phone !== "") {
    phone = asCleanString(body.phone);
    if (phone !== null && phone.length > 30) {
      return fail("phone", "Keep your phone number to 30 characters or fewer.");
    }
    if (phone === null && typeof body.phone !== "string") {
      return fail("phone", "Add a valid phone number.");
    }
  }

  if (type === "contact" && !email) return fail("email", "Add your email address.");
  if (!email && !phone) return fail("email", "Add an email address or a phone number.");

  const message = asCleanString(body.message);
  if (!message) return fail("message", "Add a message.");
  if (message.length > 2000) {
    return fail("message", "Keep your message to 2000 characters or fewer.");
  }

  let bookingDate: string | null = null;
  let bookingTime: string | null = null;
  if (type === "booking") {
    const rawDate = asCleanString(body.bookingDate);
    if (!rawDate) return fail("bookingDate", "Choose a date for the booking.");
    if (!DATE_RE.test(rawDate) || Number.isNaN(Date.parse(`${rawDate}T00:00:00Z`))) {
      return fail("bookingDate", "Choose a valid date for the booking.");
    }
    if (rawDate < todayIso(now)) {
      return fail("bookingDate", "Choose a date that is not in the past.");
    }
    bookingDate = rawDate;

    const rawTime = asCleanString(body.bookingTime);
    if (!rawTime) return fail("bookingTime", "Choose a time for the booking.");
    if (!TIME_RE.test(rawTime)) {
      return fail("bookingTime", "Choose a valid time (HH:MM).");
    }
    bookingTime = rawTime;
  }

  return { ok: true, value: { siteKey, type, name, email, phone, message, bookingDate, bookingTime, turnstileToken: asCleanString(body.turnstileToken) } };
}

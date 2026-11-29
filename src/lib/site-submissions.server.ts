// Server handlers for generated-site form submissions.
// Handler factories take their dependencies (a Supabase client + an
// authenticate function) so tests can inject a fake — serverBackend() is
// never hard-coded inside the handler logic. The thin TanStack routes in
// src/routes/api/site/ wire the real serverBackend() in.
// See ~/workspace/forge-ai-fullstack.md §API.
import { validateSubmission } from "./site-submissions";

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
}

export interface SubmissionsDb {
  from(table: string): SubmissionTable;
}

export interface SubmissionHandlerDeps {
  db: SubmissionsDb;
  /** The signed-in user's id for a bearer token, or null. Only the inbox needs it. */
  authenticate?: (token: string) => Promise<string | null>;
  now?: () => Date;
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
  };
}

/** POST /api/site/submit — public; called by strangers on a generated site. */
export function createSubmitHandler(deps: SubmissionHandlerDeps) {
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

    // Unknown key → 404 with the same generic body as a validation failure:
    // never leak which site keys exist.
    const { data: project, error: projectError } = await deps.db
      .from("forge_projects")
      .select("id")
      .eq("id", value.siteKey)
      .maybeSingle();
    if (projectError || !project) return json(404, genericFailure);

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
    return json(201, { id: (inserted as { id: string }).id, status: "new" });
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
        .select("id, type, name, email, phone, message, booking_date, booking_time, status, created_at")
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

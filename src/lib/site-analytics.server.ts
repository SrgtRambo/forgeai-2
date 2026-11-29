// Server handler for GET / POST /api/site/analytics — per-site GA4 +
// Search Console settings (connectors plan §4.1). Handler factory takes
// its dependencies (a Supabase client, an authenticate function) so
// tests can inject fakes — serverBackend() is never hard-coded inside
// the handler logic. The thin TanStack route in
// src/routes/api/site/analytics.ts wires the real ones.
// Follows the same shape as the payments-key handler in
// src/lib/site-customer.server.ts: Bearer auth, owner-checked, unknown
// project and not-the-owner both answer 404.
import { validateAnalyticsInput, type ProjectAnalyticsState } from "./site-analytics";
import type { SubmissionsDb } from "./site-submissions.server";

export interface AnalyticsHandlerDeps {
  db: SubmissionsDb;
  /** The signed-in user's id for a bearer token, or null. */
  authenticate: (token: string) => Promise<string | null>;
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
 * Read the owner's analytics settings for a project from forge_projects.
 * Tolerant, never throws: a missing column (migration not applied yet),
 * no row, or any error all answer both null — the caller treats that as
 * "no tracking", never an error. Same tolerance idea as readStripeKey.
 */
export async function readProjectAnalytics(
  db: SubmissionsDb,
  projectId: string,
): Promise<ProjectAnalyticsState> {
  const blank: ProjectAnalyticsState = { ga4MeasurementId: null, googleSiteVerification: null };
  try {
    const { data, error } = await db
      .from("forge_projects")
      .select("ga4_measurement_id, google_site_verification")
      .eq("id", projectId)
      .maybeSingle();
    if (error || !data) return blank;
    const row = data as { ga4_measurement_id?: unknown; google_site_verification?: unknown };
    const ga4 = typeof row.ga4_measurement_id === "string" ? row.ga4_measurement_id.trim() : "";
    const ver =
      typeof row.google_site_verification === "string"
        ? row.google_site_verification.trim()
        : "";
    return {
      ga4MeasurementId: ga4 || null,
      googleSiteVerification: ver || null,
    };
  } catch {
    return blank;
  }
}

/**
 * GET /api/site/analytics?projectId=… and POST /api/site/analytics —
 * the Studio owner's GA4 measurement id + Google site verification
 * string for one of their sites. GET answers the saved state
 * { ga4MeasurementId, googleSiteVerification } (nulls when unset or
 * when the migration has not been applied yet). POST accepts
 * { projectId, ga4MeasurementId?, googleSiteVerification? }; blank
 * values clear the setting. A bad GA4 id answers 400 with the field
 * named. Both values are public ids, never secrets.
 */
export function createAnalyticsHandler(deps: AnalyticsHandlerDeps) {
  return async function handleAnalytics(request: Request): Promise<Response> {
    if (request.method !== "GET" && request.method !== "POST") {
      return json(405, { error: "Use GET or POST." });
    }
    let userId: string | null;
    try {
      const token = bearerToken(request);
      userId = token ? await deps.authenticate(token) : null;
    } catch {
      return json(503, { error: "Sign-in could not be checked right now. Try again shortly." });
    }
    if (!userId) return json(401, { error: "Please sign in to manage analytics for this site." });

    if (request.method === "GET") {
      const projectId = new URL(request.url).searchParams.get("projectId") ?? "";
      if (!projectId) return json(400, { error: "Add the project to check.", field: "projectId" });
      if (!(await ownedProject(deps.db, projectId, userId))) {
        return json(404, { error: "That project could not be found." });
      }
      const state = await readProjectAnalytics(deps.db, projectId);
      return json(200, { ...state });
    }

    // POST { projectId, ga4MeasurementId?, googleSiteVerification? }
    const input = await readJson(request);
    if (input === null || typeof input !== "object" || Array.isArray(input)) {
      return json(400, { error: "That request could not be read." });
    }
    const body = input as Record<string, unknown>;
    const projectId = typeof body.projectId === "string" ? body.projectId : "";
    if (!projectId) return json(400, { error: "Add the project to update.", field: "projectId" });
    if (!(await ownedProject(deps.db, projectId, userId))) {
      return json(404, { error: "That project could not be found." });
    }
    const checked = validateAnalyticsInput(body);
    if (!checked.ok) {
      return json(400, { error: checked.error, field: checked.field });
    }
    const { error } = await deps.db
      .from("forge_projects")
      .update({
        ga4_measurement_id: checked.value.ga4MeasurementId,
        google_site_verification: checked.value.googleSiteVerification,
        updated_at: new Date().toISOString(),
      })
      .eq("id", projectId)
      .select("id")
      .single();
    if (error) {
      return json(503, { error: "The analytics settings could not be saved right now. Try again shortly." });
    }
    return json(200, { ...checked.value });
  };
}

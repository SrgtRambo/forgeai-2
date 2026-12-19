// Server handler for POST /api/site/deploy — an approved saved Studio
// draft deployed as a static site to Vercel.
// Handler factory takes its dependencies (a Supabase client, an
// authenticate function, a Vercel token, a fetch for the Vercel API) so
// tests can inject fakes — serverBackend() and process.env are never
// hard-coded inside the handler logic. The thin TanStack route in
// src/routes/api/site/deploy.ts wires the real ones.
// Follows the same shape as src/lib/site-download.server.ts, and reuses
// its build pipeline (buildSiteFilesForPlan): the deployed files are
// exactly the files the ZIP download contains, plus vercel.json.
//
// Vercel REST API (verified against vercel.com/docs/rest-api, 2026-11-28):
//   POST /v10/projects { name, framework: null } → { id, name }
//   POST /v13/deployments { name, project, files: [{ file, data, encoding }],
//     target: "production", projectSettings: { framework: null } }
//     → { id, url, readyState }; files are base64-encoded, text and binary alike.
//   GET /v13/deployments/{id} → { readyState: QUEUED | INITIALIZING |
//     BUILDING | READY | ERROR | CANCELED, url }
// Auth is `Authorization: Bearer <token>` on every call. The token is
// server-side only (VERCEL_TOKEN from Foundable Secrets) — it never
// reaches the browser, the repo, or an error message.
import { cleanPlan } from "./site-plan";
import { SiteIntegrityError } from "./site-integrity";
import { buildSiteFilesForPlan, defaultFetchPhoto } from "./site-download.server";
import {
  builtHardFailures, scoreCandidate, type QualityScore,
} from "./quality-score";
import { readProjectAnalytics } from "./site-analytics.server";
import { readStripeKey } from "./site-customer.server";
import type { SubmissionsDb } from "./site-submissions.server";

export interface DeployHandlerDeps {
  db: SubmissionsDb;
  /** The signed-in user's id for a bearer token, or null. */
  authenticate: (token: string) => Promise<string | null>;
  /** Photo bytes for a URL, or null when the photo cannot be fetched.
   *  Defaults to a real fetch (same as the download route). */
  fetchPhoto?: (url: string) => Promise<Uint8Array | null>;
  /** The Vercel API token (VERCEL_TOKEN). Absent → honest 503, never a deploy. */
  vercelToken?: string;
  /** Public Cloudflare Turnstile site key (TURNSTILE_SITE_KEY). Absent →
   *  the deployed forms carry no challenge widget. */
  turnstileSiteKey?: string;
  /** Fetch for the Vercel API. Defaults to the global fetch; tests inject a stub
   *  so no test ever touches api.vercel.com. */
  vercelFetch?: typeof fetch;
  /** Max times to poll a deployment for READY before giving up (default 30). */
  maxPolls?: number;
  /** ms between polls (default 2000). */
  pollDelayMs?: number;
  sleep?: (ms: number) => Promise<void>;
}

export const VERCEL_API = "https://api.vercel.com";
/** Bounded polling: 30 polls × 2s ≈ 60s, then the route answers 502 with
 *  the deployment id/URL instead of hanging the request forever. */
export const DEPLOY_MAX_POLLS = 30;
export const DEPLOY_POLL_DELAY_MS = 2000;

/** Approval representation: `forge_projects.stage = "approved"`. The stage
 *  column already exists and nothing else in the app assigns stage values,
 *  so approval needs no new column; saving a changed draft resets the stage
 *  to "draft" (see updateProjectDraft in api.ts), so a new draft always
 *  needs approving again before it can deploy. */
export const APPROVED_STAGE = "approved";

export const NOT_APPROVED_MESSAGE =
  "Approve this draft in Studio before deploying — only approved drafts can go live.";
export const MISSING_TOKEN_MESSAGE =
  "No Vercel token is configured, so this site cannot be deployed yet. " +
  "Create a token in the Vercel dashboard → Account Settings → Tokens, " +
  "then add it as VERCEL_TOKEN in Foundable Secrets and try again.";

const json = (status: number, body: Record<string, unknown>) =>
  Response.json(body, { status });

function bearerToken(request: Request): string | null {
  return /^Bearer (.+)$/.exec(request.headers.get("authorization") ?? "")?.[1] ?? null;
}

/** The Vercel project name for a Forge project: derived from the project
 *  name plus the first 8 chars of its id, so it is unique per project and
 *  stable across redeploys. Vercel names are lowercase letters, digits
 *  and hyphens, max 100 chars. */
export function vercelProjectName(name: string, projectId: string): string {
  const slug =
    name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 50) || "website";
  return `forge-${slug}-${projectId.slice(0, 8)}`.slice(0, 100);
}

/** The stable production URL of a Vercel project. The deployment's own
 *  `url` changes on every deploy; `<project>.vercel.app` does not. */
export function vercelProjectUrl(projectName: string): string {
  return `https://${projectName}.vercel.app`;
}

function base64(content: string | Uint8Array | Buffer): string {
  return typeof content === "string"
    ? Buffer.from(content, "utf-8").toString("base64")
    : Buffer.from(content as Uint8Array).toString("base64");
}

function vercelErrorMessage(body: Record<string, unknown> | null, fallback: string): string {
  const message = (body?.error as { message?: unknown } | undefined)?.message;
  return typeof message === "string" && message ? message : fallback;
}

export function createDeployHandler(deps: DeployHandlerDeps) {
  const fetchPhoto = deps.fetchPhoto ?? defaultFetchPhoto;
  const vercelFetch = deps.vercelFetch ?? fetch;
  const maxPolls = deps.maxPolls ?? DEPLOY_MAX_POLLS;
  const pollDelayMs = deps.pollDelayMs ?? DEPLOY_POLL_DELAY_MS;
  const sleep =
    deps.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));

  async function vercel(
    path: string,
    token: string,
    init?: RequestInit,
  ): Promise<{ ok: boolean; status: number; body: Record<string, unknown> | null }> {
    const res = await vercelFetch(`${VERCEL_API}${path}`, {
      ...init,
      headers: {
        authorization: `Bearer ${token}`,
        "content-type": "application/json",
        ...(init?.headers ?? {}),
      },
    });
    let body: Record<string, unknown> | null = null;
    try {
      body = (await res.json()) as Record<string, unknown>;
    } catch {
      body = null;
    }
    return { ok: res.ok, status: res.status, body };
  }

  /** Poll a deployment until READY. Returns the outcome; a deployment that
   *  never becomes READY is a bounded 502 for the caller, never a hang. */
  async function waitReady(
    deploymentId: string,
    token: string,
    initialState: string | undefined,
  ): Promise<
    | { ready: true }
    | { ready: false; failed: true }
    | { ready: false; failed: false }
  > {
    if (initialState === "READY") return { ready: true };
    if (initialState === "ERROR" || initialState === "CANCELED") {
      return { ready: false, failed: true };
    }
    for (let attempt = 0; attempt < maxPolls; attempt++) {
      await sleep(pollDelayMs);
      let state: string | undefined;
      try {
        const { ok, body } = await vercel(`/v13/deployments/${deploymentId}`, token);
        if (ok) state = body?.readyState as string | undefined;
      } catch {
        // A failed poll read is transient — keep polling until the budget runs out.
        state = undefined;
      }
      if (state === "READY") return { ready: true };
      if (state === "ERROR" || state === "CANCELED") {
        return { ready: false, failed: true };
      }
    }
    return { ready: false, failed: false };
  }

  return async function handleDeploy(request: Request): Promise<Response> {
    if (request.method !== "POST") return json(405, { error: "Use POST." });

    let userId: string | null;
    try {
      const token = bearerToken(request);
      userId = token ? await deps.authenticate(token) : null;
    } catch {
      return json(503, { error: "Sign-in could not be checked right now. Try again shortly." });
    }
    if (!userId) return json(401, { error: "Please sign in to deploy the site." });

    let input: unknown;
    try {
      input = await request.json();
    } catch {
      return json(400, { error: "That request could not be read." });
    }
    const projectId =
      typeof (input as { projectId?: unknown })?.projectId === "string"
        ? (input as { projectId: string }).projectId
        : "";
    if (!projectId) return json(400, { error: "Add the project to deploy." });

    // Unknown project and not-the-owner answer identically: 404.
    // The deploy columns (live_url, vercel_project_id) arrive with the
    // migration supabase/migrations/20261128_forge_site_deploy.sql; until
    // it is applied the full select fails, so fall back to the columns
    // that already exist and treat the project as never deployed.
    // The Stripe key lives in forge_site_payment_keys, read separately
    // via readStripeKey (tolerant: no row, missing table, or any error
    // → payments are simply not configured, never an error).
    type ProjectRow = {
      id: string;
      user_id: string;
      name: string;
      plan: unknown;
      stage: string;
      vercel_project_id?: string | null;
      live_url?: string | null;
    };
    let row: ProjectRow | null = null;
    const full = await deps.db
      .from("forge_projects")
      .select("id, user_id, name, plan, stage, vercel_project_id, live_url")
      .eq("id", projectId)
      .maybeSingle();
    if (!full.error && full.data) {
      row = full.data as ProjectRow;
    } else if (full.error) {
      const base = await deps.db
        .from("forge_projects")
        .select("id, user_id, name, plan, stage")
        .eq("id", projectId)
        .maybeSingle();
      if (base.error) {
        return json(503, { error: "The project could not be loaded right now. Try again shortly." });
      }
      row = (base.data as ProjectRow | null) ?? null;
    }
    if (!row) return json(404, { error: "That project could not be found." });
    if (row.user_id !== userId) return json(404, { error: "That project could not be found." });

    if (row.stage !== APPROVED_STAGE) {
      return json(403, { error: NOT_APPROVED_MESSAGE });
    }

    const plan = cleanPlan(row.plan);
    if (!plan) {
      return json(400, { error: "That project has no website draft to deploy." });
    }

    const token = deps.vercelToken;
    if (!token) return json(503, { error: MISSING_TOKEN_MESSAGE });

    const paymentsConfigured = (await readStripeKey(deps.db, projectId)).length > 0;
    const analytics = await readProjectAnalytics(deps.db, projectId);

    let files: Record<string, string | Uint8Array | Buffer>;
    try {
      files = await buildSiteFilesForPlan(plan, projectId, fetchPhoto, {
        turnstileSiteKey: deps.turnstileSiteKey,
        paymentsConfigured,
        analytics,
      });
    } catch (e) {
      if (e instanceof SiteIntegrityError) return json(422, { error: "The site has problems that need fixing before it can go live.", issues: e.issues.slice(0, 10) });
      return json(503, { error: "The site could not be built right now. Try again shortly." });
    }

    // The built half of the quality gate runs on every real deploy (R4):
    // the draft half already gated generation, but only the built files
    // can show a dropped hero photo, a dead link or a broken store. A
    // hard-fail built check refuses the deploy outright — the broken
    // site never goes live — and the built score rides in the response
    // so the Studio can show it. Without saved requirements there is
    // nothing to score against, so the gate is skipped, never faked.
    let builtQuality: QualityScore | null = null;
    if (plan.request) {
      const combined = scoreCandidate(plan, plan.request, files);
      builtQuality = combined;
      const hard = builtHardFailures(combined);
      console.log(JSON.stringify({
        event: "forge-deploy-built-score", projectId, score: combined.score,
        failed: combined.checks.filter((c) => !c.passed).map((c) => c.id),
      }));
      if (hard.length) {
        return json(422, {
          error: `The built site failed the quality gate and was not deployed: ${hard.map((c) => `${c.label} — ${c.detail}`).join("; ")}. Fix the draft and try again.`,
          builtQuality: { score: combined.score, checks: combined.checks },
        });
      }
    }

    const name = vercelProjectName(row.name || plan.businessName, projectId);
    let vercelProjectId = typeof row.vercel_project_id === "string" ? row.vercel_project_id : "";
    let projectName = name;

    if (!vercelProjectId) {
      const created = await vercel("/v10/projects", token, {
        method: "POST",
        body: JSON.stringify({ name, framework: null }),
      });
      if (!created.ok || !created.body || typeof created.body.id !== "string") {
        return json(502, {
          error: `Vercel could not create the project: ${vercelErrorMessage(created.body, `Vercel answered ${created.status}.`)}`,
        });
      }
      vercelProjectId = created.body.id;
      if (typeof created.body.name === "string") projectName = created.body.name;
    }

    // Static files only: the forms already POST to the Forge AI backend,
    // so no per-site server is needed. vercel.json with cleanUrls in the
    // file set — without it, sub-pages 404 (same lesson as every static
    // Vercel deploy in this workspace).
    const deploymentFiles = Object.entries(files).map(([file, content]) => ({
      file,
      data: base64(content),
      encoding: "base64",
    }));
    deploymentFiles.push({
      file: "vercel.json",
      data: base64(JSON.stringify({ cleanUrls: true })),
      encoding: "base64",
    });

    const deployed = await vercel(
      "/v13/deployments?forceNew=1&skipAutoDetectionConfirmation=1",
      token,
      {
        method: "POST",
        body: JSON.stringify({
          name,
          project: vercelProjectId,
          files: deploymentFiles,
          target: "production",
          projectSettings: { framework: null },
        }),
      },
    );
    if (!deployed.ok || !deployed.body || typeof deployed.body.id !== "string") {
      return json(502, {
        error: `Vercel could not start the deployment: ${vercelErrorMessage(deployed.body, `Vercel answered ${deployed.status}.`)}`,
      });
    }
    const deploymentId = deployed.body.id;
    const deploymentUrl =
      typeof deployed.body.url === "string" ? deployed.body.url : undefined;
    if (typeof deployed.body.name === "string") projectName = deployed.body.name;
    const liveUrl = vercelProjectUrl(projectName);

    const waited = await waitReady(
      deploymentId,
      token,
      deployed.body.readyState as string | undefined,
    );
    if (!waited.ready && waited.failed) {
      return json(502, {
        error: "The Vercel deployment failed. Check the deployment in the Vercel dashboard and try again.",
        deploymentId,
        url: deploymentUrl ? `https://${deploymentUrl}` : undefined,
      });
    }
    if (!waited.ready) {
      return json(502, {
        error: `The deployment is still building on Vercel after ${maxPolls} checks — it may finish on its own. Check the deployment in the Vercel dashboard.`,
        deploymentId,
        url: deploymentUrl ? `https://${deploymentUrl}` : liveUrl,
      });
    }

    // Record where the project is live. If this fails (e.g. the deploy
    // migration has not been applied yet), the site is still live — say
    // so, with the URL, instead of pretending the deploy failed.
    const { error: recordError } = await deps.db
      .from("forge_projects")
      .update({
        live_url: liveUrl,
        vercel_project_id: vercelProjectId,
        updated_at: new Date().toISOString(),
      })
      .eq("id", projectId)
      .select("id")
      .single();
    if (recordError) {
      return json(502, {
        error:
          `The site is live at ${liveUrl}, but Forge AI could not record the URL on the project. ` +
          `Apply supabase/migrations/20261128_forge_site_deploy.sql to the database, then deploy again to record it.`,
        url: liveUrl,
        projectName,
        deploymentId,
        ...(builtQuality ? { builtQuality: { score: builtQuality.score, checks: builtQuality.checks } } : {}),
      });
    }

    return json(200, {
      url: liveUrl,
      projectName,
      ...(builtQuality ? { builtQuality: { score: builtQuality.score, checks: builtQuality.checks } } : {}),
    });
  };
}

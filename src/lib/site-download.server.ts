// Server handler for GET /api/site/download — a saved Studio draft as a
// ZIP of the static site the backend renderer builds from it.
// Handler factory takes its dependencies (a Supabase client, an
// authenticate function, a photo fetcher) so tests can inject fakes —
// serverBackend() is never hard-coded inside the handler logic. The thin
// TanStack route in src/routes/api/site/download.ts wires the real ones.
// Follows the same shape as src/lib/site-submissions.server.ts.
import JSZip from "jszip";
import { buildFxJs, buildSite, setFxKitAssets, type BuildImage } from "../../backend/src/site/build.js";
// Bundle the effects-kit text into the server (?raw) so production ZIPs
// and deploys ship motion instead of degrading to none. This MUST be a
// used import: a side-effect-only import is dropped by the bundler
// because package.json sets "sideEffects": false (see
// fx-kit-assets.server.ts — the old bare import was dropped and live
// deploys shipped no effects at all).
import { FX_KIT_ASSETS } from "./fx-kit-assets.server";
setFxKitAssets(FX_KIT_ASSETS);
import { cleanPlan, type SitePlan } from "./site-plan";
import { collectPlanImages, planToSpec } from "./plan-to-spec";
import { scoreCandidate } from "./quality-score";
import { checkSiteIntegrity, SiteIntegrityError } from "./site-integrity";
import { readProjectAnalytics } from "./site-analytics.server";
import type { ProjectAnalyticsState } from "./site-analytics";
import { readStripeKey } from "./site-customer.server";
import type { SubmissionsDb } from "./site-submissions.server";

export interface DownloadHandlerDeps {
  db: SubmissionsDb;
  /** The signed-in user's id for a bearer token, or null. */
  authenticate: (token: string) => Promise<string | null>;
  /** Photo bytes for a URL, or null when the photo cannot be fetched.
   *  A photo that cannot be fetched is left out of the ZIP entirely —
   *  never a placeholder string. Defaults to a real fetch. */
  fetchPhoto?: (url: string) => Promise<Uint8Array | null>;
  /** Public Cloudflare Turnstile site key (TURNSTILE_SITE_KEY). Absent →
   *  the built forms carry no challenge widget. */
  turnstileSiteKey?: string;
  /** Whether the owner connected a Stripe key for this project.
   *  Defaults to false when the caller does not know (e.g. the key
   *  lives in forge_site_payment_keys and no key is set yet) — the
   *  built site then shows the honest "payments not set up yet" state
   *  instead of a checkout button. */
  paymentsConfigured?: boolean;
}

const json = (status: number, body: Record<string, unknown>) =>
  Response.json(body, { status });

function bearerToken(request: Request): string | null {
  return /^Bearer (.+)$/.exec(request.headers.get("authorization") ?? "")?.[1] ?? null;
}

const zipName = (name: string): string =>
  `${name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60) || "website"}.zip`;

async function defaultFetchPhoto(url: string): Promise<Uint8Array | null> {
  try {
    // A User-Agent is required: the photo libraries 403 bare requests
    // (verified live 2026-11-29 — Openverse's thumbnail endpoint 403s
    // a fetch with no UA). The generation finder load-checks each
    // candidate WITH this header, so a photo that passes generation
    // must also download here; without it the deploy silently dropped
    // every photo and the live site shipped with zero images, even
    // though the Studio preview showed them all.
    const res = await fetch(url, {
      signal: AbortSignal.timeout(10_000),
      headers: { "User-Agent": "ForgeAI-Studio/1.0" },
    });
    if (!res.ok) return null;
    return new Uint8Array(await res.arrayBuffer());
  } catch {
    return null;
  }
}

/** The download route's photo fetcher, shared with the deploy route. */
export { defaultFetchPhoto };

/**
 * The saved-plan → static-files pipeline both the ZIP download and the
 * Vercel deploy share: real photo bytes for every photo the plan
 * references (a photo that will not download is dropped from the spec,
 * not faked), `planToSpec` conversion, then `buildSite`. Throws when the
 * site cannot be built; the caller turns that into its own error.
 */
export async function buildSiteFilesForPlan(
  plan: SitePlan,
  projectId: string,
  fetchPhoto: (url: string) => Promise<Uint8Array | null>,
  options: {
    turnstileSiteKey?: string;
    paymentsConfigured?: boolean;
    analytics?: ProjectAnalyticsState;
  } = {},
): Promise<Record<string, string | Uint8Array | Buffer>> {
  const wanted = collectPlanImages(plan);
  const buffers = new Map<string, Uint8Array>();
  await Promise.all(
    wanted.map(async (img) => {
      const bytes = await fetchPhoto(img.url);
      if (bytes) buffers.set(img.id, bytes);
    }),
  );
  const { spec: convertedSpec, images } = planToSpec(plan, projectId, {
    availableImageIds: new Set(buffers.keys()),
    ...(options.paymentsConfigured ? { paymentsConfigured: true } : {}),
    ...(options.analytics ? { analytics: options.analytics } : {}),
  });
  const spec = specForAvailableKit(convertedSpec, buildFxJs(convertedSpec));
  const buildImages: BuildImage[] = images.map((img) => ({
    id: img.id,
    source: "url",
    slot: img.slot,
    credit: img.credit,
    _buffer: buffers.get(img.id),
  }));
  const { files } = await buildSite(spec, buildImages, {
    siteKey: projectId,
    ...(options.paymentsConfigured ? { paymentsConfigured: true } : {}),
    ...(options.turnstileSiteKey ? { turnstileSiteKey: options.turnstileSiteKey } : {}),
    ...(options.analytics ? { analytics: options.analytics } : {}),
  });
  // Final artifact check shared by ZIP and deploy: safe generator-owned
  // fallbacks are repaired, anything else refuses the build with the issues.
  const author = [plan.businessName, plan.request?.name, plan.request?.description].filter((v): v is string => typeof v === "string");
  const checked = checkSiteIntegrity(files, { author });
  if (checked.repaired.length) console.log(JSON.stringify({ event: "forge-export-repaired", projectId, repaired: checked.repaired }));
  if (checked.issues.length) {
    console.log(JSON.stringify({ event: "forge-export-integrity-failed", projectId, issues: checked.issues }));
    throw new SiteIntegrityError(checked.issues);
  }
  return checked.files;
}

/**
 * The spec the renderer can actually build here. The effects kit
 * (fx-kit.js + vendored GSAP/Lenis) is bundled into the server via
 * ?raw imports (fx-kit-assets.server.ts), so it is present in the
 * bundled runtime too — motion ships in production ZIPs and deploys.
 * There is no silent degradation any more (2026-12-01): a missing
 * kit used to degrade motion to "none" and ship a motionless site,
 * which is exactly how both live sites ended up with no effects at
 * all. Now a missing kit throws here, and buildSite's own
 * assertFxKitAvailable throws on every other build path, so a
 * kit-less build can never ship.
 */
export function specForAvailableKit(
  spec: Record<string, unknown>,
  fxKitJs: string,
): Record<string, unknown> {
  if (!fxKitJs) {
    throw new Error(
      "Effects kit is missing from the bundled runtime — refusing to build a site without transitions.",
    );
  }
  return spec;
}

export function createDownloadHandler(deps: DownloadHandlerDeps) {
  const fetchPhoto = deps.fetchPhoto ?? defaultFetchPhoto;

  return async function handleDownload(request: Request): Promise<Response> {
    if (request.method !== "GET") return json(405, { error: "Use GET." });

    let userId: string | null;
    try {
      const token = bearerToken(request);
      userId = token ? await deps.authenticate(token) : null;
    } catch {
      return json(503, { error: "Sign-in could not be checked right now. Try again shortly." });
    }
    if (!userId) return json(401, { error: "Please sign in to download the site." });

    const projectId = new URL(request.url).searchParams.get("projectId");
    if (!projectId) return json(400, { error: "Add the project to download." });

    // Unknown project and not-the-owner answer identically: 404.
    // The project loads with base columns only; the Stripe key lives
    // in forge_site_payment_keys, read separately via readStripeKey
    // (tolerant: no row, missing table, or any error → payments are
    // simply not configured, never an error). The key itself is never
    // returned — only whether one is set, so the built site knows to
    // render real Checkout buttons or the honest "not set up yet" note.
    type ProjectRow = {
      id: string;
      user_id: string;
      name: string;
      plan: unknown;
    };
    const loaded = await deps.db
      .from("forge_projects")
      .select("id, user_id, name, plan")
      .eq("id", projectId)
      .maybeSingle();
    if (loaded.error) {
      return json(503, { error: "The project could not be loaded right now. Try again shortly." });
    }
    const row = (loaded.data as ProjectRow | null) ?? null;
    if (!row) return json(404, { error: "That project could not be found." });
    if (row.user_id !== userId) return json(404, { error: "That project could not be found." });
    const paymentsConfigured = (await readStripeKey(deps.db, projectId)).length > 0;
    // Analytics settings for this project (tolerant: no row, missing
    // columns, or any error → no tracking, never an error).
    const analytics = await readProjectAnalytics(deps.db, projectId);

    const plan = cleanPlan(row.plan);
    if (!plan) {
      return json(400, { error: "That project has no website draft to download." });
    }

    // Real photo bytes for every photo the plan references; a photo
    // that will not download is dropped from the spec, not faked.
    // Same build pipeline as the Vercel deploy (buildSiteFilesForPlan).
    let files: Record<string, string | Uint8Array | Buffer>;
    try {
      files = await buildSiteFilesForPlan(plan, projectId, fetchPhoto, {
        turnstileSiteKey: deps.turnstileSiteKey,
        paymentsConfigured,
        analytics,
      });
    } catch (e) {
      if (e instanceof SiteIntegrityError) return json(422, { error: "The site has problems that need fixing before it can be exported.", issues: e.issues.slice(0, 10) });
      return json(503, { error: "The download could not be built right now. Try again shortly." });
    }

    // The built half of the quality gate runs on every real build (R4),
    // and the score rides in a header so the Studio can show it. A
    // download is the owner taking files to look at them, so a failing
    // built check is reported, never a reason to refuse the ZIP — the
    // deploy route is the one that blocks.
    let builtScore: number | null = null;
    if (plan.request) {
      const combined = scoreCandidate(plan, plan.request, files);
      builtScore = combined.score;
      console.log(JSON.stringify({
        event: "forge-download-built-score", projectId, score: combined.score,
        failed: combined.checks.filter((c) => !c.passed).map((c) => c.id),
      }));
    }

    const zip = new JSZip();
    for (const [path, content] of Object.entries(files)) {
      // Normalise binary entries to a Buffer: JSZip's type checks are
      // realm-sensitive, and a Uint8Array from another realm (or a
      // fetch ArrayBuffer) is rejected as unreadable.
      zip.file(
        path,
        typeof content === "string" ? content : Buffer.from(content as Uint8Array),
      );
    }
    const bytes = await zip.generateAsync({ type: "uint8array" });
    return new Response(bytes as unknown as BodyInit, {
      status: 200,
      headers: {
        "content-type": "application/zip",
        "content-disposition": `attachment; filename="${zipName(row.name || plan.businessName)}"`,
        ...(builtScore !== null ? { "x-forge-built-score": String(builtScore) } : {}),
      },
    });
  };
}

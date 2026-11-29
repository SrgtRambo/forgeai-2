// Server handler for GET /api/site/download — a saved Studio draft as a
// ZIP of the static site the backend renderer builds from it.
// Handler factory takes its dependencies (a Supabase client, an
// authenticate function, a photo fetcher) so tests can inject fakes —
// serverBackend() is never hard-coded inside the handler logic. The thin
// TanStack route in src/routes/api/site/download.ts wires the real ones.
// Follows the same shape as src/lib/site-submissions.server.ts.
import JSZip from "jszip";
import { buildFxJs, buildSite, type BuildImage } from "../../backend/src/site/build.js";
import { cleanPlan, type SitePlan } from "./site-plan";
import { collectPlanImages, planToSpec } from "./plan-to-spec";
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
   *  Defaults to false when the caller does not know (e.g. the column
   *  does not exist yet) — the built site then shows the honest
   *  "payments not set up yet" state instead of a checkout button. */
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
    const res = await fetch(url, { signal: AbortSignal.timeout(10_000) });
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
  options: { turnstileSiteKey?: string; paymentsConfigured?: boolean } = {},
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
  });
  return files;
}

/**
 * The spec the renderer can actually build here. The effects kit
 * (fx-kit.js + vendored GSAP/Lenis) is read from disk by the renderer
 * at module load; under the bundled server runtime those files are not
 * next to the bundle, so the kit is absent — and a motion build would
 * then reference JS files the ZIP does not contain (verified: the HTML
 * keeps its <script src> tags while js/fx.js and the vendor files are
 * missing). When the kit did not load, motion degrades to none so the
 * ZIP stays self-consistent; where the kit is present (local dev and
 * tests, which run from the source tree) motion ships as converted.
 */
export function specForAvailableKit(
  spec: Record<string, unknown>,
  fxKitJs: string,
): Record<string, unknown> {
  const design = spec.design as Record<string, unknown> | undefined;
  if (!design || design.motion === "none" || fxKitJs) return spec;
  return { ...spec, design: { ...design, motion: "none" } };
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
    // The full select names stripe_secret_key (migration
    // supabase/migrations/20261128_forge_site_customer_payments.sql);
    // until it is applied the full select fails, so fall back to the
    // columns that already exist and treat payments as not configured.
    // The key itself is never returned — only whether one is set, so
    // the built site knows to render real Checkout buttons or the
    // honest "not set up yet" note.
    type ProjectRow = {
      id: string;
      user_id: string;
      name: string;
      plan: unknown;
      stripe_secret_key?: string | null;
    };
    let row: ProjectRow | null = null;
    const full = await deps.db
      .from("forge_projects")
      .select("id, user_id, name, plan, stripe_secret_key")
      .eq("id", projectId)
      .maybeSingle();
    if (!full.error && full.data) {
      row = full.data as ProjectRow;
    } else if (full.error) {
      const base = await deps.db
        .from("forge_projects")
        .select("id, user_id, name, plan")
        .eq("id", projectId)
        .maybeSingle();
      if (base.error) {
        return json(503, { error: "The project could not be loaded right now. Try again shortly." });
      }
      row = (base.data as ProjectRow | null) ?? null;
    }
    if (!row) return json(404, { error: "That project could not be found." });
    if (row.user_id !== userId) return json(404, { error: "That project could not be found." });
    const paymentsConfigured =
      typeof row.stripe_secret_key === "string" && row.stripe_secret_key.trim().length > 0;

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
      });
    } catch {
      return json(503, { error: "The download could not be built right now. Try again shortly." });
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
      },
    });
  };
}

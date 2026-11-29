import { createFileRoute } from "@tanstack/react-router";
import type { DeployHandlerDeps } from "../../../lib/site-deploy.server";
import type { SubmissionsDb } from "../../../lib/site-submissions.server";

const respond = async (request: Request) => {
  const { createDeployHandler } = await import("../../../lib/site-deploy.server");
  const { serverBackend } = await import("../../../lib/backend.server");
  // Same boundary cast as the download route: the real client satisfies
  // SubmissionsDb structurally, but checking it inline blows TS's
  // instantiation-depth budget on Supabase's recursive generics.
  const deps: DeployHandlerDeps = {
    db: serverBackend() as unknown as SubmissionsDb,
    authenticate: async (token: string): Promise<string | null> => {
      const { data, error } = await serverBackend().auth.getUser(token);
      if (error && !data.user) {
        if ((error as { status?: number }).status && (error as { status?: number }).status! >= 500) throw error;
        return null;
      }
      return data.user?.id ?? null;
    },
    // Server-side only: VERCEL_TOKEN comes from Foundable Secrets and
    // never reaches the browser or the repo.
    vercelToken: process.env.VERCEL_TOKEN,
    // Public site key only — the Turnstile secret never reaches the
    // browser or the repo (it is read by the submit route, server-side).
    turnstileSiteKey: process.env.TURNSTILE_SITE_KEY,
  };
  return createDeployHandler(deps)(request);
};

export const Route = createFileRoute("/api/site/deploy")({
  server: { handlers: { POST: ({ request }) => respond(request) } },
});

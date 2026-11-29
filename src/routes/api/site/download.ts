import { createFileRoute } from "@tanstack/react-router";
import type { DownloadHandlerDeps } from "../../../lib/site-download.server";
import type { SubmissionsDb } from "../../../lib/site-submissions.server";

const respond = async (request: Request) => {
  const { createDownloadHandler } = await import("../../../lib/site-download.server");
  const { serverBackend } = await import("../../../lib/backend.server");
  // Same boundary cast as the inbox route: the real client satisfies
  // SubmissionsDb structurally, but checking it inline blows TS's
  // instantiation-depth budget on Supabase's recursive generics.
  const deps: DownloadHandlerDeps = {
    db: serverBackend() as unknown as SubmissionsDb,
    authenticate: async (token: string): Promise<string | null> => {
      const { data, error } = await serverBackend().auth.getUser(token);
      if (error && !data.user) {
        if ((error as { status?: number }).status && (error as { status?: number }).status! >= 500) throw error;
        return null;
      }
      return data.user?.id ?? null;
    },
    // Public site key only — the Turnstile secret never reaches the
    // browser or the repo (it is read by the submit route, server-side).
    turnstileSiteKey: process.env.TURNSTILE_SITE_KEY,
  };
  return createDownloadHandler(deps)(request);
};

export const Route = createFileRoute("/api/site/download")({
  server: { handlers: { GET: ({ request }) => respond(request) } },
});

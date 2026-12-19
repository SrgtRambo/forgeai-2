import { createFileRoute } from "@tanstack/react-router";
import type { SubmissionsDb } from "../../../lib/site-submissions.server";

const respond = async (request: Request) => {
  const { createGoogleHandler } = await import("../../../lib/site-google.server");
  const { myConnectionFetch } = await import("../../../lib/connections.server");
  const { serverBackend } = await import("../../../lib/backend.server");
  return createGoogleHandler({
    db: serverBackend() as unknown as SubmissionsDb,
    authenticate: async (token: string): Promise<string | null> => {
      const { data, error } = await serverBackend().auth.getUser(token);
      if (error && !data.user) {
        if ((error as { status?: number }).status && (error as { status?: number }).status! >= 500) throw error;
        return null;
      }
      return data.user?.id ?? null;
    },
    myConnectionFetch,
    mode: process.env.FOUNDABLE_CONNECT_URL ? "live" : "mock",
  })(request);
};

export const Route = createFileRoute("/api/site/google")({
  server: { handlers: { POST: ({ request }) => respond(request) } },
});

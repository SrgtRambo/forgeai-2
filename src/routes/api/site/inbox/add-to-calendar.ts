import { createFileRoute } from "@tanstack/react-router";
import type { AvailabilityHandlerDeps } from "../../../../lib/site-availability.server";
import type { SubmissionsDb } from "../../../../lib/site-submissions.server";

const respond = async (request: Request) => {
  const { createAddToCalendarHandler } = await import(
    "../../../../lib/site-availability.server"
  );
  const { myConnectionFetch } = await import("../../../../lib/connections.server");
  const { serverBackend } = await import("../../../../lib/backend.server");
  // Same boundary cast as the inbox route: the real client satisfies
  // SubmissionsDb structurally, but checking it inline blows TS's
  // instantiation-depth budget on Supabase's recursive generics.
  const deps: AvailabilityHandlerDeps = {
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
  };
  return createAddToCalendarHandler(deps)(request);
};

export const Route = createFileRoute("/api/site/inbox/add-to-calendar")({
  server: { handlers: { POST: ({ request }) => respond(request) } },
});

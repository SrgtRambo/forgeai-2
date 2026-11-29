import { createFileRoute } from "@tanstack/react-router";
import type { AvailabilityHandlerDeps } from "../../../lib/site-availability.server";
import type { SubmissionsDb } from "../../../lib/site-submissions.server";

const respond = async (request: Request) => {
  const { createAvailabilityHandler } = await import(
    "../../../lib/site-availability.server"
  );
  const { serverBackend } = await import("../../../lib/backend.server");
  // Same boundary cast as the inbox route: the real client satisfies
  // SubmissionsDb structurally, but checking it inline blows TS's
  // instantiation-depth budget on Supabase's recursive generics.
  const deps: AvailabilityHandlerDeps = {
    db: serverBackend() as unknown as SubmissionsDb,
  };
  return createAvailabilityHandler(deps)(request);
};

export const Route = createFileRoute("/api/site/availability")({
  server: { handlers: { GET: ({ request }) => respond(request) } },
});

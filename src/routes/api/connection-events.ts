import { createFileRoute } from "@tanstack/react-router";
import type { ConnectionEventHandlerDeps } from "../../lib/site-connection-events.server";
import type { SubmissionsDb } from "../../lib/site-submissions.server";

const respond = async (request: Request) => {
  // Dynamic imports inside the handler, like src/routes/api/site/inbox.ts:
  // connections.server.ts is Foundable-written kit (never edit it), and
  // the file importing it also reaches the browser.
  const { connectionEventRoute, myConnectionFetch } = await import(
    "../../lib/connections.server"
  );
  const { createConnectionEventHandler } = await import(
    "../../lib/site-connection-events.server"
  );
  const { serverBackend } = await import("../../lib/backend.server");
  // Same boundary cast as the inbox route: the real client satisfies
  // SubmissionsDb structurally, but checking it inline blows TS's
  // instantiation-depth budget on Supabase's recursive generics.
  const deps: ConnectionEventHandlerDeps = {
    db: serverBackend() as unknown as SubmissionsDb,
    myConnectionFetch,
  };
  return connectionEventRoute(request, createConnectionEventHandler(deps));
};

export const Route = createFileRoute("/api/connection-events")({
  server: { handlers: { POST: ({ request }) => respond(request) } },
});

import { createFileRoute } from "@tanstack/react-router";
import type { ConnectHandlerDeps } from "../../../lib/connectors/connect.server";
import type { ConnectorsDb } from "../../../lib/connectors/db";

const respond = async (request: Request) => {
  const { createConnectDispatchHandler } = await import(
    "../../../lib/connectors/connect.server"
  );
  const { connectionFetch, myConnectionFetch } = await import(
    "../../../lib/connections.server"
  );
  const { serverBackend } = await import("../../../lib/backend.server");
  // Same boundary cast as the inbox route: the real client satisfies
  // ConnectorsDb structurally, but checking it inline blows TS's
  // instantiation-depth budget on Supabase's recursive generics.
  const deps: ConnectHandlerDeps = {
    db: serverBackend() as unknown as ConnectorsDb,
    authenticate: async (token: string): Promise<string | null> => {
      const { data, error } = await serverBackend().auth.getUser(token);
      if (error && !data.user) {
        if ((error as { status?: number }).status && (error as { status?: number }).status! >= 500) throw error;
        return null;
      }
      return data.user?.id ?? null;
    },
    connectionFetch,
    myConnectionFetch,
  };
  return createConnectDispatchHandler(deps)(request);
};

export const Route = createFileRoute("/api/connect/dispatch")({
  server: { handlers: { POST: ({ request }) => respond(request) } },
});

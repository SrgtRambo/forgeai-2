import { createFileRoute } from "@tanstack/react-router";
import type { InboxReplyHandlerDeps } from "../../../../lib/site-inbox-reply.server";
import type { SubmissionsDb } from "../../../../lib/site-submissions.server";

const respond = async (request: Request) => {
  const { createInboxReplyHandler } = await import(
    "../../../../lib/site-inbox-reply.server"
  );
  const { myConnectionFetch } = await import("../../../../lib/connections.server");
  const { serverBackend } = await import("../../../../lib/backend.server");
  // Same boundary cast as the inbox route: the real client satisfies
  // SubmissionsDb structurally, but checking it inline blows TS's
  // instantiation-depth budget on Supabase's recursive generics.
  const deps: InboxReplyHandlerDeps = {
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
  return createInboxReplyHandler(deps)(request);
};

export const Route = createFileRoute("/api/site/inbox/reply")({
  server: { handlers: { POST: ({ request }) => respond(request) } },
});

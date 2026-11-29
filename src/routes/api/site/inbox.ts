import { createFileRoute } from "@tanstack/react-router";
import type { SubmissionHandlerDeps, SubmissionsDb } from "../../../lib/site-submissions.server";

const respond = async (request: Request) => {
  const { createInboxHandler } = await import("../../../lib/site-submissions.server");
  const { serverBackend } = await import("../../../lib/backend.server");
  // Typed separately so the Supabase client's deep generics are checked once
  // against the deps shape, not re-instantiated inside the call. The db cast
  // is a boundary cast only: the real client satisfies SubmissionsDb
  // structurally, but checking it inline blows TS's instantiation-depth
  // budget on Supabase's recursive generics. The fake in the tests proves the
  // shape the handlers actually use.
  const deps: SubmissionHandlerDeps = {
    db: serverBackend() as unknown as SubmissionsDb,
    authenticate: async (token: string): Promise<string | null> => {
      const { data, error } = await serverBackend().auth.getUser(token);
      if (error && !data.user) {
        if ((error as { status?: number }).status && (error as { status?: number }).status! >= 500) throw error;
        return null;
      }
      return data.user?.id ?? null;
    },
  };
  return createInboxHandler(deps)(request);
};

export const Route = createFileRoute("/api/site/inbox")({
  server: { handlers: { GET: ({ request }) => respond(request), PATCH: ({ request }) => respond(request) } },
});

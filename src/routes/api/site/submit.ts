import { createFileRoute } from "@tanstack/react-router";
import type { SubmissionsDb } from "../../../lib/site-submissions.server";

const respond = async (request: Request) => {
  const { createSubmitHandler } = await import("../../../lib/site-submissions.server");
  const { serverBackend } = await import("../../../lib/backend.server");
  // The real client satisfies SubmissionsDb structurally (verified: the
  // direct assignment typechecks), but checking it inline blows TS's
  // instantiation-depth budget on Supabase's recursive generics, so the
  // boundary cast keeps typecheck stable. The fake in the tests proves the
  // shape the handlers actually use.
  return createSubmitHandler({ db: serverBackend() as unknown as SubmissionsDb })(request);
};

export const Route = createFileRoute("/api/site/submit")({
  server: { handlers: { POST: ({ request }) => respond(request) } },
});

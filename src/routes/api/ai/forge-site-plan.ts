import { createFileRoute } from "@tanstack/react-router";

const respond = async (request: Request) => (await import("../../../ai/forge-site-plan/respond.server")).respond(request);

export const Route = createFileRoute("/api/ai/forge-site-plan")({
  server: { handlers: { GET: ({ request }) => respond(request), POST: ({ request }) => respond(request), DELETE: ({ request }) => respond(request) } },
});

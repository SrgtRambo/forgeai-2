import { createFileRoute } from "@tanstack/react-router";

const respond = async (request: Request) => (await import("../../../lib/forge-generate.server")).respond(request);

export const Route = createFileRoute("/api/ai/forge-site-plan")({
  server: { handlers: { POST: ({ request }) => respond(request) } },
});

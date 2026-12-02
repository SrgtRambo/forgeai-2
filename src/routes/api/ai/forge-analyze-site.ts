import { createFileRoute } from "@tanstack/react-router";

const respond = async (request: Request) =>
  (await import("../../../lib/site-analyze.server")).respond(request);

export const Route = createFileRoute("/api/ai/forge-analyze-site")({
  server: { handlers: { POST: ({ request }) => respond(request) } },
});

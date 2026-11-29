import { createFileRoute } from "@tanstack/react-router";

const respond = async (request: Request) => (await import("../../../lib/forge-edit.server")).respond(request);

export const Route = createFileRoute("/api/ai/forge-site-edit")({
  server: { handlers: { POST: ({ request }) => respond(request) } },
});

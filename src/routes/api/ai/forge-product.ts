import { createFileRoute } from "@tanstack/react-router";

const respond = async (request: Request) =>
  (await import("../../../lib/product-generator.server")).respond(request);

export const Route = createFileRoute("/api/ai/forge-product")({
  server: { handlers: { POST: ({ request }) => respond(request) } },
});

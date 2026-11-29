import { createFileRoute } from "@tanstack/react-router";

const respond = async (request: Request) => {
  // Dynamic import inside the handler, like src/routes/api/site/inbox.ts:
  // connections.server.ts is Foundable-written kit (never edit it), and
  // the file importing it also reaches the browser.
  const { myConnectionsRoute } = await import("../../lib/connections.server");
  return myConnectionsRoute(request);
};

export const Route = createFileRoute("/api/my-connections")({
  server: { handlers: { POST: ({ request }) => respond(request) } },
});

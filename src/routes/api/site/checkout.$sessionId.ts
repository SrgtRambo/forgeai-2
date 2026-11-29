import { createFileRoute } from "@tanstack/react-router";

// GET /api/site/checkout/:sessionId — the session id is read from the
// request URL by the handler itself (last path segment), so no TanStack
// params plumbing is needed.
export const Route = createFileRoute("/api/site/checkout/$sessionId")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const { createCheckoutStatusHandler, realCustomerDeps } = await import(
          "../../../lib/site-customer.server"
        );
        return createCheckoutStatusHandler(await realCustomerDeps())(request);
      },
    },
  },
});

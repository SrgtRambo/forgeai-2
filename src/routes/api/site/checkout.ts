import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/api/site/checkout")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const { createCheckoutHandler, realCustomerDeps } = await import(
          "../../../lib/site-customer.server"
        );
        return createCheckoutHandler(await realCustomerDeps())(request);
      },
    },
  },
});

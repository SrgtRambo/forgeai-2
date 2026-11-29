import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/api/site/payments-key")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const { createPaymentsKeyHandler, realCustomerDeps } = await import(
          "../../../lib/site-customer.server"
        );
        return createPaymentsKeyHandler(await realCustomerDeps())(request);
      },
      POST: async ({ request }) => {
        const { createPaymentsKeyHandler, realCustomerDeps } = await import(
          "../../../lib/site-customer.server"
        );
        return createPaymentsKeyHandler(await realCustomerDeps())(request);
      },
    },
  },
});

import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/api/site/auth/login")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const { createLoginHandler, realCustomerDeps } = await import(
          "../../../../lib/site-customer.server"
        );
        return createLoginHandler(await realCustomerDeps())(request);
      },
    },
  },
});

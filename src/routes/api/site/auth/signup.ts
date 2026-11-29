import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/api/site/auth/signup")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const { createSignupHandler, realCustomerDeps } = await import(
          "../../../../lib/site-customer.server"
        );
        return createSignupHandler(await realCustomerDeps())(request);
      },
    },
  },
});

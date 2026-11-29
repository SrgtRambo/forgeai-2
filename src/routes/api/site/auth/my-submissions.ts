import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/api/site/auth/my-submissions")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const { createMySubmissionsHandler, realCustomerDeps } = await import(
          "../../../../lib/site-customer.server"
        );
        return createMySubmissionsHandler(await realCustomerDeps())(request);
      },
    },
  },
});

import { createFileRoute } from "@tanstack/react-router";

const respond = async (request: Request) => {
  const { createWorkflowHandlers } = await import(
    "../../../lib/workflow-runner/handlers.server"
  );
  const { realWorkflowDeps } = await import(
    "../../../lib/workflow-runner/route-deps.server"
  );
  return createWorkflowHandlers(await realWorkflowDeps()).handleCron(request);
};

export const Route = createFileRoute("/api/workflows/cron")({
  server: { handlers: { POST: ({ request }) => respond(request) } },
});

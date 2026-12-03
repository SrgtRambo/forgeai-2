import { createFileRoute } from "@tanstack/react-router";

const respond = async (request: Request) => {
  const { createWorkflowHandlers } = await import(
    "../../../../lib/workflow-runner/handlers.server"
  );
  const { realWorkflowDeps } = await import(
    "../../../../lib/workflow-runner/route-deps.server"
  );
  return createWorkflowHandlers(await realWorkflowDeps()).handleListRuns(request);
};

export const Route = createFileRoute("/api/workflows/$id/runs")({
  server: { handlers: { GET: ({ request }) => respond(request) } },
});

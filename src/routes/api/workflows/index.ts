import { createFileRoute } from "@tanstack/react-router";

const respond = async (request: Request) => {
  const { createWorkflowHandlers } = await import(
    "../../../lib/workflow-runner/handlers.server"
  );
  const { realWorkflowDeps } = await import(
    "../../../lib/workflow-runner/route-deps.server"
  );
  const h = createWorkflowHandlers(await realWorkflowDeps());
  return request.method === "POST" ? h.handleCreate(request) : h.handleList(request);
};

export const Route = createFileRoute("/api/workflows/")({
  server: {
    handlers: { GET: ({ request }) => respond(request), POST: ({ request }) => respond(request) },
  },
});

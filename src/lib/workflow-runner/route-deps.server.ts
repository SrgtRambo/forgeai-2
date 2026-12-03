// Real (non-test) deps for the workflow routes: serverBackend()
// (service role) + auth.getUser + the connector dispatcher seam.
// Dynamic imports inside the function, like the other api routes:
// backend.server.ts is server code only and the file importing it
// also reaches the browser.
import type { WorkflowHandlerDeps } from "./handlers.server";

export async function realWorkflowDeps(): Promise<WorkflowHandlerDeps> {
  const { serverBackend } = await import("../backend.server");
  const { getDispatcher } = await import("./dispatch.server");
  const cronSecret = process.env.CRON_SECRET || undefined;
  return {
    db: serverBackend() as unknown as WorkflowHandlerDeps["db"],
    authenticate: async (token: string): Promise<string | null> => {
      const { data, error } = await serverBackend().auth.getUser(token);
      if (error && !data.user) {
        if ((error as { status?: number }).status && (error as { status?: number }).status! >= 500) throw error;
        return null;
      }
      return data.user?.id ?? null;
    },
    dispatch: await getDispatcher(),
    cronSecret,
    cronConfigured: !!cronSecret,
  };
}

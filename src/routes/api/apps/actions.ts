import { createFileRoute } from "@tanstack/react-router";
import type {
  AppActionsDb,
  ConnectorActionCall,
  DispatchContext,
} from "../../../lib/connectors/app-actions";

const respond = async (request: Request) => {
  const { adaptDispatchResult, createAppActionsHandler, toConnectorAction } = await import(
    "../../../lib/connectors/app-actions"
  );
  // The canonical dispatcher, bound with the real Foundable fetchers
  // and database (src/lib/connectors/dispatch.server.ts). The app
  // action's vocabulary is translated to the dispatcher's by
  // toConnectorAction (create_calendar_event → create_event,
  // post_slack → post_message, start/end → startIso/endIso) and its
  // { ok, providerId? } | { ok: false, error, notConnected? } result
  // back by adaptDispatchResult (not-connected → 409, failure → 502).
  const { dispatchConnectorAction: dispatchCanonical } = await import(
    "../../../lib/connectors/dispatch.server"
  );
  const { serverBackend } = await import("../../../lib/backend.server");
  // Same boundary cast as the inbox routes: the real client satisfies
  // AppActionsDb structurally, but checking it inline blows TS's
  // instantiation-depth budget on Supabase's recursive generics.
  const deps = {
    db: serverBackend() as unknown as AppActionsDb,
    authenticate: async (token: string): Promise<string | null> => {
      const { data, error } = await serverBackend().auth.getUser(token);
      if (error && !data.user) {
        if ((error as { status?: number }).status && (error as { status?: number }).status! >= 500) throw error;
        return null;
      }
      return data.user?.id ?? null;
    },
    dispatch: async (call: ConnectorActionCall, ctx: DispatchContext) =>
      adaptDispatchResult(
        await dispatchCanonical(toConnectorAction(call), {
          ownerUserId: ctx.ownerUserId,
          sessionToken: ctx.sessionToken,
          idempotencyKey: ctx.idempotencyKey,
        }),
        call.connector,
      ),
  };
  return createAppActionsHandler(deps)(request);
};

export const Route = createFileRoute("/api/apps/actions")({
  server: { handlers: { POST: ({ request }) => respond(request) } },
});

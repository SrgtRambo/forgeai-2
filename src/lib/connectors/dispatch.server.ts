// Server-only wiring for the workflow-runner seam.
//
// The runner (src/lib/workflow-runner/dispatch.server.ts) calls ONE
// function, dispatchConnectorAction(action, ctx), with no deps — so
// this module binds the real dependencies (the kit's connectionFetch
// / myConnectionFetch and the service-role Supabase client) into the
// shared dispatcher from ./dispatch.ts and exports the bound
// two-argument function under the same name. The contract itself
// lives in ./dispatch.ts and is unchanged; this file is only the
// wiring, so the runner's dynamic import of this path resolves.
//
// Dynamic imports inside the function keep connections.server.ts and
// backend.server.ts out of any bundle that (incorrectly) reaches
// this file from the browser, the same pattern the thin routes use.
import {
  dispatchConnectorAction as dispatchUnbound,
  type ConnectorAction,
  type DispatchContext,
  type DispatchResult,
} from "./dispatch";
import type { ConnectorsDb } from "./db";

/**
 * The runner's dispatcher: (action, ctx) only, with the real
 * Foundable fetchers and database bound in. Returns exactly what
 * dispatchConnectorAction returns.
 */
export async function dispatchConnectorAction(
  action: ConnectorAction,
  ctx: DispatchContext,
): Promise<DispatchResult> {
  const { connectionFetch, myConnectionFetch } = await import("../connections.server");
  const { serverBackend } = await import("../backend.server");
  return dispatchUnbound(action, ctx, {
    connectionFetch,
    myConnectionFetch,
    // Same boundary cast as the routes: the real client satisfies
    // ConnectorsDb structurally, but checking it inline blows TS's
    // instantiation-depth budget on Supabase's recursive generics.
    db: serverBackend() as unknown as ConnectorsDb,
  });
}

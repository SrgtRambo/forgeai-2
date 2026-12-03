// The connector dispatcher seam.
//
// The runner engine calls ONE function, dispatchConnectorAction, with
// the exact signature in runner.ts. The connectors agent implements
// it in src/lib/connectors/dispatch.ts (the contract) and binds the
// real dependencies in src/lib/connectors/dispatch.server.ts, which
// exports the bound two-argument function under the same name. This
// file imports that shim directly — no fallback stub: if the shim
// cannot be loaded, getDispatcher() throws a plain error instead of
// silently answering "not connected" for every action.
//
// The import is dynamic (inside the function) so connections.server.ts
// and backend.server.ts stay out of any bundle that reaches this file
// from the browser — the same pattern the thin routes use.
import type { DispatchConnectorAction } from "./runner";

let cached: DispatchConnectorAction | null = null;

/** The dispatcher to hand to the runner. Cached after the first
 *  load so a run does not re-import per action. Tests inject a fake
 *  dispatcher directly and never call this. */
export async function getDispatcher(): Promise<DispatchConnectorAction> {
  if (cached) return cached;
  const mod = await import("../connectors/dispatch.server");
  const fn = (mod as { dispatchConnectorAction?: unknown }).dispatchConnectorAction;
  if (typeof fn !== "function") {
    throw new Error("The connector dispatcher is not available: dispatchConnectorAction is not exported by src/lib/connectors/dispatch.server.ts.");
  }
  cached = fn as DispatchConnectorAction;
  return cached;
}

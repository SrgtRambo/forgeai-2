import { connectMyAccount, disconnectMyAccount, finishMyConnect, listMyConnections } from "@/lib/connections";
import { backend } from "@/lib/backend";

export const IMPORT_KEY = "forge:brief-import";

async function token(): Promise<string> {
  const { data } = await backend.auth.getSession();
  const t = data.session?.access_token;
  if (!t) throw new Error("Please sign in again.");
  return t;
}

export type GoogleApp = "google_docs" | "google_sheets" | "google_calendar" | "gmail";
export type MyApps = Record<string, { account: string | null; connectedAt: string; watching: string[] }>;

/** The signed-in person's own connections by app; null where they could not be read. */
export async function loadMyApps(): Promise<{ apps: MyApps; returned: "connected" | "failed" | null } | null> {
  const t = await token();
  const returned = await finishMyConnect(t).catch(() => null);
  const list = await listMyConnections(t);
  if (!list) return null;
  return { apps: Object.fromEntries(list.map((c) => [c.app, { account: c.account, connectedAt: c.connectedAt, watching: c.watching }])), returned };
}
export async function connectApp(app: GoogleApp): Promise<boolean> { return connectMyAccount(app, await token()); }
export async function disconnectApp(app: GoogleApp): Promise<boolean> { return disconnectMyAccount(app, await token()); }

async function post<T>(body: Record<string, unknown>): Promise<T> {
  const res = await fetch("/api/site/google", {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${await token()}` },
    body: JSON.stringify(body),
  });
  const out = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) throw new Error(typeof out.error === "string" ? out.error : "That did not work. Try again.");
  return out as T;
}

export const readGoogleDoc = (doc: string) => post<{ mode: "live" | "mock"; title: string; text: string; truncated?: boolean }>({ action: "docs-read", doc });
export const previewSheetExport = (projectId: string, sheet: string, tab: string) =>
  post<{ mode: "live" | "mock"; count: number; columns: string[]; sample: string[][] }>({ action: "sheets-export", projectId, sheet, tab });
export const confirmSheetExport = (projectId: string, sheet: string, tab: string) =>
  post<{ mode: "live" | "mock"; written: boolean; count: number; note?: string }>({ action: "sheets-export", projectId, sheet, tab, confirm: true });

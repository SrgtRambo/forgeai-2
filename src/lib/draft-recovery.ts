// Browser-tab brief recovery. The website brief (plain typed text only — no
// plan, tokens or connector data) is kept in sessionStorage, bound to the
// signed-in account, so a reload can offer it back. Restoring never starts a
// generation, and a stored brief for another account is never offered.
import { cleanRequest, emptyRequest, type WebsiteRequest } from "@/lib/website-request";

const KEY = "forge.draft-brief";
const VERSION = 1;
const MAX_AGE_MS = 24 * 60 * 60 * 1000;

type StoreLike = Pick<Storage, "getItem" | "setItem" | "removeItem">;
const defaultStore = (): StoreLike | null => {
  try { return typeof sessionStorage === "undefined" ? null : sessionStorage; } catch { return null; }
};

/** True where the brief holds anything the person typed or picked beyond the empty form. */
export function briefHasContent(r: WebsiteRequest): boolean {
  const e = emptyRequest();
  return Boolean(r.name.trim() || r.description.trim() || r.industry.trim() || r.audience.trim() || r.facts.trim() || r.mustInclude.trim()
    || r.references.trim() || r.sourceSite || JSON.stringify(r.pages) !== JSON.stringify(e.pages));
}

export function saveBriefDraft(userId: string | null | undefined, r: WebsiteRequest, store: StoreLike | null = defaultStore(), now = Date.now()): boolean {
  if (!userId || !store) return false;
  try {
    if (!briefHasContent(r)) { store.removeItem(KEY); return false; }
    store.setItem(KEY, JSON.stringify({ v: VERSION, userId, savedAt: now, request: r }));
    return true;
  } catch { return false; }
}

/** The stored brief for this account only; anything else is ignored (and another account's is removed). */
export function loadBriefDraft(userId: string | null | undefined, store: StoreLike | null = defaultStore(), now = Date.now()): WebsiteRequest | null {
  if (!userId || !store) return null;
  try {
    const raw = store.getItem(KEY);
    if (!raw) return null;
    const d = JSON.parse(raw) as { v?: number; userId?: string; savedAt?: number; request?: unknown };
    if (d.v !== VERSION || typeof d.savedAt !== "number" || now - d.savedAt > MAX_AGE_MS) { store.removeItem(KEY); return null; }
    if (d.userId !== userId) { store.removeItem(KEY); return null; }
    return cleanRequest(d.request);
  } catch { return null; }
}

export function clearBriefDraft(store: StoreLike | null = defaultStore()): void {
  try { store?.removeItem(KEY); } catch { /* blocked storage: nothing to clear */ }
}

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

// ── Unresolved generation attempt ────────────────────────────────────────
// The logical request id of a paid generation whose outcome is unknown (a
// network drop, a generic 5xx, a timeout), kept in this tab's sessionStorage
// beside the brief so a reload retries the SAME attempt (the server counts it
// once) instead of silently starting a new paid one. Holds only the opaque id,
// the account, a fingerprint of the brief and a timestamp — never a token or a
// result. It is dropped on completion, on a definitive answer, on a deliberate
// new run, when the brief changes, for another account, and after the TTL.
const ATTEMPT_KEY = "forge.pending-attempt";
const ATTEMPT_TTL_MS = 2 * 60 * 60 * 1000;
const ID_RE = /^[A-Za-z0-9_-]{16,64}$/;

/** Small stable fingerprint of a brief (not a security hash). */
export function briefFingerprint(r: WebsiteRequest): string {
  const s = JSON.stringify(r);
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h * 33) ^ s.charCodeAt(i)) >>> 0;
  return `${s.length}-${h.toString(36)}`;
}

/** What a finished request means for the next press. "keep" = outcome unknown, retry the same id;
 *  "hold" = the server says this id already ran or is running, so only an explicit new run may continue;
 *  "clear" = a definitive answer, the id is spent. */
export function attemptOutcome(status: number | null, body: { state?: unknown; spendStarted?: unknown } | null | undefined): "keep" | "hold" | "clear" {
  if (status === null) return "keep";
  if (status === 200) return "clear";
  if (body?.state === "pending" || body?.state === "processed") return "hold";
  // A ledger-unavailable 503 only proves THIS request spent nothing: an earlier
  // ambiguous request with the same id may already have reserved or run, so the id is kept.
  if (body?.state === "ledger_unavailable") return "keep";
  if (body?.spendStarted === false) return "clear"; // the guard refused: nothing was reserved or spent
  if (status >= 500) return "keep";
  return "clear";
}

export function savePendingAttempt(userId: string | null | undefined, requestId: string, r: WebsiteRequest, held = false, store: StoreLike | null = defaultStore(), now = Date.now()): boolean {
  if (!userId || !store || !ID_RE.test(requestId)) return false;
  try { store.setItem(ATTEMPT_KEY, JSON.stringify({ v: 1, userId, savedAt: now, requestId, brief: briefFingerprint(r), held })); return true; } catch { return false; }
}

/** The unresolved attempt for this account and this exact brief, else null (and a stale one is removed). */
export function loadPendingAttempt(userId: string | null | undefined, r: WebsiteRequest, store: StoreLike | null = defaultStore(), now = Date.now()): { requestId: string; held: boolean } | null {
  if (!userId || !store) return null;
  try {
    const raw = store.getItem(ATTEMPT_KEY);
    if (!raw) return null;
    const d = JSON.parse(raw) as { v?: number; userId?: string; savedAt?: number; requestId?: string; brief?: string; held?: boolean };
    const ok = d.v === 1 && d.userId === userId && typeof d.savedAt === "number" && now - d.savedAt <= ATTEMPT_TTL_MS
      && typeof d.requestId === "string" && ID_RE.test(d.requestId) && d.brief === briefFingerprint(r);
    if (!ok) { store.removeItem(ATTEMPT_KEY); return null; }
    return { requestId: d.requestId as string, held: d.held === true };
  } catch { return null; }
}

export function clearPendingAttempt(store: StoreLike | null = defaultStore()): void {
  try { store?.removeItem(ATTEMPT_KEY); } catch { /* blocked storage */ }
}

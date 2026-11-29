// Handoff for opening the current Studio draft in a new tab: the
// draft lives in client state, so the Studio writes it to storage
// before opening /preview, and the preview page reads it back. No save
// is required — unsaved drafts preview too.
//
// Both stores are written: sessionStorage (copied to tabs opened with
// window.open in Chrome/Firefox) and localStorage (shared across tabs
// of the same origin, so the preview still works where sessionStorage
// is not copied). The payload is validated with cleanPlan on read, so
// a stale or hand-edited value shows the "no preview" fallback instead
// of a broken page.

import { cleanPlan, type SitePlan } from "./site-plan";

export const PREVIEW_DRAFT_KEY = "forgeai-preview-draft";

export function savePreviewDraft(plan: SitePlan): boolean {
  const payload = JSON.stringify({ plan, savedAt: Date.now() });
  let saved = false;
  try {
    sessionStorage.setItem(PREVIEW_DRAFT_KEY, payload);
    saved = true;
  } catch {
    // Private mode / storage disabled: localStorage below is the fallback.
  }
  try {
    localStorage.setItem(PREVIEW_DRAFT_KEY, payload);
    saved = true;
  } catch {
    // Both stores unavailable: the preview page shows its fallback.
  }
  return saved;
}

export function readPreviewDraft(): SitePlan | null {
  if (typeof window === "undefined") return null;
  const stores: (Storage | undefined)[] = [sessionStorage, localStorage];
  for (const store of stores) {
    let raw: string | null = null;
    try {
      raw = store?.getItem(PREVIEW_DRAFT_KEY) ?? null;
    } catch {
      continue;
    }
    if (!raw) continue;
    try {
      const parsed: unknown = JSON.parse(raw);
      const plan = parsed && typeof parsed === "object"
        ? cleanPlan((parsed as { plan?: unknown }).plan ?? parsed)
        : null;
      if (plan) return plan;
    } catch {
      // Not a draft (or not JSON): try the next store.
    }
  }
  return null;
}

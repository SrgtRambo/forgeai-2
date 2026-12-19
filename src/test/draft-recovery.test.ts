import { describe, expect, it } from "vitest";
import { clearBriefDraft, loadBriefDraft, saveBriefDraft } from "@/lib/draft-recovery";
import { emptyRequest } from "@/lib/website-request";

function mem() {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) };
}
const brief = () => ({ ...emptyRequest(), name: "Harbour Bikes", description: "Bike repair shop" });

describe("brief draft recovery", () => {
  it("restores the same account's brief after a reload", () => {
    const s = mem();
    expect(saveBriefDraft("u1", brief(), s)).toBe(true);
    expect(loadBriefDraft("u1", s)?.name).toBe("Harbour Bikes");
  });
  it("never offers one account's brief to another, and drops it", () => {
    const s = mem();
    saveBriefDraft("u1", brief(), s);
    expect(loadBriefDraft("u2", s)).toBeNull();
    expect(loadBriefDraft("u1", s)).toBeNull();
  });
  it("ignores empty briefs, old, damaged or unversioned data", () => {
    const s = mem();
    expect(saveBriefDraft("u1", emptyRequest(), s)).toBe(false);
    saveBriefDraft("u1", brief(), s, 0);
    expect(loadBriefDraft("u1", s, 25 * 3600 * 1000)).toBeNull();
    s.setItem("forge.draft-brief", "{not json");
    expect(loadBriefDraft("u1", s)).toBeNull();
    s.setItem("forge.draft-brief", JSON.stringify({ v: 0, userId: "u1", savedAt: Date.now(), request: brief() }));
    expect(loadBriefDraft("u1", s)).toBeNull();
  });
  it("discard clears, signed-out saves nothing, blocked storage is safe", () => {
    const s = mem();
    expect(saveBriefDraft(null, brief(), s)).toBe(false);
    saveBriefDraft("u1", brief(), s); clearBriefDraft(s);
    expect(loadBriefDraft("u1", s)).toBeNull();
    const blocked = { getItem() { throw new Error("x"); }, setItem() { throw new Error("x"); }, removeItem() { throw new Error("x"); } };
    expect(saveBriefDraft("u1", brief(), blocked)).toBe(false);
    expect(loadBriefDraft("u1", blocked)).toBeNull();
    expect(() => clearBriefDraft(blocked)).not.toThrow();
  });
});

import { attemptOutcome, briefFingerprint, clearPendingAttempt, loadPendingAttempt, savePendingAttempt } from "@/lib/draft-recovery";
describe("unresolved generation attempt", () => {
  const ID = "r-0123456789abcdef0123456789abcdef";
  it("survives a reload for the same account and brief", () => {
    const s = mem();
    expect(savePendingAttempt("u1", ID, brief(), false, s)).toBe(true);
    expect(loadPendingAttempt("u1", brief(), s)).toEqual({ requestId: ID, held: false });
  });
  it("is dropped for another account, a changed brief, after the TTL, and when cleared", () => {
    const s = mem();
    savePendingAttempt("u1", ID, brief(), false, s, 0);
    expect(loadPendingAttempt("u2", brief(), s, 1)).toBeNull();
    expect(loadPendingAttempt("u1", brief(), s, 1)).toBeNull(); // removed by the mismatch
    savePendingAttempt("u1", ID, brief(), false, s, 0);
    expect(loadPendingAttempt("u1", { ...brief(), name: "Other" }, s, 1)).toBeNull();
    savePendingAttempt("u1", ID, brief(), false, s, 0);
    expect(loadPendingAttempt("u1", brief(), s, 3 * 3600 * 1000)).toBeNull();
    savePendingAttempt("u1", ID, brief(), false, s);
    clearPendingAttempt(s);
    expect(loadPendingAttempt("u1", brief(), s)).toBeNull();
  });
  it("rejects malformed ids, stores no token or result, and tolerates blocked storage", () => {
    const s = mem();
    expect(savePendingAttempt("u1", "short", brief(), false, s)).toBe(false);
    savePendingAttempt("u1", ID, brief(), true, s);
    expect(s.getItem("forge.pending-attempt")).not.toMatch(/token|plan|Bearer/i);
    expect(loadPendingAttempt("u1", brief(), s)?.held).toBe(true);
    expect(savePendingAttempt("u1", ID, brief(), false, null)).toBe(false);
    expect(briefFingerprint(brief())).toBe(briefFingerprint(brief()));
  });
  it("classifies outcomes distinctly", () => {
    expect(attemptOutcome(null, null)).toBe("keep");
    expect(attemptOutcome(200, {})).toBe("clear");
    expect(attemptOutcome(500, {})).toBe("keep");
    expect(attemptOutcome(502, null)).toBe("keep");
    expect(attemptOutcome(503, { spendStarted: false })).toBe("clear");
    expect(attemptOutcome(429, { spendStarted: false })).toBe("clear");
    expect(attemptOutcome(409, { state: "pending", spendStarted: false })).toBe("hold");
    expect(attemptOutcome(409, { state: "processed" })).toBe("hold");
    expect(attemptOutcome(400, {})).toBe("clear");
  });
});

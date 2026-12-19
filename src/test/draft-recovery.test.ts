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

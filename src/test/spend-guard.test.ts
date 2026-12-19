// Durable spend guard: reserve/settle semantics (an in-memory fake that mirrors
// docs/deferred/forge_spend_reservations.sql), the Supabase adapter's fail-closed
// mapping, and generation/edit wiring. No database, no provider.
import { beforeEach, describe, expect, it } from "vitest";
import {
  createSupabaseSpendGuard, gateSpend, usdToMicroCeil, type ReserveOutcome, type SpendGuard,
} from "../lib/daily-spend.server";
import { handleGenerate, resetCooldowns, type Deps } from "../lib/forge-generate.server";
import { northsideRequest } from "./northside-plan-fixture";

// Shared in-memory "database": integer micro-dollars, one serialized critical section.
class FakeGuard implements SpendGuard {
  total = new Map<string, number>();
  res = new Map<string, { owner: string; endpoint: string; hash: string; day: string; reserved: number; settled: boolean }>();
  reserves = 0; settles = 0;
  fail: ReserveOutcome | null = null;
  async reserve(a: Parameters<SpendGuard["reserve"]>[0]): Promise<ReserveOutcome> {
    this.reserves++;
    if (this.fail) return this.fail;
    const r = this.res.get(a.requestId);
    if (r) {
      if (r.owner !== a.ownerId || r.endpoint !== a.endpoint || r.hash !== a.inputHash) return { status: "binding_mismatch" };
      if (r.day !== a.day) return { status: "stale_day" };
      return { status: r.settled ? "replay_settled" : "replay_pending" };
    }
    const cur = this.total.get(a.day) ?? 0;
    const hold = usdToMicroCeil(a.reserveUsd);
    if (cur + hold > Math.round(a.capUsd * 1e6)) return { status: "cap_exceeded", totalUsd: cur / 1e6 };
    this.res.set(a.requestId, { owner: a.ownerId, endpoint: a.endpoint, hash: a.inputHash, day: a.day, reserved: hold, settled: false });
    this.total.set(a.day, cur + hold);
    return { status: "reserved", totalUsd: (cur + hold) / 1e6 };
  }
  async settle(a: Parameters<SpendGuard["settle"]>[0]): Promise<boolean> {
    this.settles++;
    const r = this.res.get(a.requestId);
    if (!r || r.owner !== a.ownerId) return false;
    if (r.settled) return true;
    r.settled = true;
    this.total.set(r.day, Math.max(0, (this.total.get(r.day) ?? 0) - r.reserved + Math.round(a.actualUsd * 1e6)));
    return true;
  }
}

const noon = () => Date.UTC(2026, 11, 15, 12, 0, 0);
const ID1 = "r-aaaaaaaaaaaaaaaaaaaaaaaa";
const ID2 = "r-bbbbbbbbbbbbbbbbbbbbbbbb";
const reqWith = (requestId?: string, request = northsideRequest()) => new Request("http://x/api", {
  method: "POST", headers: { authorization: "Bearer t" }, body: JSON.stringify({ request, ...(requestId ? { requestId } : {}) }),
});
const answer = () => new Response(JSON.stringify({ choices: [{ finish_reason: "stop", message: { content: "not json" } }], usage: { prompt_tokens: 2000, completion_tokens: 2000 } }), { status: 200 });
const mk = (guard: SpendGuard | undefined, over: Partial<Deps> = {}, post: () => Response | Promise<Response> = answer) => {
  const seen: string[] = [];
  const d: Deps = {
    env: (n) => ({ OPENROUTER_API_KEY: "k" } as Record<string, string>)[n],
    fetch: (async (u: string) => { seen.push(u); return post(); }) as unknown as typeof fetch,
    authenticate: async () => "u1", claim: async () => "ok", now: noon, costCapUsd: 0.05, dailySpendCapUsd: 1,
    ...(guard ? { spendGuard: guard } : {}), ...over,
  };
  return { d, seen };
};
beforeEach(() => resetCooldowns());

describe("gateSpend", () => {
  const base = { capUsd: 1, nowMs: noon(), ownerId: "u1", endpoint: "e", normalizedInput: "x", reserveUsd: 0.05 };
  it("is unguarded with no guard or a disabled cap", async () => {
    expect((await gateSpend({ ...base, guard: undefined, requestId: ID1 })).kind).toBe("unguarded");
    expect((await gateSpend({ ...base, guard: new FakeGuard(), capUsd: 0, requestId: ID1 })).kind).toBe("unguarded");
  });
  it("rejects a malformed request id before touching the ledger", async () => {
    const g = new FakeGuard();
    const r = await gateSpend({ ...base, guard: g, requestId: "short" });
    expect(r).toMatchObject({ kind: "refused", status: 400 });
    expect(g.reserves).toBe(0);
  });
  it("exact cap is allowed, one ledger unit over is denied", async () => {
    const g = new FakeGuard(); g.total.set("2026-12-15", 950_000);
    expect((await gateSpend({ ...base, guard: g, requestId: ID1 })).kind).toBe("budget");
    const g2 = new FakeGuard(); g2.total.set("2026-12-15", 950_001);
    expect(await gateSpend({ ...base, guard: g2, requestId: ID1 })).toMatchObject({ kind: "refused", status: 429 });
  });
  it("same id replays are pending then processed; changed input, other owner and a new day are refused", async () => {
    const g = new FakeGuard();
    const b = await gateSpend({ ...base, guard: g, requestId: ID1 });
    expect(await gateSpend({ ...base, guard: g, requestId: ID1 })).toMatchObject({ status: 409, body: { state: "pending", spendStarted: false } });
    if (b.kind === "budget") await b.daily.settle();
    expect(await gateSpend({ ...base, guard: g, requestId: ID1 })).toMatchObject({ status: 409, body: { state: "processed" } });
    expect(await gateSpend({ ...base, guard: g, requestId: ID1, normalizedInput: "y" })).toMatchObject({ status: 422 });
    expect(await gateSpend({ ...base, guard: g, requestId: ID1, ownerId: "u2" })).toMatchObject({ status: 422 });
    expect(await gateSpend({ ...base, guard: g, requestId: ID1, nowMs: noon() + 86_400_000 })).toMatchObject({ status: 409, body: { state: "stale" } });
  });
  it("concurrent identical requests reserve once", async () => {
    const g = new FakeGuard();
    const rs = await Promise.all([1, 2, 3].map(() => gateSpend({ ...base, guard: g, requestId: ID1 })));
    expect(rs.filter((r) => r.kind === "budget")).toHaveLength(1);
    expect(g.total.get("2026-12-15")).toBe(50_000);
  });
  it("settlement is idempotent and replaces the hold with actual spend", async () => {
    const g = new FakeGuard();
    const b = await gateSpend({ ...base, guard: g, requestId: ID1 });
    if (b.kind !== "budget") throw new Error("expected budget");
    b.daily.beginAttempt(0.05); b.daily.record(0.0026, "a");
    await b.daily.settle(); await b.daily.settle();
    expect(g.settles).toBe(1);
    expect(g.total.get("2026-12-15")).toBe(2600);
  });
  it("an ambiguous attempt (no usage recorded) settles at its projected worst case", async () => {
    const g = new FakeGuard();
    const b = await gateSpend({ ...base, guard: g, requestId: ID1 });
    if (b.kind !== "budget") throw new Error("expected budget");
    b.daily.beginAttempt(0.03);
    await b.daily.settle();
    expect(g.total.get("2026-12-15")).toBe(30_000);
  });
  it("a refused provider call settles at zero", async () => {
    const g = new FakeGuard();
    const b = await gateSpend({ ...base, guard: g, requestId: ID1 });
    if (b.kind !== "budget") throw new Error("expected budget");
    b.daily.beginAttempt(0.03); b.daily.attemptRefused();
    await b.daily.settle();
    expect(g.total.get("2026-12-15")).toBe(0);
  });
  it.each([["missing_schema", /launch precondition/], ["busy", /busy/], ["error", /could not be completed/]] as const)("fails closed with 503 when the ledger is %s", async (reason, re) => {
    const g = new FakeGuard(); g.fail = { status: "unavailable", reason };
    const r = await gateSpend({ ...base, guard: g, requestId: ID1 });
    expect(r).toMatchObject({ kind: "refused", status: 503, body: { spendStarted: false } });
    if (r.kind === "refused") expect(String(r.body.error)).toMatch(re);
  });
});

describe("createSupabaseSpendGuard", () => {
  const args = { day: "2026-12-15", requestId: ID1, ownerId: "u1", endpoint: "e", inputHash: "h", reserveUsd: 0.05, capUsd: 1 };
  it("maps a missing function/table to missing_schema, a lock error to busy, and a throw to error", async () => {
    expect(await createSupabaseSpendGuard(async () => ({ data: null, error: { message: "Could not find the function public.forge_spend_reserve (PGRST202)" } })).reserve(args)).toEqual({ status: "unavailable", reason: "missing_schema" });
    expect(await createSupabaseSpendGuard(async () => ({ data: null, error: { message: "canceling statement due to lock timeout" } })).reserve(args)).toEqual({ status: "unavailable", reason: "busy" });
    expect(await createSupabaseSpendGuard(async () => { throw new Error("net"); }).reserve(args)).toEqual({ status: "unavailable", reason: "error" });
    expect(await createSupabaseSpendGuard(async () => ({ data: { status: "weird" }, error: null })).reserve(args)).toEqual({ status: "unavailable", reason: "error" });
  });
  it("sends integer micro-dollars and maps statuses", async () => {
    let sent: Record<string, unknown> = {};
    const g = createSupabaseSpendGuard(async (_f, a) => { sent = a; return { data: { status: "reserved", total_micro: 50_000 }, error: null }; });
    expect(await g.reserve({ ...args, reserveUsd: 0.1 + 0.2, capUsd: 0.3 })).toEqual({ status: "reserved", totalUsd: 0.05 });
    expect(sent.p_reserve_micro).toBe(300_000);
    expect(sent.p_cap_micro).toBe(300_000);
  });
  it("settle reports false on error and true when settled or already settled", async () => {
    expect(await createSupabaseSpendGuard(async () => ({ data: null, error: { message: "x" } })).settle({ day: "d", requestId: ID1, ownerId: "u", actualUsd: 0 })).toBe(false);
    expect(await createSupabaseSpendGuard(async () => ({ data: { status: "already_settled" }, error: null })).settle({ day: "d", requestId: ID1, ownerId: "u", actualUsd: 0 })).toBe(true);
  });
});

describe("handleGenerate with the guard", () => {
  it("the same request id sent again (a new invocation) never reaches a provider and counts once", async () => {
    const g = new FakeGuard();
    const m1 = mk(g); await handleGenerate(reqWith(ID1), m1.d);
    const after1 = g.total.get("2026-12-15");
    expect(m1.seen.length).toBeGreaterThan(0);
    const m2 = mk(g); const r2 = await handleGenerate(reqWith(ID1), m2.d);
    expect(r2.status).toBe(409);
    expect(((await r2.json()) as { state: string }).state).toBe("processed");
    expect(m2.seen).toHaveLength(0);
    expect(g.total.get("2026-12-15")).toBe(after1);
  });
  it("distinct ids count separately", async () => {
    const g = new FakeGuard();
    await handleGenerate(reqWith(ID1), mk(g).d);
    const one = g.total.get("2026-12-15") as number;
    await handleGenerate(reqWith(ID2), mk(g).d);
    expect(g.total.get("2026-12-15")).toBe(one * 2);
    expect(g.res.size).toBe(2);
  });
  it("a changed brief under the same id is refused before any provider", async () => {
    const g = new FakeGuard();
    await handleGenerate(reqWith(ID1), mk(g).d);
    const m = mk(g);
    const other = { ...northsideRequest(), name: "Somewhere Else Entirely" };
    expect((await handleGenerate(reqWith(ID1, other), m.d)).status).toBe(422);
    expect(m.seen).toHaveLength(0);
  });
  it("an unaffordable reservation is refused with 429 before any provider", async () => {
    const g = new FakeGuard(); g.total.set("2026-12-15", 960_000);
    const m = mk(g);
    expect((await handleGenerate(reqWith(ID1), m.d)).status).toBe(429);
    expect(m.seen).toHaveLength(0);
  });
  it("fails closed with 503 and calls no provider when the ledger is unavailable", async () => {
    const g = new FakeGuard(); g.fail = { status: "unavailable", reason: "missing_schema" };
    const m = mk(g);
    const r = await handleGenerate(reqWith(ID1), m.d);
    expect(r.status).toBe(503);
    expect(((await r.json()) as { spendStarted: boolean }).spendStarted).toBe(false);
    expect(m.seen).toHaveLength(0);
  });
  it("a failed usage claim settles the reservation at zero", async () => {
    const g = new FakeGuard();
    const m = mk(g, { claim: async () => "user_limit" });
    expect((await handleGenerate(reqWith(ID1), m.d)).status).toBe(429);
    expect(m.seen).toHaveLength(0);
    expect(g.total.get("2026-12-15")).toBe(0);
  });
  it("a disabled cap skips the guard entirely", async () => {
    const g = new FakeGuard();
    await handleGenerate(reqWith(ID1), mk(g, { dailySpendCapUsd: 0 }).d);
    expect(g.reserves).toBe(0);
  });
});

import { attemptOutcome } from "../lib/draft-recovery";
describe("same attempt id across a ledger-unavailable 503", () => {
  it("network failure -> ledger 503 -> same id -> 409; at most one charge", async () => {
    const g = new FakeGuard();
    // 1. the first request reserved and ran, but its answer never reached the browser (network drop).
    const first = mk(g); await handleGenerate(reqWith(ID1), first.d);
    const charged = g.total.get("2026-12-15");
    // 2. the retry hits an unreadable ledger: 503, nothing run by THIS request.
    g.fail = { status: "unavailable", reason: "error" };
    const m2 = mk(g); const r2 = await handleGenerate(reqWith(ID1), m2.d);
    const b2 = (await r2.json()) as { state: string; spendStarted: boolean; error: string };
    expect(r2.status).toBe(503); expect(b2.spendStarted).toBe(false); expect(m2.seen).toHaveLength(0);
    expect(b2.error).not.toMatch(/nothing was spent/i);
    // the client must keep the SAME id for this answer (not clear it)
    expect(attemptOutcome(r2.status, b2)).toBe("keep");
    // 3. ledger recovers; the same id is answered 409 and never reaches a provider
    g.fail = null;
    const m3 = mk(g); const r3 = await handleGenerate(reqWith(ID1), m3.d);
    expect(r3.status).toBe(409); expect(m3.seen).toHaveLength(0);
    expect(attemptOutcome(r3.status, (await r3.json()) as never)).toBe("hold");
    expect(g.total.get("2026-12-15")).toBe(charged);
    expect(g.res.size).toBe(1);
  });
  it("other guard refusals (429, 400) still clear the id", () => {
    expect(attemptOutcome(429, { spendStarted: false })).toBe("clear");
    expect(attemptOutcome(503, { spendStarted: false })).toBe("clear");
    expect(attemptOutcome(503, { state: "ledger_unavailable", spendStarted: false })).toBe("keep");
  });
});

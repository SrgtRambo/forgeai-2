// Tests for the daily spend cap (see src/lib/daily-spend.server.ts):
// the cap resolution, the UTC-day math, the budget against a fake
// ledger, the Supabase store's fail-open mapping, and the cap wired
// into generation and the edit chat with fake stores. No live
// database, no network to any provider.
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  DAILY_SPEND_CAP_USD, DailySpendBudget, createSupabaseDailySpendStore, resolveDailySpendCapUsd, secondsUntilUtcMidnight, utcDayString,
  type DailySpendStore,
} from "../lib/daily-spend.server";
import {
  OPENROUTER_URL, handleGenerate, resetCooldowns, type Deps,
} from "../lib/forge-generate.server";
import { createEditHandler, type EditDeps } from "../lib/forge-edit.server";
import { emptyRequest } from "../lib/website-request";
import { northsidePlan, northsideRequest } from "./northside-plan-fixture";
import type { SubmissionsDb } from "../lib/site-submissions.server";

// ── Fake ledger ─────────────────────────────────────────────────────
// total is today's recorded spend when the run starts (null = the
// ledger cannot be read). addSpend is the atomic RPC: it advances the
// total and returns it.
class FakeStore implements DailySpendStore {
  total: number | null;
  adds: Array<{ day: string; cost: number }> = [];
  failReads = false;
  failWrites = false;
  constructor(total: number | null) {
    this.total = total;
  }
  async spentToday(_day: string): Promise<number | null> {
    if (this.failReads) throw new Error("ledger down");
    return this.total;
  }
  async addSpend(day: string, cost: number): Promise<number | null> {
    if (this.failWrites) throw new Error("ledger down");
    this.adds.push({ day, cost });
    this.total = (this.total ?? 0) + cost;
    return this.total;
  }
}

describe("resolveDailySpendCapUsd", () => {
  const env = (v: string | undefined) => () => v;
  it("defaults to $1.00 a day", () => {
    expect(DAILY_SPEND_CAP_USD).toBe(1);
    expect(resolveDailySpendCapUsd(env(undefined))).toBe(1);
  });
  it("takes the env var when set", () => {
    expect(resolveDailySpendCapUsd(env("2.5"))).toBe(2.5);
  });
  it("treats 0 as disabled, in env and override alike", () => {
    expect(resolveDailySpendCapUsd(env("0"))).toBe(0);
    expect(resolveDailySpendCapUsd(env(undefined), 0)).toBe(0);
  });
  it("falls back to the default on a missing, unparseable, or negative value", () => {
    expect(resolveDailySpendCapUsd(env(""))).toBe(1);
    expect(resolveDailySpendCapUsd(env("soon"))).toBe(1);
    expect(resolveDailySpendCapUsd(env("-5"))).toBe(1);
    expect(resolveDailySpendCapUsd(env(undefined), -1)).toBe(1);
  });
  it("lets a per-call override win over the env var", () => {
    expect(resolveDailySpendCapUsd(env("2.5"), 0.25)).toBe(0.25);
  });
});

describe("UTC day math", () => {
  it("keys the ledger by the UTC calendar day, not local time", () => {
    // 23:30 in Denver on Dec 4 is already Dec 5 in UTC.
    expect(utcDayString(Date.parse("2026-12-04T23:30:00-07:00"))).toBe("2026-12-05");
    expect(utcDayString(Date.parse("2026-12-05T00:00:00Z"))).toBe("2026-12-05");
    expect(utcDayString(Date.parse("2026-12-05T23:59:59Z"))).toBe("2026-12-05");
  });
  it("waits until UTC midnight, not a fixed hour", () => {
    expect(secondsUntilUtcMidnight(Date.parse("2026-12-15T12:00:00Z"))).toBe(43200);
    expect(secondsUntilUtcMidnight(Date.parse("2026-12-15T23:59:00Z"))).toBe(60);
  });
});

describe("DailySpendBudget", () => {
  it("is unenforced with no store, a 0 cap, or an unreadable ledger", async () => {
    const noStore = await DailySpendBudget.load(1, undefined, "2026-12-15");
    expect(noStore.enforced).toBe(false);
    expect(noStore.spentUsd).toBeNull();
    const disabled = await DailySpendBudget.load(0, new FakeStore(0.5), "2026-12-15");
    expect(disabled.enforced).toBe(false);
    const unreadable = await DailySpendBudget.load(1, new FakeStore(null), "2026-12-15");
    expect(unreadable.enforced).toBe(false);
    expect(unreadable.spentUsd).toBeNull();
    const throwing = new FakeStore(0.5);
    throwing.failReads = true;
    const failed = await DailySpendBudget.load(1, throwing, "2026-12-15");
    expect(failed.enforced).toBe(false);
    // A failed read never throws out of load: the run proceeds.
  });
  it("binds when the accounted total plus the projection passes the cap", async () => {
    const b = await DailySpendBudget.load(1, new FakeStore(0.99), "2026-12-15");
    expect(b.enforced).toBe(true);
    expect(b.spentUsd).toBe(0.99);
    expect(b.wouldExceed(0.0069)).toBe(false);
    expect(b.wouldExceed(0.0101)).toBe(true);
    // Exactly at the cap is not over it.
    expect(b.wouldExceed(0.01)).toBe(false);
    // A free provider never trips it, even at the cap.
    expect(b.wouldExceed(0)).toBe(false);
  });
  it("does not double count a run's own recorded spend (retries)", async () => {
    const store = new FakeStore(0.4);
    const b = await DailySpendBudget.load(1, store, "2026-12-15");
    await b.record(0.2, "a1"); // ledger total 0.6
    expect(b.spentUsd).toBeCloseTo(0.6, 6);
    // 0.6 + 0.4 = exactly at cap: allowed (old code added 0.2 again and blocked).
    expect(b.wouldExceed(0.4)).toBe(false);
    expect(b.wouldExceed(0.41)).toBe(true);
    await b.record(0.2, "a2"); // distinct attempt counts separately
    expect(store.adds).toHaveLength(2);
    expect(b.spentUsd).toBeCloseTo(0.8, 6);
    expect(b.wouldExceed(0.2)).toBe(false);
    expect(b.wouldExceed(0.21)).toBe(true);
  });
  it("floating-point sums at the cap are allowed; one ledger unit over is blocked", async () => {
    expect(0.1 + 0.2 > 0.3).toBe(true); // the JS artefact this guards against
    const a = await DailySpendBudget.load(0.3, new FakeStore(0.1), "2026-12-15");
    expect(a.wouldExceed(0.2)).toBe(false);
    expect(a.wouldExceed(0.200001)).toBe(true);
    const b = await DailySpendBudget.load(0.3, new FakeStore(0.07), "2026-12-15");
    expect(b.wouldExceed(0.23)).toBe(false);
    expect(b.wouldExceed(0.230001)).toBe(true);
    const c = await DailySpendBudget.load(1, new FakeStore(0.5), "2026-12-15");
    expect(c.wouldExceed(0.4)).toBe(false); // non-boundary
    expect(c.wouldExceed(0.6)).toBe(true);
  });
  it("a failed write followed by a success never lowers or recounts the accounted total", async () => {
    const store = new FakeStore(0.3);
    const b = await DailySpendBudget.load(1, store, "2026-12-15");
    store.failWrites = true;
    await b.record(0.2, "a"); // not in ledger; local 0.5
    store.failWrites = false;
    await b.record(0.1, "b"); // ledger total 0.4 (lacks the 0.2) -> accounted 0.6
    expect(b.spentUsd).toBeCloseTo(0.6, 6);
    expect(b.wouldExceed(0.4)).toBe(false);
    expect(b.wouldExceed(0.41)).toBe(true);
  });
  it("posts a replayed attempt key once, and still counts free attempts as allowed at the cap", async () => {
    const store = new FakeStore(0.5);
    const b = await DailySpendBudget.load(1, store, "2026-12-15");
    await b.record(0.5, "same");
    await b.record(0.5, "same");
    expect(store.adds).toHaveLength(1);
    expect(b.spentUsd).toBeCloseTo(1, 6);
    expect(b.wouldExceed(0.01)).toBe(true);
    expect(b.wouldExceed(0)).toBe(false);
  });
  it("advances locally once when a ledger write fails, never twice", async () => {
    const store = new FakeStore(0.3);
    const b = await DailySpendBudget.load(1, store, "2026-12-15");
    store.failWrites = true;
    await b.record(0.2, "x");
    expect(b.spentUsd).toBeCloseTo(0.5, 6);
    expect(b.wouldExceed(0.5)).toBe(false);
    expect(b.wouldExceed(0.51)).toBe(true);
  });
  it("never trips when unenforced", async () => {
    const b = await DailySpendBudget.load(1, undefined, "2026-12-15");
    expect(b.wouldExceed(100)).toBe(false);
  });
  it("records spend and adopts the ledger's authoritative total", async () => {
    const store = new FakeStore(0.1);
    const b = await DailySpendBudget.load(1, store, "2026-12-15");
    await b.record(0.0026);
    expect(store.adds).toEqual([{ day: "2026-12-15", cost: 0.0026 }]);
    expect(b.spentUsd).toBeCloseTo(0.1026, 6);
    // Free attempts record nothing.
    await b.record(0);
    expect(store.adds).toHaveLength(1);
  });
  it("still records when the opening read failed, and enforces once the total is known", async () => {
    const store = new FakeStore(0.5);
    store.failReads = true;
    const b = await DailySpendBudget.load(1, store, "2026-12-15");
    expect(b.enforced).toBe(false);
    await b.record(0.01);
    expect(store.total).toBeCloseTo(0.51, 6);
    expect(b.spentUsd).toBeCloseTo(0.51, 6);
    expect(b.enforced).toBe(true);
  });
  it("a failed record never throws and keeps the local total", async () => {
    const store = new FakeStore(0.1);
    store.failWrites = true;
    const b = await DailySpendBudget.load(1, store, "2026-12-15");
    await b.record(0.0026);
    expect(b.spentUsd).toBeCloseTo(0.1026, 6);
  });
});

describe("createSupabaseDailySpendStore", () => {
  const rpc = (data: unknown, error: { message: string } | null = null, throws = false) =>
    async (fn: string, args: Record<string, unknown>) => {
      if (throws) throw new Error("network down");
      void fn; void args;
      return { data, error };
    };
  it("reads and adds through the two RPCs", async () => {
    const calls: Array<[string, Record<string, unknown>]> = [];
    const store = createSupabaseDailySpendStore(async (fn, args) => {
      calls.push([fn, args]);
      return { data: fn === "forge_daily_spend_total" ? 0.4 : 0.4026, error: null };
    });
    expect(await store.spentToday("2026-12-15")).toBe(0.4);
    expect(await store.addSpend("2026-12-15", 0.0026)).toBe(0.4026);
    expect(calls).toEqual([
      ["forge_daily_spend_total", { p_day: "2026-12-15" }],
      ["forge_daily_spend_add", { p_day: "2026-12-15", p_cost_usd: 0.0026 }],
    ]);
  });
  it("fails open on a missing table, on any other ledger error, and on a throw", async () => {
    const missing = createSupabaseDailySpendStore(rpc(null, { message: 'relation "public.forge_daily_spend" does not exist' }));
    expect(await missing.spentToday("2026-12-15")).toBeNull();
    const missingCode = createSupabaseDailySpendStore(rpc(null, { message: "42P01" }));
    expect(await missingCode.addSpend("2026-12-15", 0.01)).toBeNull();
    const other = createSupabaseDailySpendStore(rpc(null, { message: "connection refused" }));
    expect(await other.spentToday("2026-12-15")).toBeNull();
    const down = createSupabaseDailySpendStore(rpc(null, null, true));
    expect(await down.spentToday("2026-12-15")).toBeNull();
  });
  it("treats a non-numeric total as unknown", async () => {
    const store = createSupabaseDailySpendStore(rpc("soon"));
    expect(await store.spentToday("2026-12-15")).toBeNull();
  });
});

// ── Generation wiring ───────────────────────────────────────────────
const noon = () => Date.parse("2026-12-15T12:00:00Z");
const answer = (usage: unknown, p: unknown = northsidePlan()) =>
  Response.json({ choices: [{ message: { content: JSON.stringify(p) } }], usage });
let photoN = 0;
const stubPhotos = () => ({
  used: () => photoN,
  lastStatus: () => "ok",
  // The title echoes the query: a canned photo whose title names the
  // subject asked for, so the images-ontopic gate passes exactly as
  // it does for a real on-topic Openverse result.
  find: async (query: string) => {
    const n = photoN++;
    return {
      kind: "photo" as const, source: "openverse" as const,
      url: `https://x.test/p${n}.jpg`, thumbUrl: `https://x.test/p${n}.jpg`,
      alt: query, title: query, creator: "Bike Lens",
      creatorUrl: null, license: "by", licenseVersion: "2.0",
      licenseUrl: "https://creativecommons.org/licenses/by/2.0/", sourceUrl: "https://example.com/photo",
    };
  },
});
const genReq = () => new Request("http://x/api", {
  method: "POST", headers: { authorization: "Bearer <redacted>" },
  body: JSON.stringify({ request: northsideRequest() }),
});
const genMk = (
  post: (u: string, init: RequestInit) => Response | Promise<Response>,
  over: Partial<Deps> = {},
) => {
  const seen: string[] = [];
  const d: Deps = {
    env: (n) => ({ OPENROUTER_API_KEY: "test-openrouter-key" } as Record<string, string>)[n],
    fetch: (async (u: string, init: RequestInit) => {
      seen.push(u);
      return post(u, init);
    }) as unknown as typeof fetch,
    photos: stubPhotos,
    authenticate: async () => "u1",
    claim: async () => "ok",
    now: noon,
    ...over,
  };
  return { d, seen };
};

beforeEach(() => {
  resetCooldowns();
  photoN = 0;
});

describe("daily spend cap in generation", () => {
  it("429s before any provider call when today is already at the cap", async () => {
    const store = new FakeStore(1);
    const { d, seen } = genMk(() => answer({ prompt_tokens: 2000, completion_tokens: 2000 }), { dailySpend: store });
    const r = await handleGenerate(genReq(), d);
    const body = await r.json();
    expect(r.status).toBe(429);
    expect(r.headers.get("Retry-After")).toBe("43200");
    expect(body.error).toMatch(/\$1\.00 daily limit/);
    expect(body.error).toMatch(/\$1\.00\) has reached/);
    expect(seen).toHaveLength(0);
    expect(store.adds).toHaveLength(0);
  });
  it("429s before the first attempt when the projection would pass the cap", async () => {
    // 0.995 spent + OpenRouter's $0.0069 projection = $1.0019 > $1.00.
    const store = new FakeStore(0.995);
    const { d, seen } = genMk(() => answer({ prompt_tokens: 2000, completion_tokens: 2000 }), { dailySpend: store });
    const r = await handleGenerate(genReq(), d);
    const body = await r.json();
    expect(r.status).toBe(429);
    expect(body.error).toMatch(/would push today's spend past the \$1\.00 daily limit/);
    expect(body.diagnostics).toContain("daily limit $1 would be passed ($0.9950 spent today)");
    expect(body.cost.dailySpentUsd).toBeCloseTo(0.995, 6);
    expect(body.cost.dailyCapUsd).toBe(1);
    expect(body.cost.dailyCapEnforced).toBe(true);
    expect(seen).toHaveLength(0);
    expect(store.adds).toHaveLength(0);
  });
  it("records a generation's spend and reports the daily total on success", async () => {
    const store = new FakeStore(0.1);
    const { d } = genMk(() => answer({ prompt_tokens: 2000, completion_tokens: 2000 }), { dailySpend: store });
    const r = await handleGenerate(genReq(), d);
    const body = await r.json();
    expect(r.status).toBe(200);
    // 2000 prompt × $0.30 + 2000 completion × $1.00 per 1M tokens.
    expect(body.cost.estimatedUsd).toBeCloseTo(0.0026, 6);
    expect(body.cost.capUsd).toBe(0.05);
    expect(body.cost.dailySpentUsd).toBeCloseTo(0.1026, 6);
    expect(body.cost.dailyCapUsd).toBe(1);
    expect(body.cost.dailyCapEnforced).toBe(true);
    expect(store.total).toBeCloseTo(0.1026, 6);
  });
  it("a fallback attempt after a bad draft posts the paid attempt once, skips the free one, and the daily total matches the ledger", async () => {
    const store = new FakeStore(0.5);
    let calls = 0;
    const usage = { prompt_tokens: 2000, completion_tokens: 2000 };
    const { d } = genMk(
      () => (++calls === 1
        ? Response.json({ choices: [{ message: { content: "not json" } }], usage })
        : answer(usage)),
      {
        dailySpend: store,
        env: (n) => ({ OPENROUTER_API_KEY: "k1", GROQ_API_KEY: "k2" } as Record<string, string>)[n],
      },
    );
    const r = await handleGenerate(genReq(), d);
    const body = await r.json();
    expect(r.status).toBe(200);
    expect(calls).toBe(2);
    expect(store.adds).toHaveLength(1); // paid attempt once; the free fallback records nothing
    const sum = store.adds.reduce((t, a) => t + a.cost, 0);
    expect(store.total).toBeCloseTo(0.5 + sum, 6);
    // One authoritative amount: the ledger total, with no cumulative run spend added again.
    expect(body.cost.dailySpentUsd).toBeCloseTo(0.5 + sum, 4);
    expect(body.cost.estimatedUsd).toBeCloseTo(sum, 4);
  });
  it("two distinct sequential generations post two separate increments, then an unaffordable estimate is blocked before any provider call", async () => {
    const store = new FakeStore(0.1);
    const usage = { prompt_tokens: 2000, completion_tokens: 2000 };
    const m1 = genMk(() => answer(usage), { dailySpend: store });
    expect((await handleGenerate(genReq(), m1.d)).status).toBe(200);
    const m2 = genMk(() => answer(usage), { dailySpend: store });
    const r2 = await handleGenerate(genReq(), m2.d);
    const b2 = await r2.json();
    expect(r2.status).toBe(200);
    expect(store.adds).toHaveLength(2);
    expect(store.adds[0]?.cost).toBeCloseTo(0.0026, 6);
    expect(store.adds[1]?.cost).toBeCloseTo(0.0026, 6);
    expect(store.total).toBeCloseTo(0.1052, 6);
    expect(b2.cost.dailySpentUsd).toBeCloseTo(0.1052, 6);
    // Ledger nearly full: the next request is refused before the provider is called.
    store.total = 0.998;
    const m3 = genMk(() => answer(usage), { dailySpend: store });
    const r3 = await handleGenerate(genReq(), m3.d);
    expect(r3.status).toBe(429);
    expect(m3.seen).toHaveLength(0);
    expect(store.adds).toHaveLength(2);
  });
  it("is unenforced without a store, and says so in the cost object", async () => {
    const { d } = genMk(() => answer({ prompt_tokens: 2000, completion_tokens: 2000 }));
    const r = await handleGenerate(genReq(), d);
    const body = await r.json();
    expect(r.status).toBe(200);
    expect(body.cost.dailySpentUsd).toBeNull();
    expect(body.cost.dailyCapUsd).toBe(1);
    expect(body.cost.dailyCapEnforced).toBe(false);
  });
  it("proceeds when the ledger cannot be read, records the spend, and adopts the total it learns", async () => {
    const store = new FakeStore(null);
    const { d } = genMk(() => answer({ prompt_tokens: 2000, completion_tokens: 2000 }), { dailySpend: store });
    const r = await handleGenerate(genReq(), d);
    const body = await r.json();
    expect(r.status).toBe(200);
    // The run started unenforced (no starting total), but the record
    // landed and returned the authoritative total, so the run ends
    // knowing today's spend — and the next run will enforce from it.
    expect(body.cost.dailySpentUsd).toBeCloseTo(0.0026, 6);
    expect(body.cost.dailyCapEnforced).toBe(true);
    expect(store.total).toBeCloseTo(0.0026, 6);
  });
});

// ── Edit-chat wiring ────────────────────────────────────────────────
const PROJECT_ID = "d6364632-522a-46ab-9704-7d80d17847bd";
function fakeDb(rows: Record<string, unknown>[]): SubmissionsDb {
  const query = {
    eq(_col: string, _value: unknown) { return query; },
    async maybeSingle() {
      return { data: rows[0] ?? null, error: null };
    },
  };
  return { from: () => ({ select: () => query }) } as unknown as SubmissionsDb;
}
const projectRow = () => ({ id: PROJECT_ID, user_id: "u1", name: "Northside Bike Works", plan: northsidePlan() });
const patch = { op: "edit-copy", pageKey: "home", sectionIndex: 0, fields: { title: "Fixed today, riding tomorrow" } };
const patchAnswer = (usage: unknown) => Response.json({
  choices: [{ finish_reason: "stop", message: { content: JSON.stringify(patch) } }], usage,
});
const editReq = () => new Request("http://x/api", {
  method: "POST", headers: { authorization: "Bearer <redacted>" },
  body: JSON.stringify({ projectId: PROJECT_ID, message: "Make the hero headline shorter." }),
});
const editMk = (
  post: (u: string, init: RequestInit) => Response | Promise<Response>,
  over: Partial<EditDeps> = {},
) => {
  const seen: string[] = [];
  const d: EditDeps = {
    env: (n) => ({ OPENROUTER_API_KEY: "test-openrouter-key" } as Record<string, string>)[n],
    fetch: (async (u: string, init: RequestInit) => {
      seen.push(u);
      return post(u, init);
    }) as unknown as typeof fetch,
    authenticate: async () => "u1",
    claim: async () => "ok",
    db: fakeDb([projectRow()]),
    now: noon,
    ...over,
  };
  return { d, seen };
};

describe("daily spend cap in edit chat", () => {
  it("429s before any provider call when today is already at the cap", async () => {
    const store = new FakeStore(1);
    const { d, seen } = editMk(() => patchAnswer({ prompt_tokens: 2000, completion_tokens: 500 }), { dailySpend: store });
    const r = await createEditHandler(d)(editReq());
    const body = await r.json();
    expect(r.status).toBe(429);
    expect(body.error).toMatch(/\$1\.00 daily limit/);
    expect(seen).toHaveLength(0);
    expect(store.adds).toHaveLength(0);
  });
  it("429s before the first attempt when the projection would pass the cap", async () => {
    // 0.998 spent + the edit's $0.0024 projection = $1.0004 > $1.00.
    const store = new FakeStore(0.998);
    const { d, seen } = editMk(() => patchAnswer({ prompt_tokens: 2000, completion_tokens: 500 }), { dailySpend: store });
    const r = await createEditHandler(d)(editReq());
    const body = await r.json();
    expect(r.status).toBe(429);
    expect(body.error).toMatch(/would push today's spend past the \$1\.00 daily limit/);
    expect(body.diagnostics).toContain("daily limit $1 would be passed ($0.9980 spent today)");
    expect(seen).toHaveLength(0);
  });
  it("records an edit's spend and reports the daily total on success", async () => {
    const store = new FakeStore(0.2);
    const { d } = editMk(() => patchAnswer({ prompt_tokens: 2000, completion_tokens: 500 }), { dailySpend: store });
    const r = await createEditHandler(d)(editReq());
    const body = await r.json();
    expect(r.status).toBe(200);
    expect(body.provider).toBe("openrouter");
    // 2000 prompt × $0.30 + 500 completion × $1.00 per 1M tokens.
    expect(body.cost.estimatedUsd).toBeCloseTo(0.0011, 6);
    expect(body.cost.dailySpentUsd).toBeCloseTo(0.2011, 6);
    expect(body.cost.dailyCapEnforced).toBe(true);
    expect(store.total).toBeCloseTo(0.2011, 6);
  });
});

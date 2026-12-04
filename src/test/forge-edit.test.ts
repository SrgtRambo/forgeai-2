// Tests for POST /api/ai/forge-site-edit (the Studio edit chat): the
// handler with an injected fake Supabase client and stubbed providers.
// No live database, no network to any provider — the stub throws on any
// URL outside the three provider endpoints. Uses the real Northside plan.
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  createEditHandler, streamEdit, EDIT_MAX_OUTPUT_TOKENS, type EditDeps,
} from "../lib/forge-edit.server";
import {
  GROQ_URL, OPENAI_URL, OPENROUTER_MODEL, OPENROUTER_URL, REGOLO_MODEL, REGOLO_URL, STREAM_HEARTBEAT_MS, resetCooldowns,
} from "../lib/forge-generate.server";
import type { SubmissionsDb } from "../lib/site-submissions.server";
import { northsidePlan } from "./northside-plan-fixture";

const PROJECT_ID = "d6364632-522a-46ab-9704-7d80d17847bd";

// ── Fake Supabase client ──────────────────────────────────────────────
// Only the chain the edit handler uses: from("forge_projects")
// .select().eq().maybeSingle().
function fakeDb(rows: Record<string, unknown>[]): SubmissionsDb {
  const query = {
    eq(_col: string, _value: unknown) { return query; },
    async maybeSingle() {
      const row = rows[0] ?? null;
      return { data: row, error: null };
    },
  };
  return { from: () => ({ select: () => query }) } as unknown as SubmissionsDb;
}

const projectRow = (over: Record<string, unknown> = {}) => ({
  id: PROJECT_ID, user_id: "u1", name: "Northside Bike Works", plan: northsidePlan(), ...over,
});

const patchAnswer = (patch: unknown) => Response.json({
  choices: [{ finish_reason: "stop", message: { content: JSON.stringify(patch) } }],
});
const garbageAnswer = () => Response.json({
  choices: [{ finish_reason: "stop", message: { content: "Sure, I changed the hero for you!" } }],
});

const req = (auth = "Bearer <redacted>", body: unknown = { projectId: PROJECT_ID, message: "Make the hero headline shorter." }) =>
  new Request("http://x/api", { method: "POST", headers: auth ? { authorization: auth } : {}, body: JSON.stringify(body) });

const mk = (
  post: (u: string, init: RequestInit) => Response | Promise<Response>,
  over: Partial<EditDeps> = {},
) => {
  const seen: Array<{ u: string; init: RequestInit }> = [];
  const claim = vi.fn(async () => "ok" as const);
  const d: EditDeps = {
    env: (n) => ({ GROQ_API_KEY: "test-groq-key", OPENROUTER_API_KEY: "test-openrouter-key", OPENAI_API_KEY: "test-openai-key" } as Record<string, string>)[n],
    fetch: (async (u: string, init: RequestInit) => {
      seen.push({ u, init });
      return post(u, init);
    }) as unknown as typeof fetch,
    authenticate: async () => "u1",
    claim,
    db: fakeDb([projectRow()]),
    ...over,
  };
  return { d, seen, claim };
};

beforeEach(() => resetCooldowns());

describe("edit chat handler", () => {
  it("refuses without auth before any provider call or claim", async () => {
    const { d, seen, claim } = mk(() => patchAnswer({ op: "remove-section", pageKey: "home", sectionIndex: 8 }));
    expect((await createEditHandler(d)(req(""))).status).toBe(401);
    expect(seen).toHaveLength(0);
    expect(claim).not.toHaveBeenCalled();
  });

  it("stops at usage caps before any provider call", async () => {
    for (const c of ["user_limit", "daily_cap"] as const) {
      const { d, seen } = mk(() => patchAnswer({ op: "remove-section", pageKey: "home", sectionIndex: 8 }), { claim: async () => c });
      expect((await createEditHandler(d)(req())).status).toBe(429);
      expect(seen).toHaveLength(0);
    }
  });

  it("refuses before claiming usage when no provider key is configured", async () => {
    const { d, claim } = mk(() => patchAnswer({}), { env: () => undefined });
    const r = await createEditHandler(d)(req());
    expect(r.status).toBe(503);
    expect((await r.json()).error).toBe("No edit provider is configured.");
    expect(claim).not.toHaveBeenCalled();
  });

  it("answers 404 for an unknown project and for a project owned by someone else", async () => {
    const { d } = mk(() => patchAnswer({}), { db: fakeDb([]) });
    expect((await createEditHandler(d)(req())).status).toBe(404);
    const { d: d2 } = mk(() => patchAnswer({}), { authenticate: async () => "someone-else" });
    expect((await createEditHandler(d2)(req())).status).toBe(404);
  });

  it("answers 400 when there is no saved draft or no saved requirements", async () => {
    const { d } = mk(() => patchAnswer({}), { db: fakeDb([projectRow({ plan: null })]) });
    const r = await createEditHandler(d)(req());
    expect(r.status).toBe(400);
    expect((await r.json()).error).toMatch(/Save the draft first/);
    const { d: d2 } = mk(() => patchAnswer({}), { db: fakeDb([projectRow({ plan: { ...northsidePlan(), request: null } })]) });
    const r2 = await createEditHandler(d2)(req());
    expect(r2.status).toBe(400);
    expect((await r2.json()).error).toMatch(/no saved requirements/);
  });

  it("answers 400 for a missing or over-long edit request", async () => {
    const { d } = mk(() => patchAnswer({}));
    expect((await createEditHandler(d)(req("Bearer <redacted>", { projectId: PROJECT_ID, message: "   " }))).status).toBe(400);
    expect((await createEditHandler(d)(req("Bearer <redacted>", { projectId: PROJECT_ID, message: "x".repeat(1001) }))).status).toBe(400);
    expect((await createEditHandler(d)(req("Bearer <redacted>", { message: "Make it shorter." }))).status).toBe(400);
  });

  it("edits through Regolo first when its key is set: the edit chat shares the generation chain", async () => {
    const patch = { op: "edit-copy", pageKey: "home", sectionIndex: 0, fields: { title: "Fixed today, riding tomorrow" } };
    const { d, seen } = mk(() => patchAnswer(patch), {
      env: (n) => ({ REGOLO_API_KEY: "test-regolo-key", GROQ_API_KEY: "test-groq-key", OPENROUTER_API_KEY: "test-openrouter-key", OPENAI_API_KEY: "test-openai-key" } as Record<string, string>)[n],
      // Pinned before the trial end (2026-12-31): after it, Regolo is
      // skipped by the R6 trial guard and this test's expectation breaks.
      now: () => Date.parse("2026-12-15T12:00:00Z"),
    });
    const r = await createEditHandler(d)(req());
    const body = await r.json();
    expect(r.status).toBe(200);
    expect(body.provider).toBe("regolo");
    expect(body.model).toBe(REGOLO_MODEL);
    expect(seen.map((s) => s.u)).toEqual([REGOLO_URL]);
    expect(body.plan.pages[0].sections[0].title).toBe("Fixed today, riding tomorrow");
    const sent = JSON.parse(seen[0]!.init.body as string);
    expect(sent.model).toBe(REGOLO_MODEL);
    // Same 1,500-token patch cap as the other providers, same Groq shape.
    expect(sent.max_tokens).toBe(EDIT_MAX_OUTPUT_TOKENS);
    expect(sent.reasoning_effort).toBe("low");
    expect(sent.temperature).toBe(0.2);
    expect(sent.seed).toBe(42);
  });

  it("applies a good patch: OpenRouter first, small output cap, merged plan plus a plain-language change list", async () => {
    const patch = { op: "edit-copy", pageKey: "home", sectionIndex: 0, fields: { title: "Fixed today, riding tomorrow" } };
    const { d, seen } = mk(() => patchAnswer(patch));
    const r = await createEditHandler(d)(req());
    const body = await r.json();
    expect(r.status).toBe(200);
    expect(body.provider).toBe("openrouter");
    expect(body.model).toBe(OPENROUTER_MODEL);
    expect(seen.map((s) => s.u)).toEqual([OPENROUTER_URL]);
    expect(body.plan.pages[0].sections[0].title).toBe("Fixed today, riding tomorrow");
    expect(body.plan.pages[0].sections[1].title).toBe("A neighbourhood bike shop");
    expect(body.changed).toEqual(["Updated the hero section on Home", "Updated the services section on Home"]);
    // The fixture's e-bike item says "certified mechanic" — a claim the
    // facts do not support, so checkPlan cuts that sentence on every edit.
    // Cutting it empties the item's whole text, so the item itself is
    // dropped too (R25). A real saved draft already passed the checks at
    // generation time, so this repair only shows up for this hand-written
    // fixture.
    expect(body.fixes).toEqual([
      "Removed 1 unsupported claim (awards, guarantees, years)",
      "Removed 1 item whose text was entirely invented, filler, or a quote",
    ]);
    expect(typeof body.score.score).toBe("number");
    expect(body.score.score).toBeGreaterThanOrEqual(90);
    expect(body.scoreWarning).toBeUndefined();
    const sent = JSON.parse(seen[0]!.init.body as string);
    expect(sent.model).toBe(OPENROUTER_MODEL);
    // A patch is a small answer: 1,500 output tokens, not the 6,000 a full draft gets.
    expect(sent.max_tokens).toBe(EDIT_MAX_OUTPUT_TOKENS);
    expect(sent.temperature).toBe(0.2);
    expect(sent.seed).toBe(42);
    expect(sent.response_format).toEqual({ type: "json_object" });
    expect(sent.messages[0].content).toContain("exactly one JSON object");
    expect(sent.messages[0].content).toContain("Change only what was asked");
    expect(sent.messages[1].content).toContain("Edit requested: Make the hero headline shorter.");
    expect(sent.messages[1].content).toContain("Current draft (JSON):");
  });

  it("retries once when the changed draft scores below the bar, then applies with a warning naming the score (R2)", async () => {
    // Removing the services section leaves the services page with two
    // sections, so pages-filled fails and the changed draft scores
    // below 90. The edit gets one correction round with the failed
    // checks named; when the retry scores below the bar too, the edit
    // still applies — the owner asked for it — but the warning says
    // the score and the failed checks plainly.
    const patch = { op: "remove-section", pageKey: "services", sectionIndex: 0 };
    const { d, seen } = mk(() => patchAnswer(patch));
    const r = await createEditHandler(d)(req());
    const body = await r.json();
    expect(r.status).toBe(200);
    expect(seen).toHaveLength(2);
    expect(seen.map((s) => s.u)).toEqual([OPENROUTER_URL, OPENROUTER_URL]);
    expect(body.score.score).toBeLessThan(90);
    expect(body.score.checks.find((c: { id: string }) => c.id === "pages-filled")!.passed).toBe(false);
    expect(body.scoreWarning).toMatch(/scores \d+ out of 100 — below the usual 90/);
    expect(body.scoreWarning).toMatch(/at least three sections/);
    expect(body.plan.pages.find((p: { key: string }) => p.key === "services")!.sections).toHaveLength(2);
    // The retry went back with the score and the failed checks named.
    const retryBody = JSON.parse(seen[1]!.init.body as string);
    expect(retryBody.messages[1].content).toMatch(/scored \d+ out of 100 — below the usual 90/);
    expect(retryBody.messages[1].content).toMatch(/at least three sections/);
  });

  it("sends earlier chat turns with the request so follow-ups make sense", async () => {
    const { d, seen } = mk(() => patchAnswer({ op: "edit-copy", pageKey: "home", sectionIndex: 0, fields: { title: "Shorter still" } }));
    const r = await createEditHandler(d)(req("Bearer <redacted>", {
      projectId: PROJECT_ID,
      message: "Shorter still.",
      history: [
        { role: "user", content: "Make the hero headline shorter." },
        { role: "assistant", content: "Updated the hero section on Home" },
      ],
    }));
    expect(r.status).toBe(200);
    const sent = JSON.parse(seen[0]!.init.body as string);
    expect(sent.messages[1].content).toContain("Earlier in this chat:");
    expect(sent.messages[1].content).toContain("You: Make the hero headline shorter.");
  });

  it("retries the same provider once on an unparsable patch, then applies the good one", async () => {
    let calls = 0;
    const { d, seen } = mk(() => {
      calls += 1;
      return calls === 1
        ? garbageAnswer()
        : patchAnswer({ op: "edit-copy", pageKey: "home", sectionIndex: 0, fields: { title: "Fixed today, riding tomorrow" } });
    });
    const r = await createEditHandler(d)(req());
    const body = await r.json();
    expect(r.status).toBe(200);
    expect(body.plan.pages[0].sections[0].title).toBe("Fixed today, riding tomorrow");
    expect(seen.map((s) => s.u)).toEqual([OPENROUTER_URL, OPENROUTER_URL]);
    const second = JSON.parse(seen[1]!.init.body as string);
    expect(second.messages[1].content).toContain("was not one patch object");
  });

  it("rejects an out-of-scope patch on every provider instead of saving a half-broken draft", async () => {
    // The patch names a section the contact page does not have (the
    // fixture's inner pages each carry two sections since 2026-12-01,
    // so no single remove deletes a whole page any more): the merge
    // cannot apply it, so the handler retries, falls through the
    // chain, and answers 503 — the saved draft is untouched throughout.
    const { d, seen } = mk(() => patchAnswer({ op: "remove-section", pageKey: "contact", sectionIndex: 9 }));
    const r = await createEditHandler(d)(req());
    const body = await r.json();
    expect(r.status).toBe(503);
    expect(body.error).toBe("That edit could not be applied. Try rewording it.");
    expect(body.diagnostics).toContain("openrouter: patch changed more than its target");
    expect(body.diagnostics).toContain("groq: patch changed more than its target");
    expect(body.diagnostics).toContain("openai: patch changed more than its target");
    expect(seen.map((s) => s.u)).toEqual([OPENROUTER_URL, OPENROUTER_URL, GROQ_URL, GROQ_URL, OPENAI_URL, OPENAI_URL]);
  });

  it("answers 422 with the check issues when the changed draft fails the checks on every provider", async () => {
    // Removing the hero leaves the home page without one: checkPlan fails,
    // the retry gets the issues back, and every provider fails the same way.
    const { d, seen } = mk(() => patchAnswer({ op: "remove-section", pageKey: "home", sectionIndex: 0 }));
    const r = await createEditHandler(d)(req());
    const body = await r.json();
    expect(r.status).toBe(422);
    expect(body.issues).toContain("The home page must open with a hero section.");
    expect(body.error).toContain("The home page must open with a hero section.");
    expect(seen.map((s) => s.u)).toEqual([OPENROUTER_URL, OPENROUTER_URL, GROQ_URL, GROQ_URL, OPENAI_URL, OPENAI_URL]);
    const second = JSON.parse(seen[1]!.init.body as string);
    expect(second.messages[1].content).toContain("The home page must open with a hero section.");
  });

  it("falls through to the next provider when one returns an HTTP error", async () => {
    const { d, seen } = mk((u) =>
      u === OPENROUTER_URL
        ? new Response("boom", { status: 500 })
        : patchAnswer({ op: "edit-copy", pageKey: "home", sectionIndex: 0, fields: { title: "Fixed today, riding tomorrow" } }),
    );
    const r = await createEditHandler(d)(req());
    const body = await r.json();
    expect(r.status).toBe(200);
    expect(body.provider).toBe("groq");
    expect(seen.map((s) => s.u)).toEqual([OPENROUTER_URL, GROQ_URL]);
  });

  it("never writes the draft back: the handler only reads forge_projects", async () => {
    const writes: string[] = [];
    const db = fakeDb([projectRow()]);
    const origFrom = db.from.bind(db);
    (db as unknown as { from: (t: string) => unknown }).from = (t: string) => {
      const q = origFrom(t) as unknown as Record<string, unknown>;
      return new Proxy(q, {
        get(target, prop) {
          if (prop === "update" || prop === "insert" || prop === "upsert" || prop === "delete") {
            writes.push(String(prop));
          }
          return (target as Record<string, unknown>)[prop as string];
        },
      });
    };
    const { d } = mk(() => patchAnswer({ op: "edit-copy", pageKey: "home", sectionIndex: 0, fields: { title: "Fixed today, riding tomorrow" } }), { db });
    const r = await createEditHandler(d)(req());
    expect(r.status).toBe(200);
    expect(writes).toEqual([]);
  });
});

describe("edit chat provider chain guards (R6)", () => {
  const patch = { op: "edit-copy", pageKey: "home", sectionIndex: 0, fields: { title: "Fixed today, riding tomorrow" } };
  const allKeys = (extra: Record<string, string> = {}): Record<string, string> => ({
    REGOLO_API_KEY: "test-regolo-key",
    GROQ_API_KEY: "test-groq-key",
    OPENROUTER_API_KEY: "test-openrouter-key",
    OPENAI_API_KEY: "test-openai-key",
    ...extra,
  });
  const beforeTrialEnd = () => Date.parse("2026-12-15T12:00:00Z");
  const afterTrialEnd = () => Date.parse("2027-01-05T12:00:00Z");

  it("skips Regolo after the trial end date and names the trial end in the diagnostics", async () => {
    const { d, seen } = mk(() => new Response("unavailable", { status: 503 }), {
      env: (n) => allKeys()[n],
      now: afterTrialEnd,
    });
    const r = await createEditHandler(d)(req());
    const body = await r.json();
    expect(r.status).toBe(503);
    expect(seen.map((s) => s.u)).toEqual([OPENROUTER_URL, GROQ_URL, OPENAI_URL]);
    expect(body.diagnostics).toContain("regolo: trial ended 2026-12-31");
  });

  it("stops an edit before the first attempt when the cost ceiling is below one attempt's projected cost", async () => {
    const { d, seen } = mk(() => patchAnswer(patch), {
      env: (n) => ({ OPENROUTER_API_KEY: "test-openrouter-key", FORGE_GENERATION_COST_CAP_USD: "0.001" } as Record<string, string>)[n],
      now: beforeTrialEnd,
    });
    const r = await createEditHandler(d)(req());
    const body = await r.json();
    expect(r.status).toBe(503);
    expect(body.error).toMatch(/more than the \$0.001 limit for one edit/);
    expect(body.diagnostics).toContain("cost ceiling $0.001 reached");
    expect(seen).toHaveLength(0);
  });

  it("skips a provider that 403s, then skips it again on the next edit without calling it", async () => {
    const { d, seen } = mk((u) => u === REGOLO_URL ? new Response("forbidden", { status: 403 }) : patchAnswer(patch), {
      env: (n) => allKeys()[n],
      now: beforeTrialEnd,
    });
    const body = await (await createEditHandler(d)(req())).json();
    expect(body.provider).toBe("openrouter");
    expect(seen.map((s) => s.u)).toEqual([REGOLO_URL, OPENROUTER_URL]);
    const body2 = await (await createEditHandler(d)(req())).json();
    expect(body2.provider).toBe("openrouter");
    expect(seen.map((s) => s.u)).toEqual([REGOLO_URL, OPENROUTER_URL, OPENROUTER_URL]);
  });
});

describe("edit chat streaming, heartbeat and time budget (R7)", () => {
  const patch = { op: "edit-copy", pageKey: "home", sectionIndex: 0, fields: { title: "Fixed today, riding tomorrow" } };
  const linesOf = async (res: Response) => (await res.text()).trim().split("\n").map((l) => JSON.parse(l));

  it("streams provider and drafting stages before the successful result", async () => {
    const { d } = mk(() => patchAnswer(patch));
    const res = await streamEdit(req(), d);
    expect(res.headers.get("content-type")).toContain("ndjson");
    const lines = await linesOf(res);
    expect(lines.map((l) => l.stage ?? "done")).toEqual(["provider", "drafting", "done"]);
    expect(lines.at(-1).status).toBe(200);
    expect(lines.at(-1).body.plan).toBeTruthy();
    expect(lines.at(-1).body.provider).toBe("openrouter");
  });

  it("streams a fallback stage when the first provider fails and the next is tried", async () => {
    const { d } = mk((u) => u === OPENROUTER_URL ? new Response("unavailable", { status: 503 }) : patchAnswer(patch));
    const res = await streamEdit(req(), d);
    const lines = await linesOf(res);
    expect(lines.map((l) => l.stage ?? "done")).toEqual(["provider", "drafting", "fallback", "provider", "drafting", "done"]);
    expect(lines.at(-1).status).toBe(200);
    expect(lines.at(-1).body.provider).toBe("groq");
  });

  it("marks the correction round as a drafting retry, never the fallback's first attempt", async () => {
    let calls = 0;
    const { d } = mk(() => {
      calls += 1;
      return calls === 1 ? garbageAnswer() : patchAnswer(patch);
    });
    const res = await streamEdit(req(), d);
    const lines = await linesOf(res);
    expect(lines.filter((l) => l.stage === "drafting")).toEqual([
      { stage: "drafting", attempt: 1, retry: false },
      { stage: "drafting", attempt: 2, retry: true },
    ]);
    expect(lines.at(-1).status).toBe(200);
  });

  it("sends a progress heartbeat while a provider is thinking", async () => {
    // The R7 failure, same shape as generation on 2026-12-01: while a slow
    // provider thinks, the stream goes silent and a proxy kills it, so the
    // Studio reports a bare "request failed" with no diagnostics.
    vi.useFakeTimers();
    try {
      let resolveFetch: (r: Response) => void = () => {};
      const fetchGate = new Promise<Response>((r) => { resolveFetch = r; });
      const { d } = mk(() => fetchGate);
      const res = await streamEdit(req(), d);
      expect(res.headers.get("content-type")).toContain("ndjson");
      const reader = res.body!.getReader();
      const dec = new TextDecoder();
      let text = "";
      const readSome = async () => {
        const { value, done } = await reader.read();
        if (value) text += dec.decode(value, { stream: true });
        return done;
      };
      await readSome();
      expect(text).toContain('"stage":"provider"');
      // The provider is still thinking one heartbeat later: a progress
      // line must have arrived without the edit finishing.
      await vi.advanceTimersByTimeAsync(STREAM_HEARTBEAT_MS + 5_000);
      for (let i = 0; i < 5 && !text.includes('"stage":"progress"'); i++) await readSome();
      expect(text).toContain('"stage":"progress"');
      // Let the run finish: the stream ends with the done line and the
      // heartbeat stops (no more progress lines after it).
      resolveFetch(patchAnswer(patch));
      let done = false;
      for (let i = 0; i < 10 && !done; i++) done = await readSome();
      expect(done).toBe(true);
      const lines = text.trim().split("\n").map((l) => JSON.parse(l));
      expect(lines.at(-1).status).toBe(200);
      expect(lines.filter((l) => l.stage === "progress")).toHaveLength(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("answers plainly, without a stream, when it stops before any stage", async () => {
    const { d } = mk(() => patchAnswer(patch));
    const res = await streamEdit(req(""), d);
    expect(res.status).toBe(401);
    expect(res.headers.get("content-type")).not.toContain("ndjson");
  });

  it("a dead provider attempt times out within the edit budget and fails honestly with diagnostics", async () => {
    // The R7 failure: a hung provider used to hold the edit for up to
    // 8 × 120s while the user stared at a spinner. With a 300ms budget
    // the attempt is cut off at the budget and the edit fails with the
    // diagnostics of what was tried — and the whole test finishes in
    // about a second of real time, not sixteen minutes.
    const hanging = (_u: string, init: RequestInit) => new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener("abort", () => {
        reject(new DOMException("The operation timed out.", "TimeoutError"));
      }, { once: true });
    });
    const { d, seen } = mk(hanging, { timeBudgetMs: 300 });
    const started = Date.now();
    const res = await streamEdit(req(), d);
    const elapsed = Date.now() - started;
    expect(elapsed).toBeLessThan(10_000);
    // Only one attempt was made: the budget ran out on it, so no other
    // provider was tried with no time left.
    expect(seen).toHaveLength(1);
    const lines = await linesOf(res);
    const last = lines.at(-1);
    expect(last.status).toBe(503);
    expect(String(last.body.diagnostics)).toMatch(/timed out/);
    expect(String(last.body.diagnostics)).toMatch(/time budget/);
    expect(String(last.body.error)).toMatch(/took too long/);
  }, 15_000);
});

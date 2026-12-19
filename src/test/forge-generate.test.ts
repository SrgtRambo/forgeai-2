import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  GROQ_MODEL, GROQ_URL, handleGenerate, KILO_MODEL, KILO_MODELS_URL, KILO_URL, OPENAI_MODEL, OPENAI_URL, OPENROUTER_MODEL, OPENROUTER_URL,
  REGOLO_MODEL, REGOLO_URL, resetCooldowns, kiloModelVerified, STREAM_HEARTBEAT_MS, streamGenerate, type Deps,
} from "../lib/forge-generate.server";
import { emptyRequest } from "../lib/website-request";

// Offline fixture: a fictional bike repair shop. Every provider response is simulated.
const request = { ...emptyRequest(), name: "Northside Bike Works", industry: "Bicycle repair", description: "Same-day repairs and tune-ups for commuters. No prices on the site.",
  audience: "Commuters", pages: ["services", "contact"], features: ["contact-form"] };
const plan = { businessName: "Northside Bike Works", tagline: "Ride in, ride home", accent: "teal", seo: { title: "Northside Bike Works", description: "Same-day bike repairs for commuters." }, pages: [
  { key: "home", label: "Home", sections: [{ type: "hero", title: "Back on the road by five", body: "Drop your bike before work.", items: [], cta: "Book a repair" }, { type: "about", title: "Built for commuters", body: "We fix what gets you to work.", items: [], cta: null }] },
  // Inner pages carry three sections and 120+ words each (2026-12-03):
  // a thinner inner page fails the pages-filled / pages-deep gates.
  // Testimonials and hours would be stripped by checkPlan here (no
  // quotes or hours in the brief), so the supports are a process list,
  // an FAQ and an about section — all from the brief's own facts.
  { key: "services", label: "Services", sections: [{ type: "services", title: "Repairs", body: "Common commuter fixes, done while you wait. Every repair starts with a free look at the bike, so you know the cost before any work begins — no surprises at pickup.", items: [{ title: "Tune-up", text: "Gears and brakes adjusted, chain cleaned and oiled, tyres pumped to the right pressure.", price: "$45" }, { title: "Puncture repair", text: "Tube replaced and tyre checked for the thorn or glass that caused it.", price: "$25" }, { title: "Brake service", text: "Pads checked and replaced, cables adjusted, levers set to your reach.", price: "$35" }], cta: null }, { type: "process", title: "How it works", body: "Three steps between you and the ride home.", items: [{ title: "Drop it off", text: "Bring the bike in before work and tell us what is wrong." }, { title: "We fix it", text: "Same-day repairs while you wait, with a call first if anything costs more than quoted." }, { title: "Ride home", text: "Pick it up on your way back, tested and ready to ride." }], cta: null }, { type: "faq", title: "Good to know", body: "", items: [{ title: "Do I need to book?", text: "No — walk-ins are welcome for a quick look, and most repairs are done the same day." }, { title: "How long does a repair take?", text: "Most repairs are done the same day, often within the hour." }], cta: null }] },
  { key: "contact", label: "Contact", sections: [{ type: "contact", title: "Get in touch", body: "Send us a message about your bike and we will get back to you the same day. Call 555-123-4567. If your bike will not ride at all, tell us in the message and we will talk through what to do next.", items: [], cta: null }, { type: "faq", title: "Good to know", body: "", items: [{ title: "Do I need to book?", text: "No — walk-ins are welcome for a quick look." }, { title: "How long does a repair take?", text: "Most repairs are done the same day." }, { title: "What should I bring?", text: "Just the bike — and your lock key if the bike is locked to something." }], cta: null }, { type: "about", title: "Visit the shop", body: "Northside Bike Works is the commuter repair shop on the north side of town. Same-day repairs and tune-ups for commuters, from a quick puncture to a full tune-up, all done by mechanics who ride to work themselves.", items: [], cta: null }] }] };
const answer = (p: unknown = plan) => Response.json({ choices: [{ message: { content: JSON.stringify(p) } }] });
const req = (auth = "Bearer t", body: unknown = { request }) => new Request("http://x/api", { method: "POST", headers: auth ? { authorization: auth } : {}, body: JSON.stringify(body) });
const listing = (over: Record<string, unknown> = {}, id = KILO_MODEL) => ({ data: [{ id, pricing: { prompt: "0", completion: "0" }, supported_parameters: ["max_tokens", "response_format"], architecture: { output_modalities: ["text"] }, ...over }] });
// The generation route fails closed when no licensed photo can be
// loaded, so the stubbed-provider tests need a photo finder too: a
// canned credited photo for any query.
let photoN = 0;
const stubPhotos = () => ({
  used: () => photoN,
  lastStatus: () => "ok",
  find: async () => {
    const n = photoN++;
    return {
      kind: "photo" as const, source: "openverse" as const,
      url: `https://x.test/p${n}.jpg`, thumbUrl: `https://x.test/p${n}.jpg`,
      alt: "A bicycle repair photo", title: "Bicycle repair", creator: "Bike Lens",
      creatorUrl: null, license: "by", licenseVersion: "2.0",
      licenseUrl: "https://creativecommons.org/licenses/by/2.0/", sourceUrl: "https://example.com/photo",
    };
  },
});
const noPhotos = () => ({ used: () => 0, lastStatus: () => "lookups 0/6; 0 usable results", find: async () => null });
const mk = (post: (u: string, init: RequestInit) => Response | Promise<Response> = () => answer(), over: Partial<Deps> = {}) => {
  const seen: Array<{ u: string; init: RequestInit }> = [];
  const d: Deps = {
    env: (n) => ({ GROQ_API_KEY: "test-groq-key", OPENROUTER_API_KEY: "test-openrouter-key", OPENAI_API_KEY: "test-openai-key" } as Record<string, string>)[n],
    fetch: (async (u: string, init: RequestInit) => {
      seen.push({ u, init });
      return post(u, init);
    }) as unknown as typeof fetch,
    photos: stubPhotos,
    authenticate: async () => "u1", claim: async () => "ok", ...over,
  };
  return { d, seen };
};
beforeEach(() => resetCooldowns());

describe("forge generation", () => {
  it("refuses without auth before any provider call or claim", async () => {
    const claim = vi.fn(async () => "ok" as const);
    const { d, seen } = mk(undefined, { claim });
    expect((await handleGenerate(req(""), d)).status).toBe(401);
    expect(seen).toHaveLength(0); expect(claim).not.toHaveBeenCalled();
  });
  it("stops at usage caps before any provider call", async () => {
    for (const c of ["user_limit", "daily_cap"] as const) {
      const { d, seen } = mk(undefined, { claim: async () => c });
      expect((await handleGenerate(req(), d)).status).toBe(429);
      expect(seen).toHaveLength(0);
    }
  });
  it("refuses before claiming usage when neither provider key is configured", async () => {
    const claim = vi.fn(async () => "ok" as const);
    const { d, seen } = mk(undefined, { env: () => undefined, claim });
    const r = await handleGenerate(req(), d);
    expect(r.status).toBe(503);
    expect((await r.json()).error).toBe("No generation provider is configured.");
    expect(seen).toHaveLength(0);
    expect(claim).not.toHaveBeenCalled();
  });
  it("names the missing keys in the diagnostics when no provider is configured", async () => {
    const { d } = mk(undefined, { env: () => undefined });
    const body = await (await handleGenerate(req(), d)).json();
    expect(body.diagnostics).toBe("regolo: no key configured; openrouter: no key configured; groq: no key configured; openai: no key configured");
  });
  it("names the failed check in the diagnostics when the usage-limit check throws", async () => {
    const { d } = mk(undefined, { claim: async () => { throw new Error("claim exploded"); } });
    const r = await handleGenerate(req(), d);
    expect(r.status).toBe(503);
    const body = await r.json();
    expect(body.error).toBe("Generation is unavailable right now. Try again shortly.");
    expect(body.diagnostics).toBe("usage-limit check failed before any provider was tried");
  });
  it("names the failed check in the diagnostics when the sign-in check throws", async () => {
    const { d } = mk(undefined, { authenticate: async () => { throw new Error("auth exploded"); } });
    const r = await handleGenerate(req(), d);
    expect(r.status).toBe(503);
    const body = await r.json();
    expect(body.error).toBe("Sign-in could not be checked right now. Try again shortly.");
    expect(body.diagnostics).toBe("sign-in check failed before any provider was tried");
  });
  it("calls Regolo first with a capped, authenticated request when its key is set", async () => {
    expect(REGOLO_MODEL).toBe("gpt-oss-120b");
    expect(REGOLO_URL).toBe("https://api.regolo.ai/v1/chat/completions");
    const { d, seen } = mk(undefined, {
      env: (n) => ({ REGOLO_API_KEY: "test-regolo-key", GROQ_API_KEY: "test-groq-key", OPENROUTER_API_KEY: "test-openrouter-key", OPENAI_API_KEY: "test-openai-key" } as Record<string, string>)[n],
      // Pinned before the trial end (2026-12-31): after it, Regolo is
      // skipped by the R6 trial guard and this test's expectation breaks.
      now: () => Date.parse("2026-12-15T12:00:00Z"),
    });
    const r = await handleGenerate(req(), d);
    const body = await r.json();
    expect(r.status).toBe(200);
    expect(body.provider).toBe("regolo");
    expect(body.model).toBe(REGOLO_MODEL);
    expect(seen.map((s) => s.u)).toEqual([REGOLO_URL]);
    const call = seen[0]!;
    expect(call.init.method).toBe("POST");
    expect(call.init.headers).toMatchObject({ authorization: "Bearer test-regolo-key", "content-type": "application/json" });
    const sent = JSON.parse(call.init.body as string);
    expect(sent.model).toBe(REGOLO_MODEL);
    // Same model as Groq, so the same 5,000-token cap and reasoning shape:
    // max_tokens + reasoning_effort low, temperature + seed. The cap was
    // raised from 4,000 (2026-12-03): a store draft carries 4–8 products
    // with prices and variants on top of the site plan.
    expect(sent.max_tokens).toBe(5000);
    expect(sent.reasoning_effort).toBe("low");
    expect(sent.response_format).toEqual({ type: "json_object" });
    expect(sent.temperature).toBe(0.2);
    expect(sent.seed).toBe(42);
  });
  it("tells the model a gallery title must describe the same photo its imageQuery describes", async () => {
    // Live 2026-12-02: the Northside draft titled gallery items "Bike on
    // lift" and "Tool wall" while their photo queries asked for something
    // plainer, so the captions promised scenes the photos never showed.
    // No text check can prove a caption matches a photo — a word-overlap
    // rule false-positives on good golden titles ("Morning bake",
    // "One-to-one session", "Study corner", "Exam plan" share no word
    // with their queries) — so the rule lives in the prompt the model
    // reads, where the title and the query are written together.
    const { d, seen } = mk();
    const r = await handleGenerate(req(), d);
    expect(r.status).toBe(200);
    const sent = JSON.parse(seen[0]!.init.body as string);
    expect(sent.messages[0].role).toBe("system");
    expect(sent.messages[0].content).toContain("must describe the same photo its imageQuery describes");
    expect(sent.messages[0].content).toContain("never promise a specific scene in the title");
  });
  it("tries OpenRouter after a Regolo failure and names Regolo in the diagnostics", async () => {
    // Every provider fails, so the final 503 carries the per-provider
    // diagnostics: Regolo's failure must be named, and the chain must
    // have tried OpenRouter right after Regolo.
    const { d, seen } = mk((u) => u === GROQ_URL ? answer() : new Response("unavailable", { status: 503 }), {
      env: (n) => ({ REGOLO_API_KEY: "test-regolo-key", GROQ_API_KEY: "test-groq-key", OPENROUTER_API_KEY: "test-openrouter-key", OPENAI_API_KEY: "test-openai-key" } as Record<string, string>)[n],
      now: () => Date.parse("2026-12-15T12:00:00Z"),
    });
    const r = await handleGenerate(req(), d);
    const body = await r.json();
    expect(r.status).toBe(200);
    expect(body.provider).toBe("groq");
    expect(seen.map((s) => s.u)).toEqual([REGOLO_URL, OPENROUTER_URL, GROQ_URL]);
    // The success body carries no diagnostics, so prove the naming on a
    // run where every provider fails and the 503 does carry them.
    const { d: d2 } = mk(() => new Response("unavailable", { status: 503 }), {
      env: (n) => ({ REGOLO_API_KEY: "test-regolo-key", GROQ_API_KEY: "test-groq-key", OPENROUTER_API_KEY: "test-openrouter-key", OPENAI_API_KEY: "test-openai-key" } as Record<string, string>)[n],
      now: () => Date.parse("2026-12-15T12:00:00Z"),
    });
    const r2 = await handleGenerate(req(), d2);
    const body2 = await r2.json();
    expect(r2.status).toBe(503);
    expect(body2.diagnostics).toContain("regolo: http 503");
    expect(body2.diagnostics).toContain("openrouter: http 503");
  });
  it("calls OpenRouter first with a capped, authenticated request and skips fallbacks on a valid draft", async () => {
    expect(OPENROUTER_MODEL).toBe("deepseek/deepseek-v3.2");
    const { d, seen } = mk();
    const r = await handleGenerate(req(), d);
    const body = await r.json();
    expect(r.status).toBe(200);
    expect(body.provider).toBe("openrouter");
    expect(body.model).toBe(OPENROUTER_MODEL);
    expect(seen.map((s) => s.u)).toEqual([OPENROUTER_URL]);
    const call = seen[0]!;
    expect(call.init.method).toBe("POST");
    expect(call.init.headers).toMatchObject({ authorization: "Bearer test-openrouter-key", "content-type": "application/json" });
    const sent = JSON.parse(call.init.body as string);
    expect(sent.model).toBe(OPENROUTER_MODEL);
    // Per-provider cap: OpenRouter gets 6,000 output tokens, and its
    // reasoning is capped so the draft is not squeezed out by thinking.
    expect(sent.max_tokens).toBe(6000);
    expect(sent.reasoning).toEqual({ effort: "low" });
    expect(sent.response_format).toEqual({ type: "json_object" });
    expect(sent.messages[1].content.length).toBeLessThanOrEqual(4000);
    // Deterministic settings: low temperature + fixed seed, and the
    // reference-first notes for the brief's category in the system prompt.
    expect(sent.temperature).toBe(0.2);
    expect(sent.seed).toBe(42);
    expect(sent.messages[0].content).toContain("Reference first");
    expect(sent.messages[0].content).toContain("bike-shop");
  });
  it("tries Groq after an OpenRouter failure and stops when Groq returns a valid draft", async () => {
    expect(GROQ_MODEL).toBe("openai/gpt-oss-120b");
    const { d, seen } = mk((u) => u === OPENROUTER_URL ? new Response("unavailable", { status: 503 }) : answer());
    const body = await (await handleGenerate(req(), d)).json();
    expect(body.provider).toBe("groq");
    expect(seen.map((s) => s.u)).toEqual([OPENROUTER_URL, GROQ_URL]);
    expect((seen[1]!.init.headers as Record<string, string>).authorization).toBe("Bearer test-groq-key");
    const groqSent = JSON.parse(seen[1]!.init.body as string);
    expect(groqSent.model).toBe(GROQ_MODEL);
    // Groq's free tier pre-charges prompt + max_tokens against 8,000 TPM:
    // prompt ≈ 2,500 + a 5,000-token cap ≈ 7,500, still under the limit.
    // The cap was raised from 4,000 (2026-12-03) so a store draft fits.
    expect(groqSent.max_tokens).toBe(5000);
    expect(groqSent.reasoning_effort).toBe("low");
    expect(groqSent.temperature).toBe(0.2);
    expect(groqSent.seed).toBe(42);
  });
  it("tries Groq after an OpenRouter timeout", async () => {
    const { d, seen } = mk((u) => {
      if (u === OPENROUTER_URL) throw new DOMException("The operation was aborted", "TimeoutError");
      return answer();
    });
    const body = await (await handleGenerate(req(), d)).json();
    expect(body.provider).toBe("groq");
    expect(seen.map((s) => s.u)).toEqual([OPENROUTER_URL, GROQ_URL]);
  });
  it("tries Groq after OpenRouter is rate-limited", async () => {
    const { d, seen } = mk((u) => u === OPENROUTER_URL
      ? new Response("{}", { status: 429, headers: { "retry-after": "30" } })
      : answer());
    const body = await (await handleGenerate(req(), d)).json();
    expect(body.provider).toBe("groq");
    expect(seen.map((s) => s.u)).toEqual([OPENROUTER_URL, GROQ_URL]);
  });
  it("retries the same provider once with the check issues, then falls to Groq if the retry still fails", async () => {
    const missing = { ...plan, pages: plan.pages.filter((p) => p.key !== "contact") };
    const { d, seen } = mk((u) => u === OPENROUTER_URL ? answer(missing) : answer());
    const body = await (await handleGenerate(req(), d)).json();
    expect(body.provider).toBe("groq");
    expect(body.warnings).toEqual([]);
    // Same-provider retry first: OpenRouter is asked twice before Groq.
    expect(seen.map((s) => s.u)).toEqual([OPENROUTER_URL, OPENROUTER_URL, GROQ_URL]);
    const retry = JSON.parse(seen[1]!.init.body as string);
    expect(retry.messages[1].content).toContain("Northside Bike Works");
    expect(retry.messages[1].content).toContain("Fix these and return the full draft again");
    expect(retry.messages[1].content).toContain("contact");
    expect(JSON.parse(seen[2]!.init.body as string).messages[1].content).toContain("Northside Bike Works");
  });
  it("succeeds on the same-provider retry when the corrected draft passes", async () => {
    const missing = { ...plan, pages: plan.pages.filter((p) => p.key !== "contact") };
    let calls = 0;
    const { d, seen } = mk((u) => {
      if (u === OPENROUTER_URL) { calls += 1; return answer(calls === 1 ? missing : plan); }
      return answer();
    });
    const r = await handleGenerate(req(), d);
    const body = await r.json();
    expect(r.status).toBe(200);
    expect(body.provider).toBe("openrouter");
    expect(seen.map((s) => s.u)).toEqual([OPENROUTER_URL, OPENROUTER_URL]);
    const retry = JSON.parse(seen[1]!.init.body as string);
    expect(retry.messages[1].content).toContain("Fix these and return the full draft again");
  });
  it("treats a truncated draft (finish_reason length) as its own outcome and moves on without retrying", async () => {
    const truncated = () => Response.json({ choices: [{ finish_reason: "length", message: { content: '{"businessName": "Northside' }, usage: { prompt_tokens: 2442, completion_tokens: 6000 } }] });
    const { d, seen } = mk((u) => u === OPENROUTER_URL ? truncated() : answer());
    const body = await (await handleGenerate(req(), d)).json();
    expect(body.provider).toBe("groq");
    // No same-provider retry for truncation: one OpenRouter call, then Groq.
    expect(seen.map((s) => s.u)).toEqual([OPENROUTER_URL, GROQ_URL]);
  });
  it("names truncation in the 503 diagnostics when every provider truncates", async () => {
    const truncated = () => Response.json({ choices: [{ finish_reason: "length", message: { content: '{"businessName": "Northside' } }] });
    const { d, seen } = mk(() => truncated());
    const r = await handleGenerate(req(), d);
    expect(r.status).toBe(503);
    const body = await r.json();
    expect(body.error).toMatch(/No provider produced a usable draft/);
    expect(body.diagnostics).toContain("openrouter: truncated");
    expect(body.diagnostics).toContain("groq: truncated");
    expect(body.diagnostics).toContain("openai: truncated");
    expect(seen).toHaveLength(3);
  });
  it("logs one structured line per attempt and summarises failures in the 503 diagnostics", async () => {
    const lines: unknown[] = [];
    const spy = vi.spyOn(console, "log").mockImplementation((...args: unknown[]) => { lines.push(args[0]); });
    try {
      const { d } = mk((u) => u === OPENROUTER_URL ? new Response("unavailable", { status: 503 }) : answer());
      const r = await handleGenerate(req(), d);
      expect(r.status).toBe(200);
      const attempts = lines.map((l) => { try { return JSON.parse(String(l)); } catch { return null; } }).filter((o) => o?.event === "forge-generate-attempt");
      expect(attempts).toHaveLength(2);
      expect(attempts[0]).toMatchObject({ provider: "openrouter", httpStatus: 503, outcome: "http_error" });
      expect(attempts[0].qualityScore).toBeNull();
      expect(attempts[1]).toMatchObject({ provider: "groq", httpStatus: 200, outcome: "ok", parseOk: true });
      expect(attempts[1].qualityScore).toBeGreaterThanOrEqual(90);
      expect(attempts[1].usage).toEqual({ prompt: null, completion: null, reasoning: null });
      expect(JSON.stringify(attempts[1])).not.toContain("test-openrouter-key");
      expect(JSON.stringify(attempts[1])).not.toContain("Northside Bike Works");

      const { d: d2 } = mk(() => new Response("unavailable", { status: 500 }));
      const r2 = await handleGenerate(req(), d2);
      expect(r2.status).toBe(503);
      const body2 = await r2.json();
      expect(body2.diagnostics).toContain("openrouter: http 500");
      expect(body2.diagnostics).toContain("groq: http 500");
      expect(body2.diagnostics).toContain("openai: http 500");
    } finally {
      spy.mockRestore();
    }
  });
  it("tries OpenAI last, after OpenRouter and Groq fail, and sends the reasoning-model request shape", async () => {
    expect(OPENAI_MODEL).toBe("gpt-5-mini");
    const { d, seen } = mk((u) => u === OPENAI_URL ? answer() : new Response("unavailable", { status: 503 }));
    const body = await (await handleGenerate(req(), d)).json();
    expect(body.provider).toBe("openai");
    expect(body.model).toBe(OPENAI_MODEL);
    expect(seen.map((s) => s.u)).toEqual([OPENROUTER_URL, GROQ_URL, OPENAI_URL]);
    const sent = JSON.parse(seen[2]!.init.body as string);
    expect(sent.model).toBe(OPENAI_MODEL);
    // gpt-5-mini rejects max_tokens (HTTP 400); it takes max_completion_tokens
    // plus a low reasoning effort so most of the budget goes to the draft.
    expect(sent.max_completion_tokens).toBe(6000);
    expect(sent.reasoning_effort).toBe("low");
    expect(sent).not.toHaveProperty("max_tokens");
    // gpt-5-mini also rejects any temperature value (reasoning models only
    // take the default), so it gets the fixed seed only.
    expect(sent.seed).toBe(42);
    expect(sent).not.toHaveProperty("temperature");
    expect((seen[2]!.init.headers as Record<string, string>).authorization).toBe("Bearer test-openai-key");
  });
  it("skips OpenAI when its key is not configured", async () => {
    const { d, seen } = mk(() => new Response("unavailable", { status: 503 }), {
      env: (n) => ({ GROQ_API_KEY: "test-groq-key", OPENROUTER_API_KEY: "test-openrouter-key" } as Record<string, string>)[n],
    });
    const r = await handleGenerate(req(), d);
    expect(r.status).toBe(503);
    expect(seen.map((s) => s.u)).toEqual([OPENROUTER_URL, GROQ_URL]);
  });
  it("stops after three candidate drafts when all providers return a noncompliant draft", async () => {
    const missing = { ...plan, pages: plan.pages.filter((p) => p.key !== "contact") };
    const { d, seen } = mk(() => answer(missing));
    const r = await handleGenerate(req(), d);
    expect(r.status).toBe(503);
    const body = await r.json();
    expect(body.error).toMatch(/No provider produced a usable draft/);
    // Best-of-N bound: three candidate drafts across providers (OpenRouter,
    // its same-provider retry, then Groq) — OpenAI is never reached, so a
    // generation costs at most three drafts instead of six.
    expect(seen.map((s) => s.u)).toEqual([OPENROUTER_URL, OPENROUTER_URL, GROQ_URL]);
    expect(body.diagnostics).toContain("openrouter: draft failed checks");
    expect(body.diagnostics).toContain("groq: draft failed checks");
    expect(body.diagnostics).toContain("candidate budget (3) reached");
  });
  it("returns the quality score and candidate list with a successful draft", async () => {
    const { d } = mk();
    const body = await (await handleGenerate(req(), d)).json();
    expect(body.quality.score).toBeGreaterThanOrEqual(90);
    expect(body.quality.checks.map((c: { id: string }) => c.id)).toContain("no-invented");
    expect(body.candidates).toEqual([{ provider: "openrouter", attempt: 1, score: body.quality.score }]);
  });
  it("composes text-first with a plain notice when photos are optional and none load", async () => {
    const { d } = mk(undefined, { photos: noPhotos });
    const r = await handleGenerate(req(), d);
    expect(r.status).toBe(200);
    const body = await r.json();
    expect(JSON.stringify(body.plan.warnings)).toMatch(/text-first/);
    expect(JSON.stringify(body.plan)).not.toMatch(/"kind":"photo"/);
  });
  it("still fails closed with a 422 when the brief requires real photos and none load", async () => {
    const { d } = mk(undefined, { photos: noPhotos });
    const r = await handleGenerate(req("Bearer t", { request: { ...request, description: `${request.description} We need real photos.` } }), d);
    expect(r.status).toBe(422);
    const body = await r.json();
    expect(body.error).toMatch(/requires real photos|gallery|store/);
    expect(body.diagnostics).toMatch(/photo lookup/);
  });
  it("keeps the best draft instead of the first passing one", async () => {
    // OpenRouter's draft passes the checks but is mediocre: an over-long
    // SEO title, one section with no copy, and a two-section services
    // page (fails pages-filled). Groq's is the clean fixture.
    const mediocre = {
      ...plan,
      seo: { title: "Northside Bike Works — Same-day repairs and tune-ups for commuters and e-bike riders, done right", description: "Same-day bike repairs for commuters." },
      pages: plan.pages.map((p) => p.key === "home"
        ? { ...p, sections: p.sections.map((s) => s.type === "about" ? { ...s, body: "", items: [] } : s) }
        : p.key === "services"
          ? { ...p, sections: p.sections.filter((s) => s.type !== "faq") }
          : p),
    };
    const { d, seen } = mk((u) => u === OPENROUTER_URL ? answer(mediocre) : answer());
    const body = await (await handleGenerate(req(), d)).json();
    expect(body.provider).toBe("groq");
    expect(body.quality.score).toBeGreaterThanOrEqual(90);
    expect(body.candidates).toHaveLength(2);
    expect(body.candidates[0].provider).toBe("openrouter");
    expect(body.candidates[0].score).toBeLessThan(90);
    expect(body.candidates[1]).toEqual({ provider: "groq", attempt: 2, score: body.quality.score });
    expect(seen.map((s) => s.u)).toEqual([OPENROUTER_URL, GROQ_URL]);
  });
  it("refuses to ship when no candidate reaches the accept score", async () => {
    // Both providers return the same mediocre passing draft: the
    // generation fails with a 503 naming the best score and the checks
    // it failed, instead of shipping the best of a bad lot (R2). The
    // gate is real — a sub-90 best never reaches the preview.
    // Mediocre means an over-long SEO title, one empty section, and a
    // two-section services page — well under the accept score.
    const mediocre = {
      ...plan,
      seo: { title: "Northside Bike Works — Same-day repairs and tune-ups for commuters and e-bike riders, done right", description: "Same-day bike repairs for commuters." },
      pages: plan.pages.map((p) => p.key === "home"
        ? { ...p, sections: p.sections.map((s) => s.type === "about" ? { ...s, body: "", items: [] } : s) }
        : p.key === "services"
          ? { ...p, sections: p.sections.filter((s) => s.type !== "faq") }
          : p),
    };
    const { d, seen } = mk(() => answer(mediocre));
    const r = await handleGenerate(req(), d);
    const body = await r.json();
    expect(r.status).toBe(503);
    expect(body.error).toMatch(/below our usual 90/);
    expect(body.quality.score).toBeLessThan(90);
    expect(body.quality.checks.filter((c: { passed: boolean }) => !c.passed).map((c: { id: string }) => c.id)).toEqual(
      expect.arrayContaining(["pages-filled"]),
    );
    expect(body.candidates).toHaveLength(3);
    expect(body.candidates.every((c: { score: number }) => c.score < 90)).toBe(true);
    expect(body.diagnostics).toContain("candidate budget (3) reached");
    expect(seen.map((s) => s.u)).toEqual([OPENROUTER_URL, GROQ_URL, OPENAI_URL]);
  });
  it("repairs invented prices and phone numbers in the actual draft", async () => {
    const { d, seen } = mk();
    const body = await (await handleGenerate(req(), d)).json();
    const text = JSON.stringify(body.plan);
    expect(text).not.toContain("$45"); expect(text).not.toContain("555-123-4567");
    expect(body.plan.pages.map((p: { key: string }) => p.key)).toEqual(["home", "services", "contact"]);
    expect(body.plan.contactForm).toBe(true); expect(body.plan.request.name).toBe("Northside Bike Works");
    expect(body.fixes.join(" ")).toMatch(/price/); expect(body.fixes.join(" ")).toMatch(/contact detail/);
    expect(seen.filter((s) => s.u === OPENROUTER_URL)).toHaveLength(1);
  });
  it("marks drafting stages as a retry only on the same-provider retry, never on a fallback's first attempt", async () => {
    const missing = { ...plan, pages: plan.pages.filter((p) => p.key !== "contact") };
    let groqCalls = 0;
    const { d } = mk((u) => {
      if (u === OPENROUTER_URL) return new Response("unavailable", { status: 503 });
      groqCalls += 1;
      return answer(groqCalls === 1 ? missing : plan);
    });
    const res = await streamGenerate(req(), d);
    const lines = (await res.text()).trim().split("\n").map((l) => JSON.parse(l));
    // Attempt numbers are global across providers: Groq's first attempt is
    // attempt 2, but it is not a correction — only the second Groq call is.
    // (The Studio used to label every attempt after the first "a corrected
    // draft", which made a fallback's first attempt look like a retry.)
    expect(lines.filter((l) => l.stage === "drafting")).toEqual([
      { stage: "drafting", attempt: 1, retry: false },
      { stage: "drafting", attempt: 2, retry: false },
      { stage: "drafting", attempt: 3, retry: true },
    ]);
    expect(lines.at(-1).status).toBe(200);
  });
  it("streams provider and validation stages before the successful result", async () => {
    const { d } = mk();
    const res = await streamGenerate(req(), d);
    expect(res.headers.get("content-type")).toContain("ndjson");
    const lines = (await res.text()).trim().split("\n").map((l) => JSON.parse(l));
    expect(lines.map((l) => l.stage ?? "done")).toEqual(["provider", "drafting", "checking", "fixed", "passed", "done"]);
    expect(lines.at(-1).status).toBe(200);
  });
  it("sends a progress heartbeat while a provider is thinking", async () => {
    // The failure Jones kept hitting on 2026-12-01: while a slow provider
    // thinks, the NDJSON stream goes silent and a proxy kills it, so the
    // Studio reports a bare "request failed" with no diagnostics. A
    // progress line on a short interval keeps the connection alive.
    vi.useFakeTimers();
    try {
      let resolveFetch: (r: Response) => void = () => {};
      const fetchGate = new Promise<Response>((r) => { resolveFetch = r; });
      const { d } = mk(() => fetchGate);
      const res = await streamGenerate(req(), d);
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
      // line must have arrived without the draft finishing. Chunks are
      // one line each here, so keep reading until it shows up.
      await vi.advanceTimersByTimeAsync(STREAM_HEARTBEAT_MS + 5_000);
      for (let i = 0; i < 5 && !text.includes('"stage":"progress"'); i++) await readSome();
      expect(text).toContain('"stage":"progress"');
      // Let the run finish: the stream ends with the done line and the
      // heartbeat stops (no more progress lines after it).
      resolveFetch(answer());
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
    const { d } = mk();
    const res = await streamGenerate(req(""), d);
    expect(res.status).toBe(401);
  });
  it("still answers with a 503, instead of throwing, when generation fails before any stage", async () => {
    const { d } = mk(undefined, { env: () => { throw new Error("env exploded"); } });
    const res = await streamGenerate(req(), d);
    expect(res.status).toBe(503);
    const body = await res.json();
    expect(body.error).toBe("A draft could not be produced. Please try again.");
    expect(body.diagnostics).toBe("server error before a draft was produced");
  });
  it("still ends the stream with a 503 final line when generation fails after stages started", async () => {
    // A clock that explodes on its fourth read: OpenRouter fails with an
    // HTTP 503 first (stages emitted), then the Groq iteration's cooldown
    // check throws — the failure the old streamGenerate never recovered
    // from, leaving the Studio hanging until its own timeout. The first
    // three reads are the trial-guard clock read, OpenRouter's cooldown
    // check, and the time-budget gate read before its attempt (R46).
    let reads = 0;
    const { d } = mk(
      () => new Response("unavailable", { status: 503 }),
      { now: () => { reads += 1; if (reads > 3) throw new Error("clock exploded"); return 1; } },
    );
    const res = await streamGenerate(req(), d);
    expect(res.headers.get("content-type")).toContain("ndjson");
    const lines = (await res.text()).trim().split("\n").map((l) => JSON.parse(l));
    expect(lines.map((l) => l.stage ?? "done")).toEqual(["provider", "drafting", "done"]);
    const last = lines.at(-1);
    expect(last.status).toBe(503);
    expect(last.body.diagnostics).toBe("server error before a draft was produced");
  });
  it("still accepts an older name and brief", async () => {
    // The legacy shape is { name, brief } instead of a request object.
    // The brief must describe the business the mock draft answers — a
    // "Test Co" brief with a bike-shop draft scores below the bar and
    // the gate refuses it (R2), which is the gate working, not a
    // rejection of the old shape. The mock draft carries a hero
    // imageQuery, as a real model draft does: without one the gate
    // falls back to the legacy request's empty industry and the
    // on-topic check fails on an empty query.
    const { d } = mk(() => answer({
      ...plan,
      pages: plan.pages.map((pg) => pg.key === "home"
        ? { ...pg, sections: pg.sections.map((sec) => sec.type === "hero" ? { ...sec, imageQuery: "bicycle repair shop" } : sec) }
        : pg),
    }));
    const r = await handleGenerate(req("Bearer t", { name: "Northside Bike Works", brief: "Same-day bike repairs and tune-ups for commuters and e-bike riders, with services and contact pages. Open Mon–Fri 7:30–18:00, Sat 9:00–16:00. Email hello@northsidebikes.example. Phone (555) 014-7780." }), d);
    expect(r.status).toBe(200);
  });
  it("keeps the exported Kilo constants and verifies its free model metadata", () => {
    expect(KILO_URL).toBe("https://ai-gateway.kilo.ai/api/v1/chat/completions");
    expect(KILO_MODELS_URL).toBe("https://ai-gateway.kilo.ai/api/v1/models");
    expect(KILO_MODEL).toBe("inclusionai/ling-3.2-flash:free");
    expect(kiloModelVerified(listing())).toBe(true);
    expect(kiloModelVerified(listing({ pricing: { prompt: "0.000001", completion: "0" } }))).toBe(false);
    expect(kiloModelVerified(listing({ supported_parameters: ["max_tokens"] }))).toBe(false);
    expect(kiloModelVerified(listing({}, "inclusionai/ling-3.2-flash"))).toBe(false);
    expect(kiloModelVerified({})).toBe(false);
  });
});

describe("provider chain guards (R6)", () => {
  const allKeys = (extra: Record<string, string> = {}): Record<string, string> => ({
    REGOLO_API_KEY: "test-regolo-key",
    GROQ_API_KEY: "test-groq-key",
    OPENROUTER_API_KEY: "test-openrouter-key",
    OPENAI_API_KEY: "test-openai-key",
    ...extra,
  });
  const beforeTrialEnd = () => Date.parse("2026-12-15T12:00:00Z");
  const afterTrialEnd = () => Date.parse("2027-01-05T12:00:00Z");
  const usageAnswer = (usage: unknown, p: unknown = plan) => Response.json({
    choices: [{ message: { content: JSON.stringify(p) } }], usage,
  });

  it("skips Regolo after the trial end date and names the trial end in the diagnostics", async () => {
    const { d, seen } = mk(() => new Response("unavailable", { status: 503 }), {
      env: (n) => allKeys()[n],
      now: afterTrialEnd,
    });
    const r = await handleGenerate(req(), d);
    const body = await r.json();
    expect(r.status).toBe(503);
    // Regolo is never called; the chain starts at OpenRouter.
    expect(seen.map((s) => s.u)).toEqual([OPENROUTER_URL, GROQ_URL, OPENAI_URL]);
    expect(body.diagnostics).toContain("regolo: trial ended 2026-12-31");
  });

  it("tries Regolo again after the trial end when REGOLO_TRIAL_EXTENDED=1", async () => {
    const { d, seen } = mk(undefined, {
      env: (n) => allKeys({ REGOLO_TRIAL_EXTENDED: "1" })[n],
      now: afterTrialEnd,
    });
    const body = await (await handleGenerate(req(), d)).json();
    expect(body.provider).toBe("regolo");
    expect(seen.map((s) => s.u)).toEqual([REGOLO_URL]);
  });

  it("costs a re-enabled Regolo at the highest rate after the trial end, so the ceiling still binds", async () => {
    // Re-enabled Regolo projects $0.01075 (highest-rate costing for an
    // unknown pay-as-you-go price); the $0.008 cap blocks it, while
    // OpenRouter projects $0.0069 and runs.
    const { d, seen } = mk(undefined, {
      env: (n) => allKeys({ REGOLO_TRIAL_EXTENDED: "1", FORGE_GENERATION_COST_CAP_USD: "0.008" })[n],
      now: afterTrialEnd,
    });
    const body = await (await handleGenerate(req(), d)).json();
    expect(body.provider).toBe("openrouter");
    expect(seen.map((s) => s.u)).toEqual([OPENROUTER_URL]);
  });

  it("skips a provider that 403s, then skips it again on the next generation without calling it", async () => {
    const { d, seen } = mk((u) => u === REGOLO_URL ? new Response("forbidden", { status: 403 }) : answer(), {
      env: (n) => allKeys()[n],
      now: beforeTrialEnd,
    });
    const body = await (await handleGenerate(req(), d)).json();
    expect(body.provider).toBe("openrouter");
    expect(seen.map((s) => s.u)).toEqual([REGOLO_URL, OPENROUTER_URL]);
    // The 403 was observed in this environment, so the next generation
    // skips Regolo entirely — no wasted first attempt, no failure step.
    const body2 = await (await handleGenerate(req(), d)).json();
    expect(body2.provider).toBe("openrouter");
    expect(seen.map((s) => s.u)).toEqual([REGOLO_URL, OPENROUTER_URL, OPENROUTER_URL]);
  });

  it("does not skip a provider after a 503 — only auth failures stick", async () => {
    const { d, seen } = mk((u) => u === REGOLO_URL ? new Response("unavailable", { status: 503 }) : answer(), {
      env: (n) => allKeys()[n],
      now: beforeTrialEnd,
    });
    await handleGenerate(req(), d);
    await handleGenerate(req(), d);
    expect(seen.map((s) => s.u)).toEqual([REGOLO_URL, OPENROUTER_URL, REGOLO_URL, OPENROUTER_URL]);
  });

  it("stops before the first attempt when the cost ceiling is below one attempt's projected cost", async () => {
    const { d, seen } = mk(undefined, {
      env: (n) => ({ OPENROUTER_API_KEY: "test-openrouter-key", FORGE_GENERATION_COST_CAP_USD: "0.001" } as Record<string, string>)[n],
      now: beforeTrialEnd,
    });
    const r = await handleGenerate(req(), d);
    const body = await r.json();
    expect(r.status).toBe(503);
    expect(body.error).toMatch(/more than the \$0.001 limit for one generation/);
    expect(body.diagnostics).toContain("cost ceiling $0.001 reached");
    expect(seen).toHaveLength(0);
  });

  it("stops a same-provider retry when the spent cost plus the next attempt would exceed the ceiling", async () => {
    const missing = { ...plan, pages: plan.pages.filter((p) => p.key !== "contact") };
    const { d, seen } = mk((u) => {
      if (u === OPENROUTER_URL) return usageAnswer({ prompt_tokens: 3000, completion_tokens: 6000 }, missing);
      return new Response("unavailable", { status: 503 });
    }, {
      env: (n) => ({ OPENROUTER_API_KEY: "test-openrouter-key", GROQ_API_KEY: "test-groq-key", FORGE_GENERATION_COST_CAP_USD: "0.01" } as Record<string, string>)[n],
      now: beforeTrialEnd,
    });
    const r = await handleGenerate(req(), d);
    const body = await r.json();
    expect(r.status).toBe(503);
    expect(body.error).toMatch(/more than the \$0.01 limit for one generation/);
    // OpenRouter ran once (3000 prompt + 6000 completion tokens at the
    // DeepSeek estimate = $0.0069); the retry would cost another $0.0069,
    // so it never ran. Groq is free, so it was tried and failed on its
    // own 503.
    expect(seen.map((s) => s.u)).toEqual([OPENROUTER_URL, GROQ_URL]);
    expect(body.diagnostics).toContain("cost ceiling $0.01 reached");
    // No daily-spend store is wired in this harness, so the daily cap
    // is unenforced and the cost object says so.
    expect(body.cost).toEqual({ estimatedUsd: 0.0069, capUsd: 0.01, dailySpentUsd: null, dailyCapUsd: 1, dailyCapEnforced: false });
  });

  it("logs the estimated cost of each attempt and reports the generation cost on success", async () => {
    const lines: unknown[] = [];
    const spy = vi.spyOn(console, "log").mockImplementation((...args: unknown[]) => { lines.push(args[0]); });
    try {
      const { d } = mk(() => usageAnswer({ prompt_tokens: 2000, completion_tokens: 2000 }), {
        now: beforeTrialEnd,
      });
      const r = await handleGenerate(req(), d);
      const body = await r.json();
      expect(r.status).toBe(200);
      // 2000 prompt × $0.30 + 2000 completion × $1.00 per 1M tokens.
      expect(body.cost.capUsd).toBe(0.05);
      expect(body.cost.estimatedUsd).toBeCloseTo(0.0026, 6);
      const attempts = lines.map((l) => { try { return JSON.parse(String(l)); } catch { return null; } }).filter((o) => o?.event === "forge-generate-attempt");
      expect(attempts).toHaveLength(1);
      expect(attempts[0].estimatedCostUsd).toBeCloseTo(0.0026, 6);
      expect(JSON.stringify(attempts[0])).not.toContain("test-openrouter-key");
    } finally {
      spy.mockRestore();
    }
  });

  it("keeps the normal path unchanged: under the ceiling, before the trial end, a working provider succeeds on the first attempt", async () => {
    const { d, seen } = mk(undefined, { now: beforeTrialEnd });
    const r = await handleGenerate(req(), d);
    const body = await r.json();
    expect(r.status).toBe(200);
    expect(body.provider).toBe("openrouter");
    expect(seen.map((s) => s.u)).toEqual([OPENROUTER_URL]);
    expect(body.cost.capUsd).toBe(0.05);
    expect(body.cost.estimatedUsd).toBe(0);
  });
});

describe("generation time budget (R46)", () => {
  it("stops starting new attempts once the budget is spent, and names the budget", async () => {
    let t = 0;
    const { d, seen } = mk(() => new Response("unavailable", { status: 500 }), {
      // Each clock read advances 200s: the first provider is tried
      // (400s elapsed), the second is stopped (800s elapsed).
      now: () => (t += 200_000),
      timeBudgetMs: 500_000,
    });
    const r = await handleGenerate(req(), d);
    const body = await r.json();
    expect(r.status).toBe(503);
    expect(body.error).toMatch(/time budget for one generation/);
    expect(body.diagnostics).toContain("time budget");
    // Only the first of three configured providers was tried — the
    // run stopped instead of retrying through the chain toward the
    // 600s Studio abort.
    expect(seen).toHaveLength(1);
  });

  it("a zero budget makes no provider call at all", async () => {
    const { d, seen } = mk(() => new Response("unavailable", { status: 500 }), {
      now: () => 1_000_000,
      timeBudgetMs: 0,
    });
    const r = await handleGenerate(req(), d);
    const body = await r.json();
    expect(r.status).toBe(503);
    expect(body.error).toMatch(/time budget for one generation/);
    expect(seen).toHaveLength(0);
  });
});

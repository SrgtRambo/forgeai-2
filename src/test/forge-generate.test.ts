import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  GROQ_MODEL, GROQ_URL, handleGenerate, KILO_MODEL, KILO_MODELS_URL, KILO_URL, OPENAI_MODEL, OPENAI_URL, OPENROUTER_MODEL, OPENROUTER_URL,
  resetCooldowns, kiloModelVerified, streamGenerate, type Deps,
} from "../lib/forge-generate.server";
import { emptyRequest } from "../lib/website-request";

// Offline fixture: a fictional bike repair shop. Every provider response is simulated.
const request = { ...emptyRequest(), name: "Northside Bike Works", industry: "Bicycle repair", description: "Same-day repairs and tune-ups for commuters. No prices on the site.",
  audience: "Commuters", pages: ["services", "contact"], features: ["contact-form"] };
const plan = { businessName: "Northside Bike Works", tagline: "Ride in, ride home", accent: "teal", seo: { title: "Northside Bike Works", description: "Same-day bike repairs for commuters." }, pages: [
  { key: "home", label: "Home", sections: [{ type: "hero", title: "Back on the road by five", body: "Drop your bike before work.", items: [], cta: "Book a repair" }, { type: "about", title: "Built for commuters", body: "We fix what gets you to work.", items: [], cta: null }] },
  { key: "services", label: "Services", sections: [{ type: "services", title: "Repairs", body: "Common commuter fixes.", items: [{ title: "Tune-up", text: "Gears and brakes.", price: "$45" }], cta: null }] },
  { key: "contact", label: "Contact", sections: [{ type: "contact", title: "Get in touch", body: "Send us a message. Call 555-123-4567.", items: [], cta: null }] }] };
const answer = (p: unknown = plan) => Response.json({ choices: [{ message: { content: JSON.stringify(p) } }] });
const req = (auth = "Bearer t", body: unknown = { request }) => new Request("http://x/api", { method: "POST", headers: auth ? { authorization: auth } : {}, body: JSON.stringify(body) });
const listing = (over: Record<string, unknown> = {}, id = KILO_MODEL) => ({ data: [{ id, pricing: { prompt: "0", completion: "0" }, supported_parameters: ["max_tokens", "response_format"], architecture: { output_modalities: ["text"] }, ...over }] });
const mk = (post: (u: string, init: RequestInit) => Response = () => answer(), over: Partial<Deps> = {}) => {
  const seen: Array<{ u: string; init: RequestInit }> = [];
  const d: Deps = {
    env: (n) => ({ GROQ_API_KEY: "test-groq-key", OPENROUTER_API_KEY: "test-openrouter-key", OPENAI_API_KEY: "test-openai-key" } as Record<string, string>)[n],
    fetch: (async (u: string, init: RequestInit) => {
      seen.push({ u, init });
      return post(u, init);
    }) as unknown as typeof fetch,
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
    expect(sent.max_tokens).toBe(3000);
    expect(sent.response_format).toEqual({ type: "json_object" });
    expect(sent.messages[1].content.length).toBeLessThanOrEqual(4000);
  });
  it("tries Groq after an OpenRouter failure and stops when Groq returns a valid draft", async () => {
    expect(GROQ_MODEL).toBe("openai/gpt-oss-120b");
    const { d, seen } = mk((u) => u === OPENROUTER_URL ? new Response("unavailable", { status: 503 }) : answer());
    const body = await (await handleGenerate(req(), d)).json();
    expect(body.provider).toBe("groq");
    expect(seen.map((s) => s.u)).toEqual([OPENROUTER_URL, GROQ_URL]);
    expect((seen[1]!.init.headers as Record<string, string>).authorization).toBe("Bearer test-groq-key");
    expect(JSON.parse(seen[1]!.init.body as string).model).toBe(GROQ_MODEL);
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
  it("tries Groq when OpenRouter returns an invalid or noncompliant draft", async () => {
    const missing = { ...plan, pages: plan.pages.filter((p) => p.key !== "contact") };
    const { d, seen } = mk((u) => u === OPENROUTER_URL ? answer(missing) : answer());
    const body = await (await handleGenerate(req(), d)).json();
    expect(body.provider).toBe("groq");
    expect(body.warnings).toEqual([]);
    expect(seen.map((s) => s.u)).toEqual([OPENROUTER_URL, GROQ_URL]);
    expect(JSON.parse(seen[1]!.init.body as string).messages[1].content).toContain("Northside Bike Works");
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
    expect(sent.max_completion_tokens).toBe(3000);
    expect(sent.reasoning_effort).toBe("low");
    expect(sent).not.toHaveProperty("max_tokens");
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
  it("fails clearly when all providers return a noncompliant draft", async () => {
    const missing = { ...plan, pages: plan.pages.filter((p) => p.key !== "contact") };
    const { d, seen } = mk(() => answer(missing));
    const r = await handleGenerate(req(), d);
    expect(r.status).toBe(503);
    expect((await r.json()).error).toMatch(/No provider produced a usable draft/);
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
  it("streams provider and validation stages before the successful result", async () => {
    const { d } = mk();
    const res = await streamGenerate(req(), d);
    expect(res.headers.get("content-type")).toContain("ndjson");
    const lines = (await res.text()).trim().split("\n").map((l) => JSON.parse(l));
    expect(lines.map((l) => l.stage ?? "done")).toEqual(["provider", "drafting", "checking", "fixed", "passed", "done"]);
    expect(lines.at(-1).status).toBe(200);
  });
  it("answers plainly, without a stream, when it stops before any stage", async () => {
    const { d } = mk();
    const res = await streamGenerate(req(""), d);
    expect(res.status).toBe(401);
  });
  it("still accepts an older name and brief", async () => {
    const { d } = mk();
    const r = await handleGenerate(req("Bearer t", { name: "Test Co", brief: "A small test company with services and contact pages." }), d);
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

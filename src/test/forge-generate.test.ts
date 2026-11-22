import { beforeEach, describe, expect, it, vi } from "vitest";
import { handleGenerate, resetCooldowns, kiloModelVerified, KILO_MODEL, KILO_MODELS_URL, type Deps } from "../lib/forge-generate.server";

const plan = { businessName: "Test Co", tagline: "Hi", accent: "blue", sections: [
  { type: "hero", title: "T", body: "B", items: [], cta: "Go" }, { type: "about", title: "A", body: "B", items: [], cta: null }, { type: "contact", title: "C", body: "Get in touch", items: [], cta: null }] };
const ok = () => Response.json({ choices: [{ message: { content: JSON.stringify(plan) } }] });
const req = (auth = "Bearer t") => new Request("http://x/api", { method: "POST", headers: auth ? { authorization: auth } : {}, body: JSON.stringify({ name: "Test Co", brief: "A small test company with an about section." }) });
const listing = (over: Record<string, unknown> = {}, id = KILO_MODEL) => ({ data: [{ id, pricing: { prompt: "0", completion: "0" }, supported_parameters: ["max_tokens", "response_format"], architecture: { output_modalities: ["text"] }, ...over }] });
const mk = (over: Partial<Deps> = {}): Deps => ({
  env: (n) => ({ GROQ_API_KEY: "g", OPENROUTER_API_KEY: "o", OPENAI_API_KEY: "a" } as Record<string, string>)[n],
  fetch: vi.fn(async (u: string) => (u === KILO_MODELS_URL ? Response.json({ data: [] }) : ok())) as unknown as typeof fetch, authenticate: async () => "u1", claim: async () => "ok", ...over });
beforeEach(() => resetCooldowns());

describe("forge generation", () => {
  it("refuses without auth before any provider call or claim", async () => {
    const d = mk({ claim: vi.fn(async () => "ok" as const) });
    expect((await handleGenerate(req(""), d)).status).toBe(401);
    expect(d.fetch).not.toHaveBeenCalled(); expect(d.claim).not.toHaveBeenCalled();
  });
  it("stops at caps before any provider call", async () => {
    for (const c of ["user_limit", "daily_cap"] as const) {
      const d = mk({ claim: async () => c });
      expect((await handleGenerate(req(), d)).status).toBe(429);
      expect(d.fetch).not.toHaveBeenCalled();
    }
  });
  it("on 429 respects Retry-After and falls to the next provider only", async () => {
    const calls: string[] = [];
    const d = mk({ fetch: (async (u: string) => { if (u === KILO_MODELS_URL) return Response.json({ data: [] }); calls.push(new URL(u).host); return calls.length === 1 ? new Response("{}", { status: 429, headers: { "retry-after": "30" } }) : ok(); }) as unknown as typeof fetch });
    const r = await handleGenerate(req(), d);
    expect(r.status).toBe(200); expect(calls).toEqual(["api.groq.com", "openrouter.ai"]);
    const again = await handleGenerate(req(), d);
    expect(again.status).toBe(200); expect(calls.filter((c) => c === "api.groq.com")).toHaveLength(1);
  });
  it("never reaches Foundable when keys are missing or all fail, and bounds attempts", async () => {
    const none = mk({ env: () => undefined });
    expect((await handleGenerate(req(), none)).status).toBe(503); expect((none.fetch as unknown as { mock: { calls: unknown[][] } }).mock.calls.every((c) => c[0] === KILO_MODELS_URL)).toBe(true);
    const hosts: string[] = [];
    const bad = mk({ fetch: (async (u: string) => { if (u === KILO_MODELS_URL) return Response.json({ data: [] }); hosts.push(new URL(u).host); return new Response("boom sk-secret", { status: 500 }); }) as unknown as typeof fetch });
    const r = await handleGenerate(req(), bad);
    expect(r.status).toBe(502); expect(hosts).toHaveLength(3);
    expect(hosts.every((h) => ["api.groq.com", "openrouter.ai", "api.openai.com"].includes(h))).toBe(true);
    expect(JSON.stringify(await r.json())).not.toContain("sk-secret");
  });
  it("falls back on invalid output", async () => {
    let n = 0;
    const d = mk({ fetch: (async () => (++n === 1 ? Response.json({ choices: [{ message: { content: "not json" } }] }) : ok())) as unknown as typeof fetch });
    const r = await handleGenerate(req(), d);
    expect(r.status).toBe(200); expect(n).toBe(2);
  });

  const kiloDeps = (post: (u: string, init: RequestInit) => Response, models: unknown = listing()) => {
    const seen: Array<{ u: string; init: RequestInit }> = [];
    const fetchFn = (async (u: string, init: RequestInit) => {
      seen.push({ u, init });
      return u === KILO_MODELS_URL ? Response.json(models) : post(u, init);
    }) as unknown as typeof fetch;
    return { seen, d: mk({ fetch: fetchFn }) };
  };
  it("asks free Kilo first with no auth header even when a key is set, using the verified :free model", async () => {
    const { seen, d } = kiloDeps(() => ok());
    const r = await handleGenerate(req(), d);
    const body = await r.json();
    expect(r.status).toBe(200); expect(body.provider).toBe("kilo"); expect(body.model).toBe(KILO_MODEL);
    expect(seen[0]!).toMatchObject({ u: KILO_MODELS_URL }); expect(seen[0]!.init.method).toBe("GET");
    const post = seen[1]!;
    expect(post.u).toBe("https://ai-gateway.kilo.ai/api/v1/chat/completions");
    expect(Object.keys(post.init.headers as object).map((h) => h.toLowerCase())).toEqual(["content-type"]);
    const sent = JSON.parse(post.init.body as string);
    expect(sent.model).toBe(KILO_MODEL); expect(sent.model.endsWith(":free")).toBe(true);
    expect(sent.response_format).toEqual({ type: "json_object" });
    expect(seen).toHaveLength(2);
  });
  it("falls back to Groq when Kilo fails, then on 429 cools Kilo down", async () => {
    const hosts: string[] = [];
    const { d } = kiloDeps((u) => { hosts.push(new URL(u).host); return hosts.length === 1 ? new Response("{}", { status: 429, headers: { "retry-after": "30" } }) : ok(); });
    expect((await handleGenerate(req(), d)).status).toBe(200);
    expect(hosts).toEqual(["ai-gateway.kilo.ai", "api.groq.com"]);
    await handleGenerate(req(), d);
    expect(hosts.filter((h) => h === "ai-gateway.kilo.ai")).toHaveLength(1);
  });
  it("keeps the total attempt limit with Kilo included", async () => {
    const hosts: string[] = [];
    const { d } = kiloDeps((u) => { hosts.push(new URL(u).host); return new Response("x", { status: 500 }); });
    expect((await handleGenerate(req(), d)).status).toBe(502);
    expect(hosts).toEqual(["ai-gateway.kilo.ai", "api.groq.com", "openrouter.ai"]);
  });
  it("skips Kilo unless the exact free model is verified at zero cost", async () => {
    expect(kiloModelVerified(listing())).toBe(true);
    expect(kiloModelVerified(listing({ pricing: { prompt: "0.000001", completion: "0" } }))).toBe(false);
    expect(kiloModelVerified(listing({ pricing: { prompt: "-1", completion: "-1" } }))).toBe(false);
    expect(kiloModelVerified(listing({ supported_parameters: ["max_tokens"] }))).toBe(false);
    expect(kiloModelVerified(listing({}, "inclusionai/ling-3.2-flash"))).toBe(false);
    expect(kiloModelVerified({})).toBe(false);
    const hosts: string[] = [];
    const { d } = kiloDeps((u) => { hosts.push(new URL(u).host); return ok(); }, listing({ pricing: { prompt: "1", completion: "1" } }));
    await handleGenerate(req(), d);
    expect(hosts).toEqual(["api.groq.com"]);
  });
  it("production wiring calls the native fetch with its own receiver", async () => {
    vi.resetModules();
    vi.doMock("../lib/backend.server", () => ({ serverBackend: () => ({
      auth: { getUser: async () => ({ data: { user: { id: "u1" } }, error: null }) },
      rpc: async () => ({ data: "ok", error: null }) }) }));
    const original = globalThis.fetch;
    const calls: string[] = [];
    globalThis.fetch = function (this: unknown, input: RequestInfo | URL) {
      if (this !== undefined && this !== globalThis) throw new TypeError("Illegal invocation");
      const u = String(input); calls.push(u);
      return Promise.resolve(u === KILO_MODELS_URL ? Response.json(listing()) : ok());
    } as typeof fetch;
    try {
      const mod = await import("../lib/forge-generate.server");
      mod.resetCooldowns();
      const r = await mod.respond(req());
      expect(r.status).toBe(200); expect(calls[0]).toBe(KILO_MODELS_URL);
    } finally { globalThis.fetch = original; vi.doUnmock("../lib/backend.server"); }
  });
});

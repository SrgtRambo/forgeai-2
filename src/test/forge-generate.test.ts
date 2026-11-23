import { beforeEach, describe, expect, it, vi } from "vitest";
import { handleGenerate, streamGenerate, resetCooldowns, kiloModelVerified, KILO_MODEL, KILO_MODELS_URL, KILO_URL, type Deps } from "../lib/forge-generate.server";
import { emptyRequest } from "../lib/website-request";

// Offline fixture: a fictional bike repair shop. No provider is called; fetch is a stub.
const request = { ...emptyRequest(), name: "Northside Bike Works", industry: "Bicycle repair", description: "Same-day repairs and tune-ups for commuters. No prices on the site.",
  audience: "Commuters", pages: ["services", "contact"], features: ["contact-form"] };
const plan = { businessName: "Northside Bike Works", tagline: "Ride in, ride home", accent: "teal", seo: { title: "Northside Bike Works", description: "Same-day bike repairs for commuters." }, pages: [
  { key: "home", label: "Home", sections: [{ type: "hero", title: "Back on the road by five", body: "Drop your bike before work.", items: [], cta: "Book a repair" }, { type: "about", title: "Built for commuters", body: "We fix what gets you to work.", items: [], cta: null }] },
  { key: "services", label: "Services", sections: [{ type: "services", title: "Repairs", body: "Common commuter fixes.", items: [{ title: "Tune-up", text: "Gears and brakes.", price: "$45" }], cta: null }] },
  { key: "contact", label: "Contact", sections: [{ type: "contact", title: "Get in touch", body: "Send us a message. Call 555-123-4567.", items: [], cta: null }] }] };
const answer = (p: unknown = plan) => Response.json({ choices: [{ message: { content: JSON.stringify(p) } }] });
const req = (auth = "Bearer t", body: unknown = { request }) => new Request("http://x/api", { method: "POST", headers: auth ? { authorization: auth } : {}, body: JSON.stringify(body) });
const listing = (over: Record<string, unknown> = {}, id = KILO_MODEL) => ({ data: [{ id, pricing: { prompt: "0", completion: "0" }, supported_parameters: ["max_tokens", "response_format"], architecture: { output_modalities: ["text"] }, ...over }] });
const mk = (post: (u: string, init: RequestInit) => Response = () => answer(), models: unknown = listing(), over: Partial<Deps> = {}) => {
  const seen: Array<{ u: string; init: RequestInit }> = [];
  const d: Deps = {
    env: (n) => ({ GROQ_API_KEY: "g", OPENROUTER_API_KEY: "o", OPENAI_API_KEY: "a" } as Record<string, string>)[n],
    fetch: (async (u: string, init: RequestInit) => { seen.push({ u, init }); return u === KILO_MODELS_URL ? Response.json(models) : post(u, init); }) as unknown as typeof fetch,
    authenticate: async () => "u1", claim: async () => "ok", ...over };
  return { d, seen };
};
beforeEach(() => resetCooldowns());

describe("forge generation", () => {
  it("refuses without auth before any provider call or claim", async () => {
    const claim = vi.fn(async () => "ok" as const);
    const { d, seen } = mk(undefined, undefined, { claim });
    expect((await handleGenerate(req(""), d)).status).toBe(401);
    expect(seen).toHaveLength(0); expect(claim).not.toHaveBeenCalled();
  });
  it("stops at caps before any completion call", async () => {
    for (const c of ["user_limit", "daily_cap"] as const) {
      const { d, seen } = mk(undefined, undefined, { claim: async () => c });
      expect((await handleGenerate(req(), d)).status).toBe(429);
      expect(seen.every((s) => s.u === KILO_MODELS_URL)).toBe(true);
    }
  });
  it("never calls a paid provider, even with keys set, when Kilo is unverified or fails", async () => {
    const { d, seen } = mk(() => new Response("x", { status: 500 }), listing({ pricing: { prompt: "1", completion: "1" } }));
    expect((await handleGenerate(req(), d)).status).toBe(503);
    expect(seen.every((s) => s.u === KILO_MODELS_URL)).toBe(true);
    resetCooldowns();
    const bad = mk(() => new Response("boom sk-secret", { status: 500 }));
    const r = await handleGenerate(req(), bad.d);
    expect(r.status).toBe(502);
    const hosts = bad.seen.filter((s) => s.u !== KILO_MODELS_URL).map((s) => new URL(s.u).host);
    expect(hosts).toEqual(["ai-gateway.kilo.ai", "ai-gateway.kilo.ai", "ai-gateway.kilo.ai"]);
    expect(JSON.stringify(await r.json())).not.toContain("sk-secret");
  });
  it("calls the verified :free model with no auth header", async () => {
    const { d, seen } = mk();
    const r = await handleGenerate(req(), d);
    const body = await r.json();
    expect(r.status).toBe(200); expect(body.provider).toBe("kilo"); expect(body.model).toBe(KILO_MODEL);
    expect(seen[0]!.init.method).toBe("GET");
    const post = seen[1]!;
    expect(post.u).toBe(KILO_URL);
    expect(Object.keys(post.init.headers as object).map((h) => h.toLowerCase())).toEqual(["content-type"]);
    const sent = JSON.parse(post.init.body as string);
    expect(sent.model.endsWith(":free")).toBe(true); expect(sent.response_format).toEqual({ type: "json_object" });
    expect(sent.messages[1].content.length).toBeLessThanOrEqual(2000);
  });
  it("repairs invented prices and phone numbers in the actual draft without a new call", async () => {
    const { d, seen } = mk();
    const body = await (await handleGenerate(req(), d)).json();
    const text = JSON.stringify(body.plan);
    expect(text).not.toContain("$45"); expect(text).not.toContain("555-123-4567");
    expect(body.plan.pages.map((p: { key: string }) => p.key)).toEqual(["home", "services", "contact"]);
    expect(body.plan.contactForm).toBe(true); expect(body.plan.request.name).toBe("Northside Bike Works");
    expect(body.fixes.join(" ")).toMatch(/price/); expect(body.fixes.join(" ")).toMatch(/contact detail/);
    expect(seen.filter((s) => s.u === KILO_URL)).toHaveLength(1);
  });
  it("asks for a corrected draft when a requested page is missing, within three calls", async () => {
    let n = 0;
    const missing = { ...plan, pages: plan.pages.filter((p) => p.key !== "contact") };
    const { d, seen } = mk(() => (++n === 1 ? answer(missing) : answer()));
    const body = await (await handleGenerate(req(), d)).json();
    expect(body.warnings).toEqual([]);
    const posts = seen.filter((s) => s.u === KILO_URL);
    expect(posts).toHaveLength(2);
    expect(JSON.parse(posts[1]!.init.body as string).messages[1].content).toMatch(/Missing requested pages: contact/);
  });
  it("cools Kilo down on 429 and does not retry it before Retry-After", async () => {
    const { d, seen } = mk(() => new Response("{}", { status: 429, headers: { "retry-after": "30" } }));
    expect((await handleGenerate(req(), d)).status).toBe(429);
    expect(seen.filter((s) => s.u === KILO_URL)).toHaveLength(1);
  });
  it("streams real stages then the result", async () => {
    const { d } = mk();
    const res = await streamGenerate(req(), d);
    expect(res.headers.get("content-type")).toContain("ndjson");
    const lines = (await res.text()).trim().split("\n").map((l) => JSON.parse(l));
    expect(lines.map((l) => l.stage ?? "done")).toEqual(["verified", "drafting", "checking", "fixed", "passed", "done"]);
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
  it("skips Kilo unless the exact free model is verified at zero cost", () => {
    expect(kiloModelVerified(listing())).toBe(true);
    expect(kiloModelVerified(listing({ pricing: { prompt: "0.000001", completion: "0" } }))).toBe(false);
    expect(kiloModelVerified(listing({ supported_parameters: ["max_tokens"] }))).toBe(false);
    expect(kiloModelVerified(listing({}, "inclusionai/ling-3.2-flash"))).toBe(false);
    expect(kiloModelVerified({})).toBe(false);
  });
});

import { beforeEach, describe, expect, it, vi } from "vitest";
import { handleGenerate, resetCooldowns, type Deps } from "../lib/forge-generate.server";

const plan = { businessName: "Test Co", tagline: "Hi", accent: "blue", sections: [
  { type: "hero", title: "T", body: "B", items: [], cta: "Go" }, { type: "about", title: "A", body: "B", items: [], cta: null }, { type: "contact", title: "C", body: "Get in touch", items: [], cta: null }] };
const ok = () => Response.json({ choices: [{ message: { content: JSON.stringify(plan) } }] });
const req = (auth = "Bearer t") => new Request("http://x/api", { method: "POST", headers: auth ? { authorization: auth } : {}, body: JSON.stringify({ name: "Test Co", brief: "A small test company with an about section." }) });
const mk = (over: Partial<Deps> = {}): Deps => ({
  env: (n) => ({ GROQ_API_KEY: "g", OPENROUTER_API_KEY: "o", OPENAI_API_KEY: "a" } as Record<string, string>)[n],
  fetch: vi.fn(async () => ok()) as unknown as typeof fetch, authenticate: async () => "u1", claim: async () => "ok", ...over });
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
    const d = mk({ fetch: (async (u: string) => { calls.push(new URL(u).host); return calls.length === 1 ? new Response("{}", { status: 429, headers: { "retry-after": "30" } }) : ok(); }) as unknown as typeof fetch });
    const r = await handleGenerate(req(), d);
    expect(r.status).toBe(200); expect(calls).toEqual(["api.groq.com", "openrouter.ai"]);
    const again = await handleGenerate(req(), d);
    expect(again.status).toBe(200); expect(calls.filter((c) => c === "api.groq.com")).toHaveLength(1);
  });
  it("never reaches Foundable when keys are missing or all fail, and bounds attempts", async () => {
    const none = mk({ env: () => undefined });
    expect((await handleGenerate(req(), none)).status).toBe(503); expect(none.fetch).not.toHaveBeenCalled();
    const hosts: string[] = [];
    const bad = mk({ fetch: (async (u: string) => { hosts.push(new URL(u).host); return new Response("boom sk-secret", { status: 500 }); }) as unknown as typeof fetch });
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
});

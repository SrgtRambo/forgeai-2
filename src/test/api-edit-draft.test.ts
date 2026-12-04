// Tests for editDraft (src/lib/api.ts): the edit endpoint streams NDJSON
// (same shape as generation) while a provider is thinking, and answers
// plain JSON when it stops before any provider is tried. No network: the
// backend session is mocked and the global fetch is stubbed per test.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { EditDraftError, editDraft, type EditProgressEvent } from "@/lib/api";
import { northsidePlan } from "./northside-plan-fixture";

vi.mock("@/lib/backend", () => ({
  backend: { auth: { getSession: async () => ({ data: { session: { access_token: "tok" } } }) } },
}));

const ndjson = (lines: unknown[]) =>
  new Response(lines.map((l) => `${JSON.stringify(l)}\n`).join(""), {
    headers: { "content-type": "application/x-ndjson" },
  });

const okBody = () => ({
  plan: northsidePlan(),
  changed: ["Updated the hero section on Home"],
  fixes: [],
  score: { score: 98, checks: [] },
  provider: "openrouter",
  model: "deepseek/deepseek-v3.2",
});

describe("editDraft", () => {
  beforeEach(() => {
    vi.stubGlobal("fetch", vi.fn());
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });
  const fetchMock = () => vi.mocked(globalThis.fetch);

  it("reads the NDJSON stream, reports progress, and returns the result", async () => {
    fetchMock().mockResolvedValue(ndjson([
      { stage: "provider", provider: "openrouter", model: "deepseek/deepseek-v3.2" },
      { stage: "drafting", attempt: 1, retry: false },
      { done: true, status: 200, body: okBody() },
    ]));
    const seen: EditProgressEvent[] = [];
    const result = await editDraft("p1", "Shorten the hero headline.", [], {
      onProgress: (e) => { seen.push(e); },
    });
    expect(result.provider).toBe("openrouter");
    expect(result.changed).toEqual(["Updated the hero section on Home"]);
    expect(result.score.score).toBe(98);
    expect(seen).toEqual([
      { stage: "provider", provider: "openrouter", model: "deepseek/deepseek-v3.2" },
      { stage: "drafting", attempt: 1, retry: false },
    ]);
    expect(fetchMock()).toHaveBeenCalledTimes(1);
  });

  it("throws an EditDraftError carrying the server diagnostics on a failed edit", async () => {
    fetchMock().mockResolvedValue(ndjson([
      { stage: "provider", provider: "openrouter", model: "deepseek/deepseek-v3.2" },
      { done: true, status: 503, body: {
        error: "That edit could not be applied. Try rewording it.",
        diagnostics: "openrouter: http 503; groq: draft failed checks: hero is empty",
      } },
    ]));
    const err = await editDraft("p1", "Make the hero purple.").catch((e) => e);
    expect(err).toBeInstanceOf(EditDraftError);
    expect((err as Error).message).toBe("That edit could not be applied. Try rewording it.");
    expect((err as EditDraftError).diagnostics).toBe("openrouter: http 503; groq: draft failed checks: hero is empty");
  });

  it("answers plain JSON when the endpoint stops before any stage", async () => {
    fetchMock().mockResolvedValue(Response.json(
      { error: "Please sign in to request an edit.", diagnostics: "sign-in check failed before any provider was tried" },
      { status: 401 },
    ));
    const err = await editDraft("p1", "Shorten the hero.").catch((e) => e);
    expect(err).toBeInstanceOf(EditDraftError);
    expect((err as Error).message).toBe("Please sign in to request an edit.");
    expect((err as EditDraftError).diagnostics).toBe("sign-in check failed before any provider was tried");
  });

  it("fails honestly when the stream closes without a final line", async () => {
    fetchMock().mockResolvedValue(ndjson([
      { stage: "provider", provider: "openrouter", model: "deepseek/deepseek-v3.2" },
    ]));
    const err = await editDraft("p1", "Shorten the hero.").catch((e) => e);
    expect(err).toBeInstanceOf(EditDraftError);
    expect((err as Error).message).toMatch(/connection closed/);
    expect((err as EditDraftError).diagnostics).toMatch(/no provider diagnostics were returned/);
  });

  it("an abort rejects with the abort reason instead of hanging", async () => {
    // A fetch called with an already-aborted signal rejects at once, and a
    // fetch in flight rejects when the signal fires — the mock mirrors
    // both, the way the real fetch does.
    fetchMock().mockImplementation((_u: unknown, init?: RequestInit) => {
      if (init?.signal?.aborted) return Promise.reject(init.signal.reason as Error);
      return new Promise((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => { reject(init.signal!.reason as Error); }, { once: true });
      });
    });
    const ctl = new AbortController();
    const pending = editDraft("p1", "Shorten the hero.", [], { signal: ctl.signal });
    ctl.abort();
    // The name is the contract (a Node DOMException is not instanceof the
    // jsdom DOMException, so assert on it, not the class).
    await expect(pending).rejects.toMatchObject({ name: "AbortError" });
  });
});

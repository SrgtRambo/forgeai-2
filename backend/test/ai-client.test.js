import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { createMultiProviderChat, resetProviderCooldowns } from "../src/ai-client.js";
import { ModelError } from "../src/openrouter.js";

// Two keyed providers (openrouter, groq) + kilo (always available, no key needed).
process.env.OPENROUTER_API_KEY = "test-openrouter-key";
process.env.GROQ_API_KEY = "test-groq-key";
delete process.env.KILO_API_KEY;
delete process.env.AI_ENDPOINT;
delete process.env.AI_API_KEY;

const realFetch = globalThis.fetch;
let callsByHost;

function stubFetch(handler) {
  callsByHost = {};
  globalThis.fetch = async (url, opts) => {
    const host = new URL(url).host;
    callsByHost[host] = (callsByHost[host] || 0) + 1;
    return handler(host, opts);
  };
}

function ok(content) {
  return {
    ok: true,
    status: 200,
    headers: { get: () => null },
    text: async () => "",
    json: async () => ({ choices: [{ message: { content }, finish_reason: "stop" }] }),
  };
}

function rateLimited(retryAfter = null) {
  return {
    ok: false,
    status: 429,
    headers: { get: (h) => (h.toLowerCase() === "retry-after" ? retryAfter : null) },
    text: async () => "rate limited",
    json: async () => ({}),
  };
}

const msg = { messages: [{ role: "user", content: "hi" }], maxTokens: 10 };

beforeEach(() => resetProviderCooldowns());
afterEach(() => { globalThis.fetch = realFetch; });

test("429 from the first provider falls back to the next provider", async () => {
  stubFetch((host) => (host.includes("openrouter") ? rateLimited() : ok(`from ${host}`)));
  const chat = createMultiProviderChat({ retries: 0, timeoutMs: 1000 });
  const out = await chat(msg);
  assert.equal(out.content, "from api.groq.com");
  assert.equal(callsByHost["openrouter.ai"], 1);
  assert.equal(callsByHost["api.groq.com"], 1);
});

test("a rate-limited provider is skipped on the next call (cooldown)", async () => {
  stubFetch((host) => (host.includes("openrouter") ? rateLimited() : ok("ok")));
  const chat = createMultiProviderChat({ retries: 0, timeoutMs: 1000, cooldownMs: 60_000 });
  await chat(msg);
  await chat(msg);
  assert.equal(callsByHost["openrouter.ai"], 1, "openrouter should be tried once, then cooled down");
  assert.equal(callsByHost["api.groq.com"], 2);
});

test("Retry-After header extends the cooldown past the default", async () => {
  stubFetch((host) => (host.includes("openrouter") ? rateLimited("30") : ok("ok")));
  const chat = createMultiProviderChat({ retries: 0, timeoutMs: 1000, cooldownMs: 1 });
  await chat(msg);
  await chat(msg);
  assert.equal(callsByHost["openrouter.ai"], 1, "Retry-After: 30 should keep openrouter cooled down");
});

test("provider is retried after its cooldown expires", async () => {
  let openrouterHits = 0;
  stubFetch((host) => {
    if (host.includes("openrouter")) {
      openrouterHits += 1;
      return openrouterHits === 1 ? rateLimited() : ok("recovered");
    }
    return ok("ok");
  });
  const chat = createMultiProviderChat({ retries: 0, timeoutMs: 1000, cooldownMs: 30 });
  await chat(msg);
  await new Promise((r) => setTimeout(r, 60));
  const out = await chat(msg);
  assert.equal(out.content, "recovered");
  assert.equal(callsByHost["openrouter.ai"], 2);
});

test("when every provider is cooling down, all are still tried", async () => {
  stubFetch(() => rateLimited());
  const chat = createMultiProviderChat({ retries: 0, timeoutMs: 1000, cooldownMs: 60_000 });
  await assert.rejects(() => chat(msg), (err) => err instanceof ModelError && err.status === 429);
  // Second call: all three providers are cooled down, but must still be attempted.
  await assert.rejects(() => chat(msg), (err) => err instanceof ModelError && err.status === 429);
  assert.equal(callsByHost["openrouter.ai"], 2);
  assert.equal(callsByHost["api.groq.com"], 2);
});

test("provider errors surface as ModelError, not ReferenceError", async () => {
  stubFetch(() => { throw new Error("network down"); });
  const chat = createMultiProviderChat({ retries: 0, timeoutMs: 1000 });
  await assert.rejects(() => chat(msg), (err) => err instanceof ModelError);
});

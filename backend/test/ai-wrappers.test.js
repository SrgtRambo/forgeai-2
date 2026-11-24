import { test } from "node:test";
import assert from "node:assert/strict";
import { generateAppSpecAI } from "../src/app-ai.js";
import { generateSpreadsheetSpec } from "../src/spreadsheet-ai.js";
import { generateSocialKitAI } from "../src/social-kit-ai.js";
import { generateWorkflowAI } from "../src/workflow-ai.js";
import { applyRevisionAI } from "../src/revision-ai.js";

function mockChat(handler) {
  const calls = [];
  const chat = async (args) => {
    calls.push(args);
    return handler(args, calls.length);
  };
  return { chat, calls };
}

test("app generator passes maxTokens and JSON mode to the chat client", async () => {
  const spec = { name: "Shop", entities: [{ name: "Order", fields: [{ name: "total", type: "number" }] }] };
  const { chat, calls } = mockChat(() => ({ content: JSON.stringify(spec) }));
  const out = await generateAppSpecAI(chat, "mock", "Shop", "A shop", null);
  assert.deepEqual(out, spec);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].maxTokens, 4000);
  assert.equal(calls[0].json, true);
  assert.equal(calls[0].max_tokens, undefined);
});

test("spreadsheet generator retries when the first spec fails validation", async () => {
  const bad = { sheets: [{ name: "Only" }] };
  const good = { name: "WB", sheets: [{ name: "Data", columns: [{ header: "A", key: "a" }] }] };
  const { chat, calls } = mockChat((args, n) => ({ content: JSON.stringify(n === 1 ? bad : good) }));
  const out = await generateSpreadsheetSpec(chat, "mock", "Biz", "desc");
  assert.deepEqual(out, good);
  assert.equal(calls.length, 2);
});

test("social kit generator returns null when the model only returns prose", async () => {
  const { chat, calls } = mockChat(() => ({ content: "Sorry, no JSON here." }));
  const out = await generateSocialKitAI(chat, "mock", "Biz", "Retail", "desc");
  assert.equal(out, null);
  assert.equal(calls.length, 2);
});

test("workflow generator returns null when chat throws", async () => {
  const { chat } = mockChat(() => {
    throw new Error("provider down");
  });
  const out = await generateWorkflowAI(chat, "mock", "Flow", "desc");
  assert.equal(out, null);
});

test("revision returns the updated spec object with an 8000 token budget", async () => {
  const updated = { version: 1, pages: [] };
  const { chat, calls } = mockChat(() => ({ content: JSON.stringify(updated) }));
  const out = await applyRevisionAI(chat, "mock", { version: 1 }, "Make it blue");
  assert.deepEqual(out, updated);
  assert.equal(calls[0].maxTokens, 8000);
  assert.equal(calls[0].json, true);
});

import { test } from "node:test";
import assert from "node:assert/strict";
import { loadAxeSource, summarizeAxeViolations, runAxeOnPage } from "../src/qa/axe.js";

test("loadAxeSource returns the axe-core browser build", () => {
  const source = loadAxeSource();
  assert.equal(typeof source, "string");
  assert.ok(source.length > 100_000);
});

test("summarizeAxeViolations maps axe's shape and tolerates junk", () => {
  const out = summarizeAxeViolations([
    { id: "color-contrast", impact: "serious", help: "Elements must meet contrast", nodes: [{}, {}] },
    { id: "label", help: "Form elements must have labels" },
  ]);
  assert.deepEqual(out[0], { id: "color-contrast", impact: "serious", help: "Elements must meet contrast", nodes: 2 });
  assert.equal(out[1].impact, "unknown");
  assert.equal(out[1].nodes, 0);
  assert.deepEqual(summarizeAxeViolations(null), []);
  assert.deepEqual(summarizeAxeViolations("nope"), []);
});

test("runAxeOnPage injects the source and summarizes results", async () => {
  const calls = [];
  const fakePage = {
    addScriptTag: async ({ content }) => calls.push(content),
    evaluate: async () => [{ id: "image-alt", impact: "critical", help: "Images must have alt text", nodes: [{}] }],
  };
  const out = await runAxeOnPage(fakePage, "AXE_SOURCE");
  assert.deepEqual(calls, ["AXE_SOURCE"]);
  assert.equal(out[0].id, "image-alt");
  assert.deepEqual(await runAxeOnPage(fakePage, null), []);
});

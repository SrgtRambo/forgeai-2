// Axe accessibility checks for the QA gate. axe-core (MPL-2.0) is used
// unmodified as a dependency: its browser build is injected into the
// QA page and run there. Everything degrades gracefully — if axe-core
// is unavailable, QA continues and the violations list stays empty.

import fs from "node:fs";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);

export function loadAxeSource() {
  try {
    const file = require.resolve("axe-core/axe.min.js");
    return fs.readFileSync(file, "utf8");
  } catch {
    return null;
  }
}

export function summarizeAxeViolations(violations) {
  if (!Array.isArray(violations)) return [];
  return violations.map((v) => ({
    id: v.id,
    impact: v.impact || "unknown",
    help: v.help || "",
    nodes: Array.isArray(v.nodes) ? v.nodes.length : 0,
  }));
}

export async function runAxeOnPage(page, source) {
  if (!source) return [];
  await page.addScriptTag({ content: source });
  const violations = await page.evaluate(async () => {
    const results = await window.axe.run(document, { resultTypes: ["violations"] });
    return results.violations;
  });
  return summarizeAxeViolations(violations);
}

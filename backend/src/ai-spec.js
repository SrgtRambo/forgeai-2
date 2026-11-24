// Shared discipline for the AI spec generators (apps, spreadsheets, social
// kits, workflows, revisions). Each of those generators used to call the
// model once, pass max_tokens — a parameter name the chat client does not
// read (it expects maxTokens), so the intended limit was silently dropped —
// skip JSON mode, extract JSON with a greedy regex, and return null on any
// failure. The AI layer under-ran and callers fell back to templates.
// This helper gives every generator the site pipeline's discipline:
// correct parameters, JSON mode, real extraction (text.js), shape
// validation, and one retry with the errors fed back to the model.
// Returns the validated spec, or null so callers can use their
// deterministic fallback. Never throws.

import { extractJson } from "./text.js";

export function isPlainObject(v) {
  return Boolean(v) && typeof v === "object" && !Array.isArray(v);
}

export async function generateJsonSpec({ chat, model, system, prompt, maxTokens = 4000, validate, label = "ai-spec" }) {
  let lastError = null;
  for (let attempt = 0; attempt < 2; attempt++) {
    const messages = [
      { role: "system", content: system },
      { role: "user", content: prompt },
    ];
    if (lastError) {
      messages.push({ role: "assistant", content: JSON.stringify({ error: lastError }) });
      messages.push({
        role: "user",
        content: "The previous output was invalid: " + lastError + ". Return only corrected, valid JSON.",
      });
    }
    let parsed;
    try {
      const result = await chat({ model, messages, maxTokens, json: true, temperature: 0.3 });
      const content = typeof result === "string" ? result : result?.content;
      parsed = extractJson(content ?? "");
    } catch (err) {
      lastError = err.message;
      continue;
    }
    if (!isPlainObject(parsed)) {
      lastError = "Output was not a JSON object.";
      continue;
    }
    const errors = validate ? validate(parsed) : [];
    if (!errors || errors.length === 0) return parsed;
    lastError = "Validation errors: " + errors.join("; ");
  }
  if (lastError) console.error(`[${label}] failed:`, lastError);
  return null;
}

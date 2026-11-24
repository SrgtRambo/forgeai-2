// AI-enhanced app generator.
import { generateJsonSpec, isPlainObject } from "./ai-spec.js";

function validateAppSpec(spec) {
  const errors = [];
  if (!Array.isArray(spec.entities) || spec.entities.length === 0) {
    errors.push("entities must be a non-empty array");
    return errors;
  }
  spec.entities.forEach((e, i) => {
    if (!isPlainObject(e) || typeof e.name !== "string" || !e.name) {
      errors.push(`entities[${i}] needs a name`);
    } else if (!Array.isArray(e.fields) || e.fields.length === 0) {
      errors.push(`entities[${i}] needs a non-empty fields array`);
    }
  });
  return errors;
}

export async function generateAppSpecAI(chat, model, name, description, entities) {
  const prompt = `Generate a complete business application specification for: ${name}
Description: ${description || "A business application"}
${entities ? `Entities: ${JSON.stringify(entities)}` : ""}

Return a JSON object with:
{
  "name": "...",
  "description": "...",
  "entities": [{"name": "Entity", "fields": [{"name": "field", "type": "text|number|select|date", "required": true, "options": ["a","b"]}]}],
  "features": ["crud", "search", "filter", "export", "dashboard"]
}

Include 2-4 entities with 4-6 fields each. Return ONLY valid JSON.`;

  return generateJsonSpec({
    chat,
    model,
    system: "You are a software architect. Return only valid JSON.",
    prompt,
    maxTokens: 4000,
    validate: validateAppSpec,
    label: "app-ai",
  });
}

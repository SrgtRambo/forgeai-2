// AI-enhanced revision system.
// Applies targeted changes to project specs using AI.
import { generateJsonSpec } from "./ai-spec.js";

export async function applyRevisionAI(chat, model, currentSpec, instruction) {
  const prompt = `You are a website editor. Apply this change to the site spec: "${instruction}"

Current spec (JSON):
${JSON.stringify(currentSpec, null, 2).slice(0, 8000)}

Return the updated spec as valid JSON. Only change what the instruction asks for. Preserve everything else. Return ONLY valid JSON.`;

  return generateJsonSpec({
    chat,
    model,
    system: "You are a precise website editor. Return only valid JSON.",
    prompt,
    maxTokens: 8000,
    label: "revision-ai",
  });
}

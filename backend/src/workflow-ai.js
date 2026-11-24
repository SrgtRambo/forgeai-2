// AI-enhanced workflow generator.
import { generateJsonSpec, isPlainObject } from "./ai-spec.js";

function validateWorkflow(spec) {
  const errors = [];
  if (!Array.isArray(spec.steps) || spec.steps.length === 0) {
    errors.push("steps must be a non-empty array");
    return errors;
  }
  spec.steps.forEach((s, i) => {
    if (!isPlainObject(s) || typeof s.name !== "string" || !s.name) {
      errors.push(`steps[${i}] needs a name`);
    }
  });
  return errors;
}

export async function generateWorkflowAI(chat, model, name, description) {
  const prompt = `Generate a detailed business workflow automation for: ${name}
Description: ${description || "A business workflow"}

Return a JSON object with:
{
  "name": "...",
  "description": "...",
  "version": "1.0",
  "triggers": [{"id": "trigger-1", "type": "manual|schedule|webhook", "name": "...", "description": "..."}],
  "steps": [{"id": "step-1", "order": 1, "name": "...", "type": "input|validation|action|notification|output|decision", "description": "...", "conditions": [], "onError": "stop", "outputs": [{"target": "step-2", "condition": "success"}]}],
  "documentation": "Markdown documentation"
}

Include 4-8 steps with triggers, conditions, and error handling. Return ONLY valid JSON.`;

  return generateJsonSpec({
    chat,
    model,
    system: "You are a business process analyst. Return only valid JSON.",
    prompt,
    maxTokens: 4000,
    validate: validateWorkflow,
    label: "workflow-ai",
  });
}

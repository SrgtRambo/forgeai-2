// AI-enhanced social media kit generator.
import { generateJsonSpec, isPlainObject } from "./ai-spec.js";

function validateSocialKit(spec) {
  const errors = [];
  if (!isPlainObject(spec.profiles)) errors.push("profiles must be an object");
  if (!Array.isArray(spec.posts) || spec.posts.length === 0) errors.push("posts must be a non-empty array");
  return errors;
}

export async function generateSocialKitAI(chat, model, businessName, industry, description) {
  const prompt = `Generate a comprehensive social media starter kit for: ${businessName}
Industry: ${industry || "General"}
Description: ${description || "A business"}

Return a JSON object with:
{
  "businessName": "...",
  "brandVoice": {"tone": "...", "personality": ["..."], "doSay": ["..."], "dontSay": ["..."]},
  "profiles": {"instagram": {"bio": "...", "highlights": ["..."]}, "facebook": {"about": "...", "cta": "..."}, "tiktok": {"bio": "...", "contentPillars": ["..."]}, "linkedin": {"headline": "...", "about": "..."}},
  "posts": [{"type": "announcement", "platform": "instagram", "caption": "...", "hashtags": ["#..."]}],
  "contentCalendar": [{"day": "Monday", "postType": "announcement", "platform": "instagram"}],
  "hashtagSets": {"branded": ["#..."], "industry": ["#..."], "trending": ["#..."]}
}

Include 6-8 posts across platforms, a 7-day content calendar, and platform-specific bios. Return ONLY valid JSON.`;

  return generateJsonSpec({
    chat,
    model,
    system: "You are a social media strategist. Return only valid JSON.",
    prompt,
    maxTokens: 4000,
    validate: validateSocialKit,
    label: "social-kit-ai",
  });
}

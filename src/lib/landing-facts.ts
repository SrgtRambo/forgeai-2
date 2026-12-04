// Honest facts about Forge AI itself, shown on the marketing page.
//
// Forge AI is free: there are no paid plans, no paywall, no watermark and
// no credit card. The only limit is the generation rate limit —
// FREE_DRAFTS_PER_HOUR must stay in step with LIMITS.perUser in
// src/lib/forge-generate.server.ts (src/test/landing-free.test.ts
// enforces the match, so the page can never drift from what the
// server actually enforces).
export const FREE_DRAFTS_PER_HOUR = 20;

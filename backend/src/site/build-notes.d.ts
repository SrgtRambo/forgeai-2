// Types for the plain-JS build-notes module (./build-notes.js), so
// TypeScript callers in src/ can import it. The .js file stays the
// single source of truth; this file only describes its exports.
export const MOTION_EFFECT_NOTES: Record<string, string>;
export function buildAgentsNotes(spec: unknown): string;

// Types for the plain-JS spec validator (./spec.js), so TypeScript
// callers in src/ can import it. The .js file stays the single source
// of truth; this file only describes its exports.
export const SPEC_VERSION: 1;
export function validateSpec(spec: unknown): { ok: boolean; errors: string[] };
